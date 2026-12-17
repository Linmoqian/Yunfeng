// 任务领域 API 路由：/api/tasks/... 系列。
// 保留 /api/agent 与 /api/sessions 供兼容使用，本模块为 Agent 工作台的真实状态来源。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

import { randomUUID } from "node:crypto";
import { registerAssignment } from "../runtime/assignment.js";
import { existsSync, realpathSync, statSync } from "node:fs";
import { createWorkflow, approveWorkflow, resumeWorkflow, disableWorkflow, pauseWorkflow } from "./personal-workflow.js";
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";
import { getTaskContext } from "./task-context.js";
import { apiError, toApiErrorBody, type TaskCommand, type TaskState } from "./types.js";
import { CommandRejectedError, isTaskCommand, TaskNotFoundError } from "./task-runtime.js";
import { getRpcSession, startRpcSession } from "../rpc-manager.js";
import { readSessionHeader, resolveSessionPath } from "../session-reader.js";
import {
  checkPush, commitTaskFiles, getTaskChanges, pushRemote, pushIdentity, validateCommit,
} from "../git-operations.js";
import { getGitFileDiff } from "../git-changes.js";
import { json, type RouteResult } from "../routes.js";
import { getResearchService, publicResearchTask as serializeTask } from "../research/service.js";

