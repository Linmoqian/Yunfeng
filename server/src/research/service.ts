/* 科研任务编排：复用 TaskStore、审批和 SSE，管理停止、恢复与文件事件。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { summarizeMissing } from "./decision/presentation.js";
import { RelevanceAnalyzer } from "./relevance/analysis.js";
import { moveRelations } from "./decision/relations.js";
import { ResearchGraphComponent } from "./graph-component.js";
import { createHash, randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { getTaskContext } from "../task/task-context.js";
import { getMemoryContext } from "../plugins/memory/index.js";
import { ProjectCore, planAuthorized } from "./core.js";
import { PiResearchBridge } from "./hooks/pi-bridge.js";
import { observedPaths } from "./context.js";
import { parseResearchSkills, loadResearchSkills } from "./skills.js";
import { getAgentDir } from "../agent/sdk.js";
import { piReasoner } from "./reasoner.js";
import { JobExecutor } from "./executor.js";
import { ResearchRuntime } from "./runtime.js";
import { LifecycleLane, unresolvedJob } from "./lifecycle.js";
import { projectPath } from "./project.js";
import { record, step, text } from "./validation.js";
import { createDecision } from "./decision/engine.js";
import { HookLayer } from "./hooks/layer.js";
import { FileHooks } from "./hooks/files.js";
import { researchEvent, type ResearchEvent } from "./hooks/types.js";
import { researchMessageRole } from "./messages.js";
import { researchComponents, settleResearchReports } from "./components.js";
import type { Plan } from "./types.js";
import { toolArbiter } from "./tool-arbiter.js";
import { stopResearchJob } from "./terminal.js";
import { taskHorizon } from "./horizon-ports.js";
import type { TaskCommand, TaskModelRef, TaskState } from "../task/types.js";
import type { WakeClaim, WakeIntent } from "../task/internal-operation-store.js";

const phaseLabels = { OBSERVING: "观察项目", PLANNING: "制定计划", EXECUTING: "提交实验", WAITING: "等待事件", REFLECTING: "核对与反思", PAUSED: "已暂停", COMPLETED: "目标已验收", FAILED: "需要处理" };
const lifecycleWakePrefix = "research:lifecycle:";
type LifecycleAction = Extract<ResearchEvent, { kind: "lifecycle" }>["action"];
const lifecycleWakes = (intents: WakeIntent[]) => intents.filter((intent) => intent.key.startsWith(lifecycleWakePrefix) && intent.event.kind === "lifecycle");
const taskWakePrefix = (goal: string) => `${lifecycleWakePrefix}${createHash("sha256").update(goal).digest("hex")}:`;
const activeCheckpoint = (task: TaskState | undefined) => task?.mode === "research" && task.status !== "archived" && task.autonomy
  && !["PAUSED", "FAILED", "COMPLETED"].includes(task.autonomy.phase) ? task.autonomy : undefined;
export function publicResearchTask(task: TaskState) {
  return { ...task, ...(task.autonomy ? { autonomy: { ...task.autonomy, observation: undefined } } : {}) };
}
export class ResearchService {
  constructor(private readonly context = getTaskContext(), private readonly memory = getMemoryContext().service, private readonly reasoner = piReasoner, private readonly relevance = new RelevanceAnalyzer()) {}
  private readonly jobs = new JobExecutor();
  private readonly instances = new Map<string, { runtime: ResearchRuntime; controller: AbortController; hooks: HookLayer; files: FileHooks; bridge: PiResearchBridge; finishLifecycle(): void }>();
  private readonly pendingStarts = new Set<string>();
  private wakeQueueRecovered = false;
  private closed = false;
  private readonly lifecycle = new LifecycleLane();
  private readonly recovering = new Map<string, Promise<void>>();
  private readonly graphRequests = new Set<string>();
  private readonly graphAbort = new AbortController();
  private readonly graphs = new Map<string, ResearchGraphComponent>();
  horizon(id: string) {
    const read = () => {
      const task = this.context.store.get(id);
      if (!task?.autonomy || task.mode !== "research") throw new Error("科研任务不存在");
      return task;
    };
    return taskHorizon(read);
  }
  graph(id: string): ResearchGraphComponent {
    const task = this.context.store.get(id);
    if (!task?.autonomy || task.mode !== "research") throw new Error("科研任务不存在");
    let graph = this.graphs.get(id);
    if (!graph) { graph = new ResearchGraphComponent(() => this.context.store.get(id)!, Date.now, (node, parent, revision) => this.moveNode(id, node, parent, revision), (node, revision) => this.relateNode(id, node, revision), (revision) => this.summarizeNodes(id, revision)); this.graphs.set(id, graph); }
    return graph;
  }

  private async moveNode(id: string, node: string, parent: string, revision: number): Promise<void> {
    const task = this.context.store.get(id)!;
    if (task.lastEventSeq !== revision) throw new Error("GRAPH_CONFLICT：请重新读取关系图版本");
    if (this.instances.get(id)?.runtime.busy || task.autonomy?.jobId || task.autonomy?.approvalId || !["WAITING", "PAUSED", "COMPLETED", "FAILED"].includes(task.autonomy?.phase ?? "")) throw new Error("GRAPH_BUSY：等待当前科研阶段完成后再调整");
    if (!task.autonomy?.decision) throw new Error("目标树尚未建立");
    const decision = moveRelations(task.autonomy.decision, [{ node, parent }]);
    if (JSON.stringify(decision) === JSON.stringify(task.autonomy.decision)) return;
    this.context.store.update(id, (state) => { state.autonomy!.decision = decision; });
    await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
  }

  private async relateNode(id: string, node: string, revision: number): Promise<void> {
    const task = this.context.store.get(id)!;
    const check = () => {
      if (this.closed || task.lastEventSeq !== revision) throw new Error("GRAPH_CONFLICT：请重新读取关系图版本");
      if (this.instances.get(id)?.runtime.busy) throw new Error("GRAPH_BUSY：等待当前科研阶段完成后再分析");
    };
    check();
    if (this.graphRequests.has(id) || this.graphRequests.size >= 4) throw new Error("GRAPH_BUSY：相关性分析正在进行，请稍后重试");
    if (!task.autonomy?.decision) throw new Error("目标树尚未建立");
    this.graphRequests.add(id);
    try {
      const decision = await this.relevance.analyze(task.autonomy.decision, node, this.reasoner(task.cwd, task.autonomy.decisionModel ?? task.model, { skills: task.autonomy.skills }), this.graphAbort.signal);
      check();
      if (JSON.stringify(decision) === JSON.stringify(task.autonomy.decision)) return;
      this.context.store.update(id, (state) => { state.autonomy!.decision = decision; });
      await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
    } finally { this.graphRequests.delete(id); }
  }

  private async summarizeNodes(id: string, revision: number): Promise<void> {
    const task = this.context.store.get(id)!;
    const check = (request = true) => {
      if (this.closed || task.lastEventSeq !== revision) throw new Error("GRAPH_CONFLICT：请重新读取关系图版本");
      if (this.instances.get(id)?.runtime.busy || (request && this.graphRequests.has(id))) throw new Error("GRAPH_BUSY：等待当前科研阶段或组件操作完成");
    };
    check();
    if (!task.autonomy?.decision || this.graphRequests.size >= 4) throw new Error("节点摘要暂不可用");
    this.graphRequests.add(id);
    try {
      const decision = await summarizeMissing(task.autonomy.decision, this.reasoner(task.cwd, task.autonomy.decisionModel ?? task.model, { skills: task.autonomy.skills }), AbortSignal.any([this.graphAbort.signal, AbortSignal.timeout(45_000)]));
      check(false);
      if (JSON.stringify(decision) === JSON.stringify(task.autonomy.decision)) return;
      this.context.store.update(id, (state) => { state.autonomy!.decision = decision; });
      await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
    } finally { this.graphRequests.delete(id); }
  }

  async create(cwd: string, goal: string, model: TaskModelRef | undefined, options: Record<string, unknown>, startImmediately = true): Promise<TaskState> {
    text(goal, 10000);
    const root = await realpath(cwd);
    if (!(await stat(root)).isDirectory()) throw new Error("科研范围必须是项目目录");
    if (this.closed) throw new Error("科研服务已停止");
    if (startImmediately && this.instances.size >= 4) throw new Error("自主任务容量已满，先暂停一个任务");
    const skills = parseResearchSkills(options.skills);
    await loadResearchSkills(root, getAgentDir(), skills);
    if (this.closed) throw new Error("科研服务已停止");
    const maxCycles = options.maxCycles ?? 20;
    if (!Number.isInteger(maxCycles) || Number(maxCycles) < 1 || Number(maxCycles) > 1000) throw new Error("轮次预算必须在 1 到 1000 之间");
    const decisionBudget = options.decisionBudget ?? 10;
    if (typeof decisionBudget !== "number" || !Number.isFinite(decisionBudget) || decisionBudget <= 0 || decisionBudget > 1000) throw new Error("决策成本预算必须在 0 到 1000 之间");
    const decisionModel = options.decisionModel === undefined ? undefined : record(options.decisionModel);
    const strategyModel = decisionModel ? { provider: text(decisionModel.provider, 200), modelId: text(decisionModel.modelId, 200) } : undefined;
    const permissions = options.permissions === undefined ? {} : record(options.permissions);
    const commands = permissions.commands ?? [];
    const roots = permissions.writeRoots ?? [".lin/experiments"];
    if (!Array.isArray(commands) || commands.length > 20 || !Array.isArray(roots) || roots.length > 8) throw new Error("科研权限清单无效");
    const parsedCommands = commands.map((cmd) => {
      const row = step({ ...record(cmd), action: "run_command" });
      if (row.action !== "run_command") throw new Error("命令清单无效");
      return { program: row.program, args: row.args };
    });
    const writeRoots = roots.map((value) => text(value, 500));
    for (const path of writeRoots) await projectPath(root, path);
    if (this.closed) throw new Error("科研服务已停止");
    const task = this.context.store.create({ cwd: root, sessionId: `research-${randomUUID()}`, title: goal.slice(0, 60), source: "task" });
    this.context.store.update(task.id, (s) => {
      s.mode = "research"; s.model = model; s.activeToolNames = ["observe", "plan", "execute", "reflect"];
      s.autonomy = { schemaVersion: 1, goal, phase: startImmediately ? "OBSERVING" : "PAUSED", cycle: 0, maxCycles: Number(maxCycles), reason: startImmediately ? "开始观察项目" : "等待工程师确认并开始", ...(skills.length ? { skills } : {}), permissions: { commands: parsedCommands, writeRoots }, decision: createDecision(goal, decisionBudget), ...(strategyModel ? { decisionModel: strategyModel } : {}) };
      if (!startImmediately) {
        s.status = "waiting_input";
        s.currentAction = "等待工程师确认并开始";
      }
    });
    await this.message(task.id, goal, "user");
    if (startImmediately) {
      this.enqueueLifecycleWake(task, "started", "created");
      this.start(task.id);
    }
    return task;
  }

  private initializeWakeQueue(): void {
    if (this.wakeQueueRecovered) return;
    this.context.store.recoverWakeIntents();
    this.wakeQueueRecovered = true;
  }

  private enqueueLifecycleWake(task: TaskState, action: LifecycleAction, cause: string): void {
    this.initializeWakeQueue();
    this.context.store.registerWakeIntent(task.id, `${taskWakePrefix(task.autonomy!.goal)}${action}:${cause}`, researchEvent({ kind: "lifecycle", action }));
  }

  private settleWake(claim: WakeClaim, outcome: "complete" | "retry" = "complete"): void {
    if (!this.context.store.settleWakeIntent(claim.taskId, claim.key, claim.claimToken, outcome)) {
      throw new Error("科研唤起认领已失效");
    }
  }

  private discardWakes(id: string, discard: (intent: WakeIntent) => boolean): void {
    for (const intent of lifecycleWakes(this.context.store.listWakeIntents(id))) {
      if (!discard(intent)) continue;
      const claim = this.context.store.claimWakeIntent(id, intent.key);
      if (claim) this.settleWake(claim);
    }
  }

  private drainPendingStarts(): void {
    for (const id of this.pendingStarts) {
      if (this.closed || this.instances.size >= 4) break;
      this.start(id);
    }
  }

  private start(id: string): void {
    this.pendingStarts.delete(id);
    if (this.closed || this.instances.has(id)) return;
    const task = this.context.store.get(id);
    if (!task || !activeCheckpoint(task)) return;
    if (this.instances.size >= 4) {
      this.pendingStarts.add(id);
      return;
    }
    const controller = new AbortController();
    let runtime: ResearchRuntime;
    let lifecycleClaim: WakeClaim | undefined;
    let settlementBlocked = false;
    const settleLifecycle = (outcome: "complete" | "retry" = "complete") => {
      if (!lifecycleClaim) return;
      try {
        this.settleWake(lifecycleClaim, outcome);
      } catch (error) {
        settlementBlocked = true;
        throw error;
      }
      lifecycleClaim = undefined;
      settlementBlocked = false;
    };
    const offerLifecycle = () => {
      const state = activeCheckpoint(this.context.store.get(id));
      if (this.closed || !state || controller.signal.aborted || runtime.busy || lifecycleClaim || state.approvalId || unresolvedJob(state)) return;
      const prefix = taskWakePrefix(state.goal);
      for (const intent of lifecycleWakes(this.context.store.listWakeIntents(id))) {
        const claim = this.context.store.claimWakeIntent(id, intent.key);
        if (!claim) continue;
        if (!claim.key.startsWith(prefix) || state.trigger?.signals.some((signal) => signal.event.id === claim.event.id)) {
          this.settleWake(claim);
          continue;
        }
        lifecycleClaim = claim;
        if (!hooks.publish(claim.event)) settleLifecycle("retry");
        break;
      }
    };
    // 结算失败时保留上一轮 trigger，重启才能确认该意图已派发。
    const hooks = new HookLayer(() => task.autonomy!, (signals) => !this.closed && !settlementBlocked && !runtime.busy && !task.autonomy!.approvalId && (!task.autonomy!.jobId || (!!task.autonomy!.result && signals.some((s) => s.event.kind === "job_completed" || s.event.kind === "lifecycle"))), (signals) => runtime.trigger(signals));
    const files = new FileHooks(() => task, (event) => { hooks.publish(event); }, (error) => {
      void this.pause(id, `项目 Hook 失效：${error.message}`).then(() => this.context.hub.emit(id, "task_updated", publicResearchTask(task))).catch((failure) => console.error("[research] Hook 停止失败", (failure as Error).message));
    });
    const bridge = new PiResearchBridge(id, () => observedPaths(task), (event) => hooks.publish(event));
    const resources = { skills: task.autonomy?.skills, bridge };
    const executeReason = this.reasoner(task.cwd, task.model, resources);
    const strategy = this.reasoner(task.cwd, task.autonomy?.decisionModel ?? task.model, resources);
    const core = new ProjectCore(() => this.context.store.get(id)!, executeReason, this.memory, this.jobs, controller.signal, async (result) => {
      if (await runtime.receive(result)) hooks.publish(researchEvent({ kind: "job_completed", jobId: result.job_id, status: result.status }));
    }, strategy, async (patch, signal) => {
      const jobId = task.autonomy!.jobId!;
      const components = researchComponents(task.cwd, jobId, () => task.autonomy!.component, async (view) => toolArbiter.run({ tool: "horizon", resources: [{ key: `component:${task.cwd}`, write: true }], signal }, async () => {
        signal.throwIfAborted(); controller.signal.throwIfAborted();
        if (task.autonomy!.jobId !== jobId) throw new Error("科研组件作业已失效");
        const previous = task.autonomy!.component;
        if (previous && JSON.stringify({ ...previous.state, updatedAt: undefined }) === JSON.stringify({ ...view, updatedAt: undefined })) return previous;
        const snapshot = { component: "research" as const, revision: (previous?.revision ?? 0) + 1, state: view };
        this.context.store.update(id, (s) => { s.autonomy!.component = snapshot;
          const node = s.autonomy!.decision?.nodes.find((n) => n.jobId === jobId);
          if (node) node.report = snapshot; });
        await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
        return snapshot;
      }), signal);
      await components.patch("research", patch);
    }, async (target) => {
      const result = await this.graph(id).call({ action: "focus", component: "research-graph", target });
      return JSON.stringify(result);
    }, () => this.graph(id).status(), (tree, node, signal) => this.relevance.analyze(tree, node, strategy, signal), (domain) => this.horizon(id).read(domain, controller.signal), async (event) => { await this.context.hub.emit(id, event.type, event.data); });
    runtime = new ResearchRuntime(core, {
      read: () => this.context.store.get(id)!,
      save: async (change) => {
        const previousResult = this.context.store.get(id)!.autonomy!.result;
        const previousJob = this.context.store.get(id)!.autonomy!.jobId;
        this.context.store.update(id, (s) => {
          change(s.autonomy!);
          const phase = s.autonomy!.phase;
          s.status = phase === "COMPLETED" ? "completed" : phase === "FAILED" ? "failed" : phase === "WAITING" || phase === "PAUSED" ? (s.autonomy!.approvalId ? "waiting_approval" : "waiting_input") : "running";
          s.phase = phase === "COMPLETED" ? "done" : phase === "REFLECTING" ? "verifying" : phase === "PLANNING" ? "planning" : "implementing";
          s.currentAction = `${phaseLabels[phase]}：${s.autonomy!.reason}`;
        });
        const current = this.context.store.get(id)!.autonomy!;
        if (current.phase === "EXECUTING" && current.jobId !== previousJob) await this.context.runtime.beginChanges(id);
        if ((previousJob && !current.jobId) || (current.result && current.result !== previousResult && current.result.status !== "running")) await this.context.runtime.finishChanges(id);
        await this.context.hub.emit(id, "task_updated", publicResearchTask(this.context.store.get(id)!));
      },
      message: (value) => this.message(id, value),
      authorize: (plan) => planAuthorized(this.context.store.get(id)!, plan),
      requestApproval: (plan) => this.requestApproval(id, plan),
      settled: () => {
        try {
          settleLifecycle();
          offerLifecycle();
        } catch {
          console.error("[research] 科研唤起结算或认领失败，保留记录供恢复");
        } finally {
          hooks.flush();
        }
      },
    });
    this.instances.set(id, { runtime, controller, hooks, files, bridge, finishLifecycle: settleLifecycle });
    const listener = this.context.hub.subscribeTask(id, (event) => {
      if (event.type === "task_updated") files.refresh();
      if (["COMPLETED", "FAILED", "PAUSED"].includes(task.autonomy!.phase)) {
        controller.abort();
        hooks.close(); bridge.close();
        void Promise.all([runtime.stop(), files.close()]).finally(() => {
          if (this.instances.get(id)?.runtime === runtime) {
            this.instances.delete(id);
            settleLifecycle();
            this.discardWakes(id, () => true);
            this.drainPendingStarts();
          }
        }).catch(() => console.error("[research] 无法结束科研唤起"));
      }
    });
    controller.signal.addEventListener("abort", listener, { once: true });
    files.refresh();
    try { offerLifecycle(); }
    catch { console.error("[research] 科研唤起认领失败，保留记录供恢复"); }
  }

  private async requestApproval(id: string, plan: Plan): Promise<void> {
    const signal = this.instances.get(id)?.controller.signal;
    if (!signal || signal.aborted) return;
    const item = await this.context.runtime.createIntervention(id, { kind: "confirm", title: "执行科研计划", message: `${plan.reason}\n\n${JSON.stringify({ steps: plan.steps, success_condition: plan.success_condition }, null, 2)}`, impact: "命令使用本机权限执行，请核对文件内容、项目脚本与参数" });
    if (signal.aborted) { this.context.runtime.invalidateInterventionsForTask(id); return; }
    this.context.store.update(id, (s) => { s.autonomy!.approvalId = item.id; });
    await this.context.hub.emit(id, "task_updated", publicResearchTask(this.context.store.get(id)!));
  }
  resolve(id: string, requestId: string, approved: boolean): Promise<boolean> {
    return this.lifecycle.run(id, () => this.resolveApproval(id, requestId, approved));
  }
  private async resolveApproval(id: string, requestId: string, approved: boolean): Promise<boolean> {
    if (this.closed) return false;
    const task = this.context.store.get(id);
    if (!task?.autonomy || task.autonomy.approvalId !== requestId || !this.context.store.listInterventions(id).some((i) => i.id === requestId && i.status === "pending")) return false;
    this.context.runtime.resolveIntervention(id, requestId, approved);
    this.context.store.update(id, (s) => { delete s.autonomy!.approvalId; if (approved) s.autonomy!.authorizedPlan = JSON.stringify(s.autonomy!.plan); });
    if (approved) this.instances.get(id)?.hooks.publish(researchEvent({ kind: "approval_granted", requestId }));
    else {
      await this.pauseTask(id, "科学家拒绝了实验计划");
      this.drainPendingStarts();
    }
    return true;
  }
  command(id: string, command: TaskCommand): Promise<unknown> {
    return this.lifecycle.run(id, () => this.applyCommand(id, command));
  }
  private async applyCommand(id: string, command: TaskCommand): Promise<unknown> {
    if (this.closed) throw new Error("科研服务已停止");
    const task = this.context.store.get(id)!;
    if (["prompt", "steer", "followUp"].includes(command.type)) {
      const message = text((command as { message: string }).message, 10000);
      const goal = text(`${task.autonomy!.goal}\n补充指令：${message}`, 10000);
      await this.pauseTask(id, "更新目标");
      this.context.store.update(id, (s) => { s.autonomy!.goal = goal; });
      await this.message(id, message, "user");
      await this.resumeTask(id);
    } else if (["abort", "complete", "archive"].includes(command.type)) {
      await this.pauseTask(id, "科学家主动停止");
      if (command.type !== "abort") this.context.store.update(id, (s) => { s.status = command.type === "archive" ? "archived" : "completed"; });
    } else if (command.type === "retry" || command.type === "reopen") await this.resumeTask(id);
    else if (command.type === "setModel") {
      await this.pauseTask(id, "模型已切换，请继续任务");
      this.context.store.update(id, (s) => { s.model = { provider: command.provider, modelId: command.modelId }; });
    } else if (command.type === "getQueue" || command.type === "clearQueue") return { steering: [], followUp: [] };
    else throw new Error("科研模式仅通过四个核心接口运行，此命令不适用");
    await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
    this.drainPendingStarts();
    return { ok: true };
  }
  /** 本地受信适配器报告观察文件变化；暂停或不在观察范围时返回 false。 */
  notify(id: string, paths: readonly string[]): boolean {
    return this.instances.get(id)?.bridge.notify(paths) ?? false;
  }
  pause(id: string, reason: string): Promise<void> {
    return this.lifecycle.run(id, async () => {
      await this.pauseTask(id, reason);
      this.drainPendingStarts();
    });
  }
  private async pauseTask(id: string, reason: string): Promise<void> {
    const item = this.instances.get(id), task = this.context.store.get(id)!;
    this.pendingStarts.delete(id);
    this.context.store.update(id, (s) => { s.autonomy!.phase = "PAUSED"; s.autonomy!.reason = reason; s.status = "waiting_input"; s.currentAction = `已暂停：${reason}`; delete s.autonomy!.authorizedPlan; });
    this.context.runtime.invalidateInterventionsForTask(id);
    this.context.store.update(id, (s) => { delete s.autonomy!.approvalId; });
    item?.controller.abort(); item?.hooks.close(); item?.bridge.close();
    const fileStopping = item?.files.close();
    const stopping = item?.runtime.stop();
    this.publishState(task);
    let cleanupError: unknown;
    try {
      const recovery = this.recovering.get(id);
      if (recovery) { this.recovering.delete(id); await recovery.catch(() => {}); }
      if (task.autonomy?.jobId) {
        await this.jobs.cancel(task.autonomy.jobId);
        await stopResearchJob(task.autonomy.jobId);
      }
    } catch (error) {
      cleanupError = error;
      this.context.store.update(id, (s) => { s.autonomy!.reason = (error as Error).message; s.currentAction = `已暂停：${s.autonomy!.reason}`; });
      this.publishState(task);
    } finally {
      await stopping;
      await fileStopping;
      if (unresolvedJob(task.autonomy!)) {
        this.context.store.update(id, (s) => { s.autonomy!.result = { job_id: s.autonomy!.jobId!, status: "interrupted", output: "作业未返回结果，核对项目后继续", completedAt: new Date().toISOString() }; settleResearchReports(s.autonomy!, s.autonomy!.result); });
        this.publishState(task);
      }
      this.instances.delete(id);
      item?.finishLifecycle();
      this.discardWakes(id, () => true);
    }
    if (cleanupError) throw cleanupError;
  }

  resume(id: string): Promise<void> {
    return this.lifecycle.run(id, () => this.resumeTask(id));
  }
  private async resumeTask(id: string): Promise<void> {
    if (this.closed) throw new Error("科研服务已停止");
    const instance = this.instances.get(id);
    if (instance && !instance.controller.signal.aborted) return;
    await this.pauseTask(id, "准备继续");
    if (this.closed || this.instances.size >= 4) throw new Error("自主任务容量已满");
    this.context.store.update(id, (s) => { s.autonomy!.phase = "OBSERVING"; s.autonomy!.maxCycles = Math.max(s.autonomy!.maxCycles, s.autonomy!.cycle + 20); });
    this.enqueueLifecycleWake(this.context.store.get(id)!, "resumed", randomUUID());
    this.start(id);
  }
  recover(): void {
    if (this.closed) return;
    this.initializeWakeQueue();
    for (const task of this.context.store.findAll().filter((s) => s.mode === "research" && s.autonomy?.schemaVersion === 1)) {
      if (this.instances.has(task.id) || this.recovering.has(task.id)) continue;
      if (task.status === "archived") {
        this.discardWakes(task.id, () => true);
        continue;
      }
      const state = task.autonomy!;
      if (unresolvedJob(state)) {
        this.discardWakes(task.id, () => true);
        this.context.runtime.invalidateInterventionsForTask(task.id);
        this.context.store.update(task.id, (s) => { s.autonomy!.result = { job_id: state.jobId!, status: "interrupted", output: "服务重启，作业结果未知；不会自动重跑", completedAt: new Date().toISOString() }; settleResearchReports(s.autonomy!, s.autonomy!.result); delete s.autonomy!.approvalId; delete s.autonomy!.authorizedPlan; s.autonomy!.phase = "PAUSED"; s.autonomy!.reason = "作业中断，核对后继续"; s.status = "waiting_input"; s.currentAction = "已暂停：作业中断，核对后继续"; });
        const recovery = stopResearchJob(state.jobId!).catch((error) => {
          this.context.store.update(task.id, (s) => { s.autonomy!.reason = (error as Error).message; s.currentAction = `已暂停：${s.autonomy!.reason}`; });
          this.publishState(task);
          throw error;
        });
        this.recovering.set(task.id, recovery);
        void recovery.catch(() => {});
        this.publishState(task);
      } else if (state.approvalId || state.authorizedPlan) {
        this.discardWakes(task.id, () => true);
        this.context.runtime.invalidateInterventionsForTask(task.id);
        this.context.store.update(task.id, (s) => { delete s.autonomy!.approvalId; delete s.autonomy!.authorizedPlan; s.autonomy!.phase = "PAUSED"; s.autonomy!.reason = "重启后授权已失效"; s.status = "waiting_input"; s.currentAction = "已暂停：重启后授权已失效"; });
        this.publishState(task);
      } else {
        const active = activeCheckpoint(task);
        const prefix = taskWakePrefix(state.goal);
        const dispatched = new Set(state.trigger?.signals.map((item) => item.event.id));
        // Runtime 在观察及派发作业前保存已接收的信号。重启时先结算该信号，恢复从最新检查点另行唤起。
        this.discardWakes(task.id, (intent) => !active || !intent.key.startsWith(prefix) || dispatched.has(intent.event.id));
        if (!active) continue;
        const pending = lifecycleWakes(this.context.store.listWakeIntents(task.id)).some((intent) => intent.key.startsWith(prefix) && !dispatched.has(intent.event.id));
        if (!pending && (state.result || state.phase !== "WAITING")) {
          const lastEvent = state.trigger?.signals.at(-1)?.event.id ?? "legacy";
          this.enqueueLifecycleWake(task, "recovered", `${state.phase}:${state.cycle}:${state.result?.job_id ?? "no-job"}:${lastEvent}`);
        }
        // 普通等待只恢复订阅，文件 Hook 绑定后会回读并在真实事实变化时唤起。
        this.start(task.id);
      }
    }
  }
  private publishState(task: TaskState): void {
    void this.context.hub.emit(task.id, "task_updated", publicResearchTask(task)).catch(() => console.error("[research] 生命周期状态通知失败"));
  }
  conversation(id: string) {
    const messages = this.context.store.readEvents(id, 0).filter((e) => e.type === "message_completed").map((e) => (e.data as { message?: { id: string; role: string; content: string } }).message).filter(Boolean);
    return { context: { messages: messages.map((m) => ({ ...m!, role: researchMessageRole(m!.role, m!.content) })), entryIds: messages.map((m) => m!.id) } };
  }
  private async message(id: string, content: string, role = "assistant"): Promise<void> {
    await this.context.hub.emit(id, "message_completed", { message: { id: randomUUID(), role: researchMessageRole(role, content), content } });
  }
  async close(): Promise<void> {
    this.graphAbort.abort();
    this.closed = true;
    this.pendingStarts.clear();
    await this.lifecycle.drain();
    this.graphs.clear();
    const failures: unknown[] = [];
    for (const id of [...this.instances.keys()]) {
      try { await this.pause(id, "服务停止，手动继续后恢复"); } catch (error) { failures.push(error); }
    }
    await this.jobs.close();
    await Promise.allSettled(this.recovering.values());
    if (failures.length) throw new Error("TERMINAL_CLEANUP_FAILED：部分科研终端未确认回收，请核对内置终端");
  }
}
let instance: ResearchService | undefined;
export function getResearchService(): ResearchService { return instance ??= new ResearchService(); }
