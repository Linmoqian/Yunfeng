/* 科研任务编排：复用 TaskStore、审批和 SSE，管理停止、恢复与文件事件。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { summarizeMissing } from "./decision/presentation.js";
import { RelevanceAnalyzer } from "./relevance/analysis.js";
import { moveRelations } from "./decision/relations.js";
import { ResearchGraphComponent } from "./graph-component.js";
import { randomUUID } from "node:crypto";
import { controlBlock } from "../runtime/storage/control.js";
import { finishResearch } from "./goals.js";
import { researchSettings, returnToObservation } from "./settings.js";
import { getTaskContext } from "../task/task-context.js";
import { getMemoryContext } from "../plugins/memory/index.js";
import { ProjectCore, planAuthorized } from "./core.js";
import { PiResearchBridge } from "./hooks/pi-bridge.js";
import { observedPaths } from "./context.js";
import { skillGuard } from "./skill-guard.js";
import { getAgentDir } from "../agent/sdk.js";
import { traceInference, interruptInference, hasPendingModel } from "./inference.js";
import { piReasoner, saveModelActivity } from "./reasoner.js";
import { JobExecutor } from "./executor.js";
import { ResearchRuntime } from "./runtime.js";
import { LifecycleWakes } from "./lifecycle-wakes.js";
import { LifecycleLane, unresolvedJob } from "./lifecycle.js";
import { approvalPrompt, approvalScope, refusalReason } from "./risk.js";
import { validTrust, saveApproval } from "./authority-grants.js";
import { text } from "./validation.js";
import { CommandRejectedError } from "../task/task-runtime.js";
import { HookLayer } from "./hooks/layer.js";
import { FileHooks } from "./hooks/files.js";
import { researchEvent } from "./hooks/types.js";
import { researchMessageRole } from "./messages.js";
import { researchComponents } from "./components.js";
import { publicResearchTask, saveProgress } from "./progress.js";
import { FollowUps } from "./follow-up.js";
import type { GoalOrigin, Plan, Result } from "./types.js";
import { expireApproval, invalidatePlan, markInterrupted, resumeCheckpoint } from "./recovery.js";
import { pauseResearch } from "./revisions.js";
import { guardJobResume, reviewJob } from "./job-review.js";
import { jobFeedback } from "./tool-feedback.js";
import { toolArbiter } from "./tool-arbiter.js";
import { stopResearchJob } from "./terminal.js";
import { taskHorizon } from "./horizon-ports.js";
import { ResearchScheduler } from "./scheduler.js";
import type { TaskCommand, TaskModelRef, TaskState } from "../task/types.js";

export { publicResearchTask } from "./progress.js";
export class ResearchService {
  constructor(private readonly context = getTaskContext(), private readonly memory = getMemoryContext().service, private readonly reasoner = piReasoner, private readonly relevance = new RelevanceAnalyzer()) { this.wakes = new LifecycleWakes(context.store); }
  private readonly wakes: LifecycleWakes;
  private readonly scheduler = new ResearchScheduler();
  private readonly jobs = new JobExecutor();
  private readonly instances = new Map<string, { runtime: ResearchRuntime; controller: AbortController; hooks: HookLayer; files: FileHooks; bridge: PiResearchBridge; finishLifecycle(): void }>();
  private closed = false;
  private readonly lifecycle = new LifecycleLane();
  private readonly follow = new FollowUps(() => this.context, this.create.bind(this), this.pause.bind(this));
  private readonly recovering = new Map<string, Promise<void>>();
  private readonly graphs = new Map<string, ResearchGraphComponent>();
  private requireControl(id: string) {
    const task = this.context.store.get(id)!;
    this.follow.checkCommand(task, "resume");
    const reason = controlBlock(this.context.store.checkpoints, task);
    if (reason) throw new CommandRejectedError("control_held", reason);
  }
  reviewSlot(id: string) { this.requireControl(id); return this.scheduler.graph(id); }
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
    if (!graph) { graph = new ResearchGraphComponent(() => this.context.store.get(id)!, Date.now, (node, parent, revision) => this.moveNode(id, node, parent, revision), (node, revision) => this.analyzeGraph(id, revision, node), (revision) => this.analyzeGraph(id, revision)); this.graphs.set(id, graph); }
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
  private async analyzeGraph(id: string, revision: number, node?: string) {
    this.requireControl(id);
    const task = this.context.store.get(id)!;
    const check = () => {
      if (this.closed || task.lastEventSeq !== revision) throw new Error("GRAPH_CONFLICT：请重新读取关系图版本");
      if (this.instances.get(id)?.runtime.busy) throw new Error("GRAPH_BUSY：等待当前科研阶段或组件操作完成");
    };
    check();
    if (!task.autonomy?.decision) throw new Error("目标树尚未建立");
    const analysis = this.scheduler.graph(id);
    try {
      // 仅允许本次推理登记、结算带来的序号前移，外部变化仍使原分析失效。
      const trace = traceInference(task, change => {
        const current = task.lastEventSeq === revision;
        this.context.store.update(id, s => saveModelActivity(s, change));
        if (current) revision = task.lastEventSeq;
      }, "graph:" + randomUUID());
      const reason = this.reasoner(task.cwd, task.autonomy.decisionModel ?? task.model, {
        skills: task.autonomy.skills, verifySkills: skillGuard(task, getAgentDir(), this.context.store.checkpoints), trace,
      });
      const decision = node === undefined
        ? await summarizeMissing(task.autonomy.decision, reason, AbortSignal.any([analysis.signal, AbortSignal.timeout(45_000)]))
        : await this.relevance.analyze(task.autonomy.decision, node, reason, analysis.signal);
      check();
      if (JSON.stringify(decision) === JSON.stringify(task.autonomy.decision)) return;
      this.context.store.update(id, s => { s.autonomy!.decision = decision; });
      await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
    } finally { analysis.close(); }
  }
  async create(cwd: string, goal: string, model: TaskModelRef | undefined, options: Record<string, unknown>, origin?: GoalOrigin | false): Promise<TaskState> {
    const project = this.follow.branchProject(origin || undefined, options.agentId);
    const { root, agentId, autonomy } = await researchSettings(this.context.store.checkpoints, cwd, goal, options, project);
    if (this.closed) throw new Error("科研服务已停止");
    if (origin) {
      const existing = this.follow.attach(origin, autonomy);
      if (existing) return existing;
    }
    const task = this.context.store.create({
      cwd: root, sessionId: `research-${randomUUID()}`, title: goal.slice(0, 60), source: "task", business: "research", agentId,
    }, s => {
      if (typeof options.cwd === "string" && options.cwd.trim()) s.projectKey = root;
      s.mode = "research"; s.model = model; s.activeToolNames = ["observe", "plan", "execute", "reflect"];
      s.autonomy = autonomy;
      if (origin === false) {
        s.status = "waiting_input";
        autonomy.phase = "PAUSED";
        s.currentAction = autonomy.reason = "等待工程师确认并开始";
      }
    });
    await this.message(task.id, goal, "user");
    if (origin !== false) this.start(task.id);
    return task;
  }
  private start(id: string, action: "started" | "resumed" | "recovered" = "started"): void {
    if (this.closed || this.instances.has(id)) return;
    const task = this.context.store.get(id)!;
    if (!this.follow.enabled(task) || controlBlock(this.context.store.checkpoints, task)) return;
    const controller = new AbortController();
    let runtime: ResearchRuntime;
    this.wakes.prepare(task, action);
    const wake = this.wakes.bind(id, () => this.closed || controller.signal.aborted || runtime.busy, (event): boolean => hooks.publish(event));
    const { settleLifecycle, offerLifecycle } = wake;
    const hooks = new HookLayer(() => task.autonomy!, (signals) => !this.closed && !wake.blocked() && !runtime.busy && !task.autonomy!.approvalId && (!task.autonomy!.jobId || (!!task.autonomy!.result && signals.some((s) => s.event.kind === "job_completed" || s.event.kind === "lifecycle"))), (signals) => runtime.trigger(signals));
    const files = new FileHooks(() => task, (event) => { hooks.publish(event); }, (error) => {
      void this.pause(id, `项目 Hook 失效：${error.message}`).then(() => this.context.hub.emit(id, "task_updated", publicResearchTask(task))).catch((failure) => console.error("[research] Hook 停止失败", (failure as Error).message));
    });
    const bridge = new PiResearchBridge(id, () => observedPaths(task), (event) => hooks.publish(event));
    const trace = traceInference(task, change => {
      this.context.store.update(id, s => saveModelActivity(s, change));
      this.publishState(task);
    });
    const verifySkills = skillGuard(task, getAgentDir(), this.context.store.checkpoints);
    const resources = { skills: task.autonomy?.skills, bridge, trace, verifySkills };
    const executeReason = this.reasoner(task.cwd, task.model, resources);
    const strategy = task.autonomy?.decisionModel ? this.reasoner(task.cwd, task.autonomy.decisionModel, resources) : executeReason;
    const core = new ProjectCore(() => this.context.store.get(id)!, executeReason, this.memory, this.jobs, controller.signal, async (result) => {
      await this.receiveJob(id, result);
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
      }), signal, task.autonomy!.plan?.pendingPublication?.digest);
      await components.patch("research", patch);
    }, async (target) => {
      const result = await this.graph(id).call({ action: "focus", component: "research-graph", target });
      return JSON.stringify(result);
    }, () => this.graph(id).status(), (tree, node, signal) => this.relevance.analyze(tree, node, strategy, signal), (domain) => this.horizon(id).read(domain, controller.signal), jobFeedback(
      async event => { await this.context.hub.emit(id, event.type, event.data); },
      change => { this.context.store.update(id, s => change(s.autonomy!)); }));
    runtime = new ResearchRuntime(core, {
      verifySkills,
      read: () => this.context.store.get(id)!,
      save: change => saveProgress(this.context, this.memory, id, change),
      message: (value) => this.message(id, value),
      authorize: (plan) => planAuthorized(this.context.store.get(id)!, plan),
      requestApproval: (plan) => this.requestApproval(id, plan),
      schedule: this.scheduler.schedule(task, controller.signal, action => {
        this.context.store.update(id, s => { s.currentAction = action; });
        this.publishState(task);
      }),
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
        this.follow.observe(task);
        void Promise.all([runtime.stop(), files.close()]).finally(() => {
          if (this.instances.get(id)?.runtime === runtime) {
            this.instances.delete(id);
            settleLifecycle();
            this.wakes.clear(id);
          }
        }).catch(() => console.error("[research] 无法结束科研唤起"));
      }
    });
    controller.signal.addEventListener("abort", listener, { once: true });
    files.refresh();
    offerLifecycle();
  }
  private async requestApproval(id: string, plan: Plan): Promise<void> {
    const signal = this.instances.get(id)?.controller.signal;
    if (!signal || signal.aborted) return;
    const scope = await approvalScope(this.context.store.get(id)!, plan);
    if (signal.aborted) return;
    const item = await this.context.runtime.createIntervention(id, approvalPrompt(plan, scope));
    if (signal.aborted) { this.context.runtime.invalidateInterventionsForTask(id); return; }
    this.context.store.update(id, (s) => { s.autonomy!.approvalId = item.id; s.autonomy!.approvalScope = scope; });
    await this.context.hub.emit(id, "task_updated", publicResearchTask(this.context.store.get(id)!));
  }
  resolve(id: string, requestId: string, approved: boolean, trust?: unknown): Promise<boolean> {
    return this.lifecycle.run(id, () => this.resolveApproval(id, requestId, approved, trust));
  }
  private async resolveApproval(id: string, requestId: string, approved: boolean, trust?: unknown): Promise<boolean> {
    if (this.closed) return false;
    const task = this.context.store.get(id);
    if (!task?.autonomy || task.autonomy.approvalId !== requestId || !this.context.store.listInterventions(id).some((i) => i.id === requestId && i.status === "pending")) return false;
    if (trust !== undefined && (!approved || !validTrust(task.autonomy, trust))) return false;
    this.context.runtime.resolveIntervention(id, requestId, approved);
    this.context.store.update(id, s => saveApproval(s.autonomy!, approved, trust));
    if (approved) this.instances.get(id)?.hooks.publish(researchEvent({ kind: "approval_granted", requestId }));
    else await this.pauseTask(id, refusalReason(task.autonomy.plan!));
    return true;
  }
  command(id: string, command: TaskCommand): Promise<unknown> {
    return this.lifecycle.run(id, () => this.applyCommand(id, command));
  }
  private async applyCommand(id: string, command: TaskCommand): Promise<unknown> {
    if (this.closed) throw new Error("科研服务已停止");
    const task = this.context.store.get(id)!;
    this.follow.checkCommand(task, command.type);
    if (task.autonomy?.phase === "COMPLETED" && !["getQueue", "archive", "complete"].includes(command.type)) {
      throw new CommandRejectedError("goal_frozen", "已验收的目标保持冻结，请另建关联目标");
    }
    if (reviewJob(task, command, change => { this.context.store.update(id, change); this.publishState(task); })) return { ok: true };
    return this.runCommand(id, command, task);
  }
  private async runCommand(id: string, command: TaskCommand, task: TaskState): Promise<unknown> {
    if (["prompt", "steer", "followUp"].includes(command.type)) {
      this.requireControl(id);
      const message = text((command as { message: string }).message, 10000);
      await this.pauseTask(id, "更新目标", message);
      await this.message(id, message, "user");
      await this.resumeTask(id);
    } else if (["abort", "complete", "archive"].includes(command.type)) {
      await this.pauseTask(id, "科学家主动停止");
      if (command.type !== "abort") this.context.store.update(id, s => finishResearch(s, command.type === "archive"));
    } else if (command.type === "retry" || command.type === "reopen") await this.resumeTask(id, command.type === "retry");
    else if (command.type === "setModel") {
      await this.pauseTask(id, "模型已切换，请继续任务");
      this.context.store.update(id, (s) => { invalidatePlan(s.autonomy!); s.model = { provider: command.provider, modelId: command.modelId }; });
    } else if (command.type === "getQueue" || command.type === "clearQueue") return { steering: [], followUp: [] };
    else throw new Error("科研模式仅通过四个核心接口运行，此命令不适用");
    await this.context.hub.emit(id, "task_updated", publicResearchTask(task));
    return { ok: true };
  }
  /** 只供已绑定的本机作业适配器回报，重复、过期和跨任务回执不唤醒任务。 */
  async receiveJob(id: string, result: Result): Promise<boolean> {
    const instance = this.instances.get(id);
    if (!instance || !await instance.runtime.receive(result)) return false;
    instance.hooks.publish(researchEvent({ kind: "job_completed", jobId: result.job_id, status: result.status }));
    return true;
  }
  /** 本地受信适配器报告观察文件变化；暂停或不在观察范围时返回 false。 */
  notify(id: string, paths: readonly string[]): boolean {
    return this.instances.get(id)?.bridge.notify(paths) ?? false;
  }
  pause(id: string, reason: string): Promise<void> {
    return this.lifecycle.run(id, () => this.pauseTask(id, reason));
  }
  private async pauseTask(id: string, reason: string, instruction?: string): Promise<void> {
    const item = this.instances.get(id), task = this.context.store.get(id)!;
    if (task.autonomy?.phase === "COMPLETED") return;
    this.context.store.update(id, s => pauseResearch(s, reason, instruction));
    this.context.runtime.invalidateInterventionsForTask(id);
    this.context.store.update(id, (s) => { delete s.autonomy!.approvalId; });
    this.scheduler.stopGraph(id);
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
        this.context.store.update(id, s => markInterrupted(s, false));
        this.publishState(task);
      }
      this.instances.delete(id);
      item?.finishLifecycle();
      this.wakes.clear(id);
    }
    if (cleanupError) throw cleanupError;
  }

  resume(id: string): Promise<void> {
    return this.lifecycle.run(id, () => this.resumeTask(id));
  }
  returnControl(id: string): Promise<void> {
    return this.lifecycle.run(id, () => this.resumeTask(id, false, true));
  }
  private async resumeTask(id: string, retry = false, returning = false): Promise<void> {
    if (this.closed) throw new Error("科研服务已停止");
    this.requireControl(id);
    const current = this.context.store.get(id)!;
    if (returning && (current.autonomy?.phase !== "PAUSED" || current.status !== "waiting_input")) return;
    if (current.autonomy?.phase === "COMPLETED") return this.publishState(current);
    guardJobResume(current.autonomy!);
    const instance = this.instances.get(id);
    if (instance && !instance.controller.signal.aborted) return;
    await this.pauseTask(id, "准备继续");
    if (this.closed) throw new Error("科研服务已停止");
    this.context.store.update(id, s => returning ? returnToObservation(s.autonomy!) : resumeCheckpoint(s.autonomy!, retry));
    this.start(id, "resumed");
  }
  continuation(id: string, version: number, action: string) {
    return this.lifecycle.run(id, () => this.follow.control(id, version, action));
  }
  activate(id: string, version: number) {
    return this.lifecycle.run(id, () => this.follow.activate(id, version));
  }
  private active(id: string) { return this.instances.has(id) || this.recovering.has(id); }
  recover(): void {
    if (this.closed) return;
    this.wakes.initializeWakeQueue();
    for (const task of this.context.store.findAll().filter((s) => s.mode === "research" && s.autonomy?.schemaVersion === 1)) {
      this.follow.observe(task);
      if (this.active(task.id)) continue;
      if (!this.wakes.reconcile(task)) continue;
      const state = task.autonomy!;
      if (unresolvedJob(state)) {
        this.context.runtime.invalidateInterventionsForTask(task.id);
        this.context.store.update(task.id, s => markInterrupted(s, true));
        const recovery = stopResearchJob(state.jobId!).catch((error) => {
          this.context.store.update(task.id, (s) => { s.autonomy!.reason = (error as Error).message; s.currentAction = `已暂停：${s.autonomy!.reason}`; });
          this.publishState(task);
          throw error;
        });
        this.recovering.set(task.id, recovery);
        void recovery.catch(() => {});
        this.publishState(task);
      } else if (hasPendingModel(state)) {
        this.context.runtime.invalidateInterventionsForTask(task.id);
        this.context.store.update(task.id, interruptInference);
        this.publishState(task);
      } else if (state.approvalId || state.authorizedPlan) {
        this.context.runtime.invalidateInterventionsForTask(task.id);
        this.context.store.update(task.id, expireApproval);
        this.publishState(task);
      } else if (!["PAUSED", "FAILED", "COMPLETED"].includes(state.phase)) this.start(task.id, "recovered");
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
    this.scheduler.close();
    this.closed = true;
    await this.lifecycle.drain();
    await this.follow.close();
    this.graphs.clear();
    const failures: unknown[] = [];
    for (const id of [...this.instances.keys()]) {
      try { await this.pause(id, "服务停止，手动继续后恢复"); } catch (error) { failures.push(error); }
    }
    await this.jobs.close();
    const recoveries = await Promise.allSettled(this.recovering.values());
    if (failures.length || recoveries.some(item => item.status === "rejected")) throw new Error("TERMINAL_CLEANUP_FAILED：部分科研终端未确认回收，请核对内置终端");
  }
}
let instance: ResearchService | undefined;
export function getResearchService(): ResearchService { return instance ??= new ResearchService(); }