function jsonApi(result: RouteResult, fallbackError: unknown): RouteResult {
  const bodyError =
    isRecord(result.body) && isRecord(result.body.error) ? result.body.error : undefined;

  const normalized =
    bodyError && typeof bodyError.code === "string"
      ? {
          code: bodyError.code,
          message: typeof bodyError.message === "string" ? bodyError.message : "服务器内部错误",
          retryable: typeof bodyError.retryable === "boolean" ? bodyError.retryable : false,
          ...(bodyError.details !== undefined ? { details: bodyError.details } : {}),
        }
      : apiError(
          "internal_error",
          fallbackError instanceof Error ? fallbackError.message : "服务器内部错误",
        );

  // apiError 内部携带 status 用于路由决策；公开错误体必须剥离该字段。
  const requestedStatus = typeof bodyError?.status === "number" ? bodyError.status : result.status;
  return {
    status: requestedStatus >= 400 ? requestedStatus : 500,
    headers: { "Content-Type": "application/json" },
    body: toApiErrorBody(normalized),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function selectedModel(model: unknown) {
  if (!isRecord(model) || typeof model.provider !== "string" || typeof model.modelId !== "string") return;
  return { provider: model.provider, modelId: model.modelId };
}

function ensureSessionForTask(sessionId: string): Promise<void> {
  // 已激活的会话直接用；否则按 pi session 路径再打开一个运行时包装器。
  const activeSession = getRpcSession(sessionId);
  if (activeSession?.isAlive()) {
    getTaskContext().runtime.importSession(activeSession);
    return Promise.resolve();
  }
  return resolveSessionPath(sessionId).then((filePath) => {
    if (!filePath) throw new TaskNotFoundError("会话不存在");
    const cwd = readSessionHeader(filePath)?.cwd ?? process.cwd();
    return startRpcSession(sessionId, filePath, cwd).then(({ session }) => {
      getTaskContext().runtime.importSession(session);
    });
  });
}

// ----------------------------------------------------------------------------
// 处理函数
// ----------------------------------------------------------------------------

export async function handleTasksGet(query: URLSearchParams): Promise<RouteResult> {
  const { store } = getTaskContext();
  const search = (query.get("q") ?? "").trim().toLowerCase();
  const project = (query.get("project") ?? "").trim();
  const statusFilter = query.get("status") ?? "";
  const archivedFilter = query.get("archived");
  const cursor = query.get("cursor");
  const limit = Math.min(Math.max(Number(query.get("limit") ?? 100) || 100, 1), 500);

  let tasks = store.findAll();
  if (archivedFilter === "true") tasks = tasks.filter((t) => t.status === "archived");
  else if (archivedFilter === "false") tasks = tasks.filter((t) => t.status !== "archived");

  if (statusFilter) {
    const wanted = new Set(statusFilter.split(",").map((s) => s.trim()).filter(Boolean));
    if (wanted.size > 0) tasks = tasks.filter((t) => wanted.has(t.status));
  }
  if (project) tasks = tasks.filter((t) => t.cwd.endsWith(project) || t.cwd.includes(project));
  if (search) {
    const needle = search;
    tasks = tasks.filter((t) =>
      t.title.toLowerCase().includes(needle) ||
      t.currentAction.toLowerCase().includes(needle) ||
      t.cwd.toLowerCase().includes(needle),
    );
  }

  tasks.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  if (cursor) {
    const cursorIndex = tasks.findIndex((t) => t.id === cursor);
    if (cursorIndex >= 0) tasks = tasks.slice(cursorIndex + 1);
  }

  const items = tasks.slice(0, limit);
  const nextCursor = tasks.length > limit ? items[items.length - 1].id : undefined;
  return json({
    tasks: items.map(serializeTask),
    ...(nextCursor ? { nextCursor } : {}),
    total: store.findAll().length,
  });
}

function assignmentDirectory(cwd: string) {
  return statSync(cwd, { throwIfNoEntry: false })?.isDirectory() ? realpathSync.native(cwd) : undefined;
}

export async function handleTaskCreate(body: Record<string, unknown>): Promise<RouteResult> {
  const { store, runtime, hub } = getTaskContext();
  const explicit = typeof body.cwd === "string" && body.cwd.trim() ? body.cwd : undefined;
  const cwd = explicit ?? process.cwd();
  const message = typeof body.message === "string" ? body.message : "";
  if (body.mode !== undefined && body.mode !== "development" && body.mode !== "research") return jsonApi(json({ error: apiError("bad_request", "工作模式无效", { status: 400 }) }), null);
  if (!existsSync(cwd)) return jsonApi(json({ error: apiError("bad_request", `目录不存在: ${cwd}`, { status: 400 }) }), null);

  const model = selectedModel(body.model);

  try {
    if (body.assignment !== undefined) {
      const result = registerAssignment(store, body, assignmentDirectory(cwd), message);
      if (result.error) return jsonApi(json({ error: apiError(result.error, "团队指派无效或与原记录冲突",
        { status: result.error === "assignment_conflict" ? 409 : 400 }) }), null);
      if (result.created) await hub.emit(result.task.id, "task_updated", { status: result.task.status, created: true });
      return json({ task: serializeTask(result.task), sessionId: result.task.sessionId });
    }
    if (body.workflow !== undefined) {
      if (body.mode === "research" || !explicit) return json({error:apiError("bad_request","工作流需要显式项目")},400);
      try {
        const task = await createWorkflow(cwd,body.workflow);
        return json({task,sessionId:task.sessionId});
      } catch { return json({error:apiError("bad_request","工作流定义或项目无效")},400); }
    }
    if (body.mode === "research") {
      const state = await getResearchService().create(cwd, message, model, body);
      return json({ task: serializeTask(state), sessionId: state.sessionId });
    }
    const tools = body.allowedTools;
    if (tools !== undefined && (!Array.isArray(tools) || tools.length > 64 ||
      tools.some(name => typeof name !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(name)))) {
      return jsonApi(json({ error: apiError("bad_request","任务工具范围无效",{status:400}) }),null);
    }
    const tempKey = `__task_new__${randomUUID()}`;
    const { session, realSessionId } = await startRpcSession(tempKey, "", cwd, {
      ...(model?.provider && model.modelId ? { initialModel: model } : {}),
    });
    const state = store.create({ sessionId: realSessionId, cwd, title: message.trim().slice(0, 60) || "新建对话", source: "task", business: "development" });
    store.update(state.id, s => {
      if (explicit) s.projectKey = realpathSync.native(cwd);
      if (Array.isArray(tools)) s.allowedTools = [...tools];
    });
    if (state.allowedTools) session.inner.setActiveToolsByName(state.allowedTools);
    runtime.importSession(session);
    await hub.emit(state.id, "task_updated", { status: state.status, created: true });
    // 异步记录 Git 基线（不阻断首轮启动）
    void runtime.recordGitBaseline(state.id);
    if (message.trim()) {
      await runtime.dispatchCommand(state, { type: "prompt", message });
    }
    return json({ task: serializeTask(state), sessionId: realSessionId });
  } catch (error) {
    return jsonApi(json({ error: apiError("task_create_failed", error instanceof Error ? error.message : String(error)) }), error);
  }
}

export async function handleTaskImport(body: Record<string, unknown>): Promise<RouteResult> {
  const { store, runtime, hub } = getTaskContext();
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!sessionId) return jsonApi(json({ error: apiError("bad_request", "sessionId 是必填项", { status: 400 }) }), null);

  try {
    await ensureSessionForTask(sessionId);
    const wrapper = getRpcSession(sessionId);
    if (!wrapper) return jsonApi(json({ error: apiError("session_not_found", "会话不存在", { status: 404 }) }), null);
    const state = runtime.importSession(wrapper);
    await hub.emit(state.id, "task_updated", { imported: true });
    return json({ task: serializeTask(state), sessionId });
  } catch (error) {
    return jsonApi(json({ error: apiError("import_failed", error instanceof Error ? error.message : String(error)) }), error);
  }
}

export async function handleTaskGet(id: string): Promise<RouteResult> {
  const { store } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  return json({ task: serializeTask(state) });
}

export async function handleTaskPatch(id: string, body: Record<string, unknown>): Promise<RouteResult> {
  const { store, hub } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);

  const name = typeof body.name === "string" ? body.name.trim() : undefined;
  if (name !== undefined) {
    if (!name) return jsonApi(json({ error: apiError("bad_request", "name 不能为空", { status: 400 }) }), null);
    store.update(id, (s) => { s.title = name; });
    await hub.emit(id, "task_updated", { title: name });
  }
  return json({ task: serializeTask(store.get(id)!) });
}

