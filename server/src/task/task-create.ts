// 在创建会话和任务前核对主体与业务范围，按既有接口返回结果。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { registerAssignment } from "../runtime/assignment.js";
import { AcceptanceError } from "../research/acceptance.js";
import { AuthorityError } from "../research/authority.js";
import { BudgetBlocked } from "../runtime/budget.js";
import { getResearchService, publicResearchTask } from "../research/service.js";
import { startRpcSession } from "../rpc-manager.js";
import { json, type RouteResult } from "../routes.js";
import { getTaskContext } from "./task-context.js";
import { apiError, toApiErrorBody } from "./types.js";
import { createWorkflow } from "./personal-workflow.js";
import { validateTaskAgent } from "./runtime-profiles.js";
import { controlBlock } from "../runtime/storage/control.js";

type Body = Record<string, unknown>;

function problem(code: string, message: string, status = 400) {
  return json(toApiErrorBody(apiError(code, message)), status);
}

function selectedModel(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { provider, modelId } = value as Body;
  if (typeof provider === "string" && typeof modelId === "string") return { provider, modelId };
}

function project(body: Body) {
  const explicit = typeof body.cwd === "string" && !!body.cwd.trim();
  const cwd = explicit ? String(body.cwd) : process.cwd();
  const message = typeof body.message === "string" ? body.message : "";
  const agentId = typeof body.agentId === "string" ? body.agentId : undefined;
  return { cwd, explicit, agentId, message, model: selectedModel(body.model) };
}
type Project = ReturnType<typeof project>;

async function assign(body: Body, { cwd, message }: Project) {
  const { store, hub } = getTaskContext();
  const directory = statSync(cwd, { throwIfNoEntry: false })?.isDirectory() ? realpathSync.native(cwd) : undefined;
  const result = registerAssignment(store, body, directory, message);
  if (result.error) {
    return problem(result.error, "团队指派无效或与原记录冲突", result.error === "assignment_conflict" ? 409 : 400);
  }
  if (result.created) await hub.emit(result.task.id, "task_updated", { status: result.task.status, created: true });
  return json({ task: publicResearchTask(result.task), sessionId: result.task.sessionId });
}

async function personal(body: Body, { cwd, explicit, agentId }: Project) {
  if (body.mode === "research" || !explicit) return problem("bad_request", "工作流需要显式项目");
  try {
    const task = await createWorkflow(cwd, body.workflow, agentId);
    return json({ task, sessionId: task.sessionId });
  } catch {
    return problem("bad_request", "工作流定义或项目无效");
  }
}

function invalidTools(tools: unknown) {
  return tools !== undefined && (!Array.isArray(tools) || tools.length > 64 ||
    tools.some(name => typeof name !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(name)));
}

async function development(tools: unknown, { cwd, model, message, explicit, agentId }: Project) {
  const { store, runtime, hub } = getTaskContext();
  if (invalidTools(tools)) return problem("bad_request", "任务工具范围无效");
  const { session, realSessionId } = await startRpcSession(`__task_new__${randomUUID()}`, "", cwd, {
    ...(model?.provider && model.modelId ? { initialModel: model } : {}),
  });
  const state = store.create({
    sessionId: realSessionId, cwd, title: message.trim().slice(0, 60) || "新建对话",
    source: "task", business: "development", agentId,
  });
  store.update(state.id, s => {
    if (explicit) s.projectKey = realpathSync.native(cwd);
    if (Array.isArray(tools)) s.allowedTools = [...tools];
  });
  if (state.allowedTools) session.inner.setActiveToolsByName(state.allowedTools);
  runtime.importSession(session);
  await hub.emit(state.id, "task_updated", { status: state.status, created: true });
  void runtime.recordGitBaseline(state.id);
  if (message.trim()) await runtime.dispatchCommand(state, { type: "prompt", message });
  return json({ task: publicResearchTask(state), sessionId: realSessionId });
}

function creationFailure(error: unknown) {
  if (error instanceof BudgetBlocked || error instanceof AcceptanceError || error instanceof AuthorityError) return problem("bad_request", error.message);
  return problem("task_create_failed", error instanceof Error ? error.message : String(error), 500);
}

/** 四种任务共用来源和主体检查，显式主体必须在创建会话或写入任务前通过校验。 */
export async function handleTaskCreate(body: Body): Promise<RouteResult> {
  const config = project(body);
  if (body.mode !== undefined && body.mode !== "development" && body.mode !== "research") {
    return problem("bad_request", "工作模式无效");
  }
  if (!existsSync(config.cwd)) return problem("bad_request", `目录不存在: ${config.cwd}`);
  const denied = controlDenied(body, config.agentId);
  if (denied) return denied;
  try {
    if (body.assignment !== undefined) return await assign(body, config);
    if (body.workflow !== undefined) return await personal(body, config);
    if (body.mode !== "research") return await development(body.allowedTools, config);
    const task = await getResearchService().create(config.cwd, config.message, config.model, body);
    return json({ task: publicResearchTask(task), sessionId: task.sessionId });
  } catch (error) {
    return creationFailure(error);
  }
}

function controlDenied(body: Body, agentId = "local") {
  const reason = controlBlock(getTaskContext().store.checkpoints, { runtime: { agentId } });
  if (reason) return problem("control_held", reason, 409);
  return validateTaskAgent(body);
}