export async function handleTaskConversation(id: string, query: URLSearchParams): Promise<RouteResult> {
  const { store } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);

  if (state.assignment) {
    const messages = [{ id, role: "user", content: state.assignment.message }];
    return json({ context: { messages, entryIds: [id] } });
  }
  if (state.workflow) {
    const { steps, results } = state.workflow;
    const notices = new Set(steps.filter(step => step.action === "notify").map(step => step.id));
    const messages = results.filter(result => notices.has(result.step)).map(result => ({
      id: id + "-" + result.step, role: "assistant", content: result.excerpt,
    }));
    return json({ context: { messages, entryIds: messages.map(message => message.id) } });
  }
  if (state.mode === "research") return json(getResearchService().conversation(id));

  try {
    await ensureSessionForTask(state.sessionId);
  } catch (error) {
    return jsonApi(json({ error: apiError("session_not_found", error instanceof Error ? error.message : String(error), { status: 404 }) }), error);
  }
  // 会话正文仍由 pi session JSONL 保存，这里委托现有会话上下文读取。
  const { handleSessionContext } = await import("../routes.js");
  return handleSessionContext(state.sessionId, query);
}

export async function handleTaskCommands(id: string, body: Record<string, unknown>): Promise<RouteResult> {
  const { store, runtime, hub } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  if (state.assignment) return jsonApi(json({ error: apiError("assignment_pending", "等待成员接受指派", { status: 409 }) }), null);

  if (body.type==="feedback") {
    const refId = state.mode==="research" ? state.autonomy?.lastResult?.job_id : state.id;
    if (!memoryPlugin.enabled || !state.projectKey || !refId || typeof body.message!=="string" ||
        !body.message.trim() || body.message.length>2000) return json({error:apiError("invalid_feedback","缺少项目回执或有效反馈")},400);
    const saved=getMemoryContext().service.feedback(state.projectKey,refId,body.message.trim());
    return saved ? json({ok:true}) : json({error:apiError("missing_receipt","没有对应的任务经历")},404);
  }
  if (state.workflow) {
    if(body.type==="pauseWorkflow" && pauseWorkflow(state)) return json({ok:true});
    if(body.type==="disableWorkflow" && disableWorkflow(state)) return json({ok:true});
    if ((body.type === "resumeWorkflow" || body.type==="startWorkflow") && await resumeWorkflow(state,body.type==="startWorkflow")) return json({ok:true});
    return json({error:apiError("workflow_conflict","操作不适用于当前工作流")},409);
  }
  const allowed = state.allowedTools;
  if (allowed) {
    if (body.type === "fork") return json({ error: apiError("tool_forbidden", "受限任务不可派生未授权会话") }, 403);
    if (body.type === "setTools" && Array.isArray(body.toolNames) && body.toolNames.some(name => !allowed.includes(name))) {
      return jsonApi(json({ error: apiError("tool_forbidden","工具超出任务授权",{status:403}) }),null);
    }
  }
  const command = body as TaskCommand;
  if (!isTaskCommand(command)) {
    return jsonApi(json({ error: apiError("bad_request", "未知或非法的领域命令", { status: 400 }) }), null);
  }

  try {
    if (state.mode === "research") return json({ ok: true, result: await getResearchService().command(id, command) });
    await ensureSessionForTask(state.sessionId);
    const result = await runtime.dispatchCommand(state, command);
    await hub.emit(id, "task_updated", { status: state.status, phase: state.phase });
    return json({ ok: true, result });
  } catch (error) {
    if (error instanceof TaskNotFoundError || error instanceof CommandRejectedError) {
      return jsonApi(json({ error: apiError(error instanceof CommandRejectedError ? error.code : "task_not_found", error.message, { status: error instanceof CommandRejectedError ? 409 : 404, retryable: false }) }), error);
    }
    return jsonApi(json({ error: apiError("command_failed", error instanceof Error ? error.message : String(error)) }), error);
  }
}

async function availableTools(sessionId: string) {
  const wrapper = getRpcSession(sessionId);
  if (!wrapper?.isAlive()) return [];
  try {
    const tools = await wrapper.send({ type: "get_tools" });
    if (!Array.isArray(tools)) return [];
    return tools.filter(isRecord).flatMap(tool =>
      typeof tool.name === "string" ? [{ name: tool.name, active: Boolean(tool.active) }] : []);
  } catch { return []; }
}

/** 任务能力：当前模型/思考等级/工具，供前端切换 UI（运行中由命令层拒绝切换）。 */
export async function handleTaskCapabilities(id: string): Promise<RouteResult> {
  const { store } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  if (state.assignment) return json({ capabilities: { model: null, thinkingLevel: null, activeTools: [], tools: [] } });
  if (state.mode === "research") return json({ capabilities: { model: state.model ?? null, thinkingLevel: null, activeTools: state.activeToolNames, tools: state.activeToolNames.map((name) => ({ name, active: true })) } });

  try {
    await ensureSessionForTask(state.sessionId);
    return json({
      capabilities: {
        model: state.model ?? null,
        thinkingLevel: state.thinkingLevel ?? null,
        activeTools: state.activeToolNames,
        tools: await availableTools(state.sessionId),
      },
    });
  } catch (error) {
    return jsonApi(json({ error: apiError("capabilities_failed", error instanceof Error ? error.message : String(error)) }), error);
  }
}

/** 列出任务待审批的介入请求。 */
export async function handleTaskInterventions(id: string): Promise<RouteResult> {
  const { store, runtime } = getTaskContext();
  if (!store.get(id)) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  return json({ interventions: runtime.listInterventions(id) });
}

/** 提交审批：允许一次 / 拒绝。 */
export async function handleTaskInterventionResolve(id: string, requestId: string, body: Record<string, unknown>): Promise<RouteResult> {
  const { store, runtime, hub } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);

  const decision = body.decision;
  if (decision !== "approve" && decision !== "reject") {
    return jsonApi(json({ error: apiError("bad_request", "decision 必须是 approve 或 reject", { status: 400 }) }), null);
  }
  const value = decision === "approve" ? true : false;
  if(state.workflow) {
    const ok=await approveWorkflow(state,requestId,value,body.value);
    return ok?json({ok}):json({error:apiError("invalid_approval","审批已失效或选择无效")},409);
  }
  if (state.mode === "research") {
    const ok = await getResearchService().resolve(id, requestId, value);
    return ok ? json({ ok: true }) : jsonApi(json({ error: apiError("intervention_not_found", "科研授权已失效", { status: 404 }) }), null);
  }
  const pending = runtime.listInterventions(id).find(item=>item.id===requestId);
  if(value && pending?.pushDigest && (await pushIdentity(state.cwd))?.digest!==pending.pushDigest) {
    runtime.resolveIntervention(id,requestId,false);
    return json({error:apiError("approval_changed","推送目标或提交已改变，请重新申请")},409);
  }
  // 也可携带 select/input 的选择值
  const choice = typeof body.value === "string" ? body.value : undefined;
  const finalValue: string | boolean | null = choice !== undefined && choice.length > 0 ? choice : value;

  const result = runtime.resolveIntervention(id, requestId, finalValue);
  if (!result.ok) {
    return jsonApi(json({ error: apiError("intervention_not_found", result.reason === "already_resolved" ? "该审批已被处理" : "审批请求不存在或已失效", { status: 404 }) }), null);
  }
  await hub.emit(id, "task_updated", { status: state.status, pendingApprovalIds: state.pendingApprovalIds });
  return json({ ok: true });
}

// ----------------------------------------------------------------------------
// Git 闭环（受安全门禁保护）
// ----------------------------------------------------------------------------

/** 任务 Git 状态：基线、当前改动、可提交候选。 */
export async function handleTaskGit(id: string): Promise<RouteResult> {
  const { store, runtime } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  const { repoRoot, files } = await getTaskChanges(state.cwd);
  const baseline = new Set(state.gitBaseline ?? []);
  const taskFiles = files.filter((file) => !baseline.has(file.filePath));
  const baselineFiles = files.filter((file) => baseline.has(file.filePath));
  return json({
    git: {
      isGitRepository: Boolean(repoRoot),
      repositoryRoot: repoRoot || null,
      files,
      taskFiles,
      baselineFiles,
      baseline: state.gitBaseline ?? [],
      round: await runtime.readChanges(id),
    },
  });
}

export async function handleTaskGitDiff(id: string, query: URLSearchParams): Promise<RouteResult> {
  const { store } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  const filePath = query.get("path") ?? "";
  if (!filePath) return jsonApi(json({ error: apiError("bad_request", "path 是必填项", { status: 400 }) }), null);
  return json(await getGitFileDiff(state.cwd, filePath));
}

function gitRestricted(state: TaskState) {
  return Boolean(state.workflow || state.assignment);
}

/** 本地安全提交：只提交任务产生且未在基线的文件；错误信息校验、拒绝敏感文件。 */
export async function handleTaskGitCommit(id: string, body: Record<string, unknown>): Promise<RouteResult> {
  const { store, hub } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  if (gitRestricted(state)) return jsonApi(json({ error: apiError("workflow_forbidden", "工作流不允许修改 Git 仓库", { status: 403 }) }), null);
  const message = typeof body.message === "string" ? body.message : "";
  const decision = await validateCommit({ cwd: state.cwd, baseline: state.gitBaseline ?? [], message });
  if (!decision.allowed) {
    const reasonMap: Record<string, string> = {
      invalid_message: decision.messageError ?? "提交信息不符合规范",
      no_git: "不是 Git 仓库",
      empty: "没有可提交的任务改动",
      includes_baseline: "仅剩任务开始前已有的改动，未发现任务新改动；混入既有改动需明确审批",
    };
    return jsonApi(json({ error: apiError("commit_rejected", reasonMap[decision.reason ?? ""] ?? "提交被拒绝", { status: 409 }) }), null);
  }
  const result = await commitTaskFiles(state.cwd, decision.stagedFiles ?? [], message);
  if (!result.ok) {
    return jsonApi(json({ error: apiError("commit_failed", result.message ?? "提交失败", { status: 500 }) }), null);
  }
  await hub.emit(id, "git_changed", { committedSha: result.commitSha });
  return json({ ok: true, commit: result });
}

/** 推送审批前检查和生成审批卡（不执行远程操作直到审批通过）。 */
export async function handleTaskGitPush(id: string): Promise<RouteResult> {
  const { store, runtime } = getTaskContext();
  const state = store.get(id);
  if (!state) return jsonApi(json({ error: apiError("task_not_found", "任务不存在", { status: 404 }) }), null);
  if (gitRestricted(state)) return jsonApi(json({ error: apiError("workflow_forbidden", "工作流不允许修改 Git 仓库", { status: 403 }) }), null);
  const pushCheck = await checkPush(state.cwd);
  if (!pushCheck.allowed) {
    const reasons: Record<string, string> = {
      no_git: "不是 Git 仓库",
      no_branch: "无法确定当前分支",
      no_upstream: `当前分支 ${pushCheck.branch ?? ""} 未配置上游远程，无法推送`,
    };
    return jsonApi(json({ error: apiError("push_rejected", reasons[pushCheck.reason ?? ""] ?? "推送前检查失败", { status: 409 }) }), null);
  }
  // 推送始终生成审批卡：通过后执行 pushRemote
  const identity=await pushIdentity(state.cwd);
  if(!identity) return json({error:apiError("push_rejected","无法核实推送目标")},409);
  const {remote,branch,head,digest}=identity;
  const intervention = await runtime.createIntervention(id, {
    kind: "confirm",
    title: "推送代码",
    pushDigest:digest,
    message: `将 ${head.slice(0,12)} 推送到 ${remote} 的 ${branch} 分支？`,
    safeLabel: "git push",
    impact: `推送到远程 ${remote}（${branch}）`,
    action: async () => (await pushIdentity(state.cwd))?.digest===digest
      ? pushRemote(state.cwd, remote, branch)
      : {ok:false,message:"推送授权已失效"},
  });
  return json({ ok: true, approvalRequestId: intervention.id, push: { branch, remote } });
}



/** 工作台任务摘要事件流（所有任务状态事件）。 */
export function handleTaskEventsGlobal(): RouteResult {
  const { hub, store } = getTaskContext();
  return {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
    stream: (write, close) => {
      const cleanup = hub.subscribeGlobalSse(write, close);
      // 首帧推送当前任务快照
      write(`data: ${JSON.stringify({ type: "task_snapshot", tasks: store.findAll().map(serializeTask), seq: 0 })}\n\n`);
      const heartbeat = setInterval(() => write(":\n\n"), 30_000);
      return () => {
        cleanup();
        clearInterval(heartbeat);
        close();
      };
    },
  };
}

function parseAfterSeq(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * 计算任务事件补发起始 seq。
 * - query 的 afterSeq 与 SSE 的 Last-Event-ID 均为可选，非法值忽略；
 * - 两者都缺失时返回 latestSeq，首次订阅只收实时事件，不重放历史；
 * - 两者并存取较大值；结果限制在 [0, latestSeq]。
 */
export function resolveTaskAfterSeq(
  rawQuery: string | null,
  rawHeader: string | null | undefined,
  latestSeq: number,
): number {
  const querySeq = parseAfterSeq(rawQuery);
  const headerSeq = parseAfterSeq(rawHeader);
  if (querySeq === null && headerSeq === null) return latestSeq;
  return Math.min(Math.max(querySeq ?? 0, headerSeq ?? 0), latestSeq);
}

/**
 * 任务详情事件流。
 * 重连时浏览器 EventSource 自动携带 Last-Event-ID；也可通过 ?afterSeq=N 显式补发。
 */
export function handleTaskEvents(
  id: string,
  query: URLSearchParams,
  lastEventId?: string | null,
): RouteResult {
  const { hub, store } = getTaskContext();
  const state = store.get(id);
  if (!state) return {
    status: 404,
    headers: { "Content-Type": "application/json" },
    body: toApiErrorBody(apiError("task_not_found", "任务不存在", { status: 404 })),
  };

  const afterSeq = resolveTaskAfterSeq(query.get("afterSeq"), lastEventId, state.lastEventSeq);

  return {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
    stream: (write, close) => {
      const cleanup = hub.subscribeTaskSse(id, write, close, afterSeq);
      const heartbeat = setInterval(() => write(":\n\n"), 30_000);
      return () => {
        cleanup();
        clearInterval(heartbeat);
        close();
      };
    },
  };
}

/** 任务专属关系图组件接口；交互反馈不写入业务检查点。 */
export async function handleResearchGraph(id: string, body: Record<string, unknown>): Promise<RouteResult> {
  const task = getTaskContext().store.get(id);
  if (!task?.autonomy || task.mode !== "research") return json({ error: "科研任务不存在" }, 404);
  try {
    const graph = getResearchService().graph(id);
    if (body.action === "report" && Object.keys(body).every((key) => ["action", "report"].includes(key))) return json(graph.receive(body.report));
    return json(await graph.call(body));
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 400); }
}
