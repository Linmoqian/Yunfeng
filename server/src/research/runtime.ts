/* 事件驱动外层 Runtime：等待期间不占用模型循环，恢复不重放副作用。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { articleStep, reviewLength } from "./review-writing.js";
import { proofCurrent } from "./acceptance.js";
import { ModelFailure } from "./inference.js";
import { requiresJobApproval } from "./job-review.js";
import { verifyFileRetry } from "./file-retry.js";
import { verifyObjects } from "./risk.js";
import { consumeTrust } from "./authority-grants.js";
import { executionPermission } from "./permission.js";
import { needsDecision, sameObservation } from "./recovery.js";
import { reserveJob, settleJob } from "./job-activities.js";
import { randomUUID } from "node:crypto";
import type { TaskState } from "../task/types.js";
import type { AgentCore, Learning, Plan, ResearchCheckpoint, ResearchPhase, Result, State, Step } from "./types.js";
import { saveSuggestion } from "./continuation.js";
import { DecisionBlocked, feedback, reserveExecution } from "./decision/engine.js";
import { QueueFull } from "../runtime/scheduler.js";
import { BudgetBlocked } from "../runtime/budget.js";
import type { HookSignal } from "./hooks/types.js";
import { notifiedFilesChanged } from "./context.js";
import { settleResearchReports } from "./components.js";
function scoutLearning(plan: Plan | undefined, result: Result): Learning | undefined {
  if (result.status !== "succeeded" || plan?.decision !== "act" || plan.mission_complete || !plan.steps.length) return;
  const readOnly = plan.steps.every(step => step.action === "read_file" || step.action === "focus_component"
    || (step.action === "read_horizon" && step.query === undefined));
  if (readOnly) return { summary: "已完成只读项目探测，结果供下一轮规划使用", knowledge_update: [], next_question: "依据读取结果规划下一步" };
}

function stepSummary(step: Step): string {
  if (step.action === "hardware") return `硬件清单 ${step.id}，摘要 ${step.digest}`;
  if (step.action === "write_file") return `写入 ${step.path}`;
  if (step.action === "patch_file") return `精确修改 ${step.path}`;
  if (step.action === "read_file") return `读取 ${step.path}`;
  if (step.action === "read_horizon") return step.query === undefined ? `读取视界 ${step.domain}`
    : `向 Europe PMC / Crossref 发送查询 ${JSON.stringify(step.query)}，保存来源至 ${step.path}`;
  if (step.action === "focus_component") return `聚焦节点 ${step.target}`;
  if (step.action === "update_component") return `更新科研组件，报告 ${step.patch.source}`;
  return `运行 ${step.program}，参数 ${JSON.stringify(step.args)}`;
}

function rememberResult(state: ResearchCheckpoint, learning: Learning) {
  const result = state.result!;
  feedback(state, result);
  const node = state.decision?.nodes.find(n => n.jobId === result.job_id);
  if (node) node.reflection = learning.summary;
  state.learning = learning;
  state.lastResult = result;
  delete state.result;
  delete state.jobId;
  delete state.authorizedPlan;
  const files = state.jobActivities?.filter(a => a.jobId === result.job_id && a.kind === "file");
  if (files?.some(a => a.status === "failed") && files.some(a => a.status === "succeeded")) {
    state.phase = "PAUSED";
    state.reason = "部分文件已提交，请核对已有产物后补交未完成项";
  }
}

interface Ports {
  verifySkills?(): Promise<readonly string[]>;
  read(): TaskState;
  save(change: (state: ResearchCheckpoint) => void): Promise<void>;
  message(text: string): Promise<void>;
  authorize(plan: Plan): Promise<boolean>;
  requestApproval(plan: Plan): Promise<void>;
  schedule?(signals: HookSignal[], work: () => Promise<void>): Promise<void>;
  settled(): void;
}
export class ResearchRuntime {
  private pumping: Promise<void> | null = null;
  private active = false;
  private stopped = false;
  private finishJob?: (saved: boolean) => void;
  constructor(private readonly core: AgentCore, private readonly ports: Ports) {}
  private phase(phase: ResearchPhase, reason: string, interrupted = false) {
    if (this.stopped) return Promise.resolve();
    return this.ports.save(s => {
      if (interrupted) s.interruptedPhase = s.phase;
      if (phase === "PAUSED" || phase === "FAILED") delete s.authorizedPlan;
      s.phase = phase;
      if (phase === "COMPLETED") s.termination = { kind: "verified", at: new Date().toISOString() };
      s.reason = reason;
    });
  }
  get busy(): boolean { return this.active; }
  /** Hook 层一次交付一个合并批次；繁忙时由有界事件队列保留通知。 */
  trigger(signals: HookSignal[]): boolean {
    if (this.stopped || this.active || !signals.length) return false;
    this.active = true;
    const work = () => this.turn(signals);
    this.pumping = (this.ports.schedule?.(signals, work) ?? work()).catch(async (error) => {
      if (!this.stopped) {
        const reason = error instanceof Error ? error.message : String(error);
        await this.ports.message(`需要处理：${reason}`);
        const hold = error instanceof DecisionBlocked || error instanceof BudgetBlocked || error instanceof QueueFull;
        await this.phase(hold ? "PAUSED" : "FAILED", reason, error instanceof ModelFailure || error instanceof QueueFull);
      }
    }).finally(() => { this.pumping = null; this.active = false; if (!this.stopped) this.ports.settled(); });
    return true;
  }
  private async reflectResult(state: ResearchCheckpoint, result: Result) {
    const scout = scoutLearning(state.plan, result);
    if (scout) {
      await this.ports.save(s => rememberResult(s, scout));
      return this.stopped || this.ports.read().autonomy!.phase === "PAUSED";
    }
    await this.phase("REFLECTING", "核对结果并记录经验");
    const learning = await this.core.reflect(result);
    if (this.stopped) return true;
    const complete = state.plan?.decision === "complete" && (state.plan.mission_complete || !state.decision) && result.evaluation?.passed;
    const changed = complete && !await proofCurrent(this.ports.read().cwd, state.decision);
    if (this.stopped) return true;
    await this.ports.save(s => {
      if (complete && !changed) saveSuggestion(s, result, learning);
      rememberResult(s, learning);
      if (changed && s.decision?.assessment) s.decision.assessment.status = "expired";
    });
    if (changed) {
      await this.phase("PAUSED", "验收报告或输入已经变化，请复核原证据");
      return true;
    }
    if (complete) {
      const article = articleStep(this.ports.read().id, state.plan);
      await this.ports.message(article?.content ?? "研究完成：目标验收条件已通过。");
      await this.phase("COMPLETED", "目标验收条件已通过");
      return true;
    }
    await this.reportResult(state, result, learning);
    return this.ports.read().autonomy!.phase === "PAUSED";
  }
  private async reportResult(state: ResearchCheckpoint, result: Result, learning: Learning) {
    const executed = state.plan?.steps.length;
    const search = state.plan?.steps.some(s => s.action === "read_horizon" && s.query !== undefined);
    const published = state.component?.state.jobId === result.job_id && state.component.state.conclusion;
    if (result.status !== "succeeded" || (executed && (search || !published))) {
      await this.ports.message(`${result.status === "succeeded" ? "实验结论" : "需要处理"}：${learning.summary}`);
    }
  }
  private async turn(signals: HookSignal[]): Promise<void> {
    const state = this.ports.read().autonomy!;
    if (["PAUSED", "COMPLETED", "FAILED"].includes(state.phase)) return;
    await this.ports.verifySkills?.();
    if (!state.result && !await notifiedFilesChanged(this.ports.read(), signals)) return;
    if (this.stopped) return;
    await this.ports.save((s) => { s.trigger = { signals, receivedAt: new Date().toISOString() }; });
    if (state.result && state.result.status !== "running") {
      if (await this.reflectResult(state, state.result)) return;
      return this.continuePlan(signals, true);
    }
    if (!state.jobId && !state.approvalId) await this.continuePlan(signals, false);
  }
  private async continuePlan(signals: HookSignal[], completedResult: boolean) {
    const state = this.ports.read().autonomy!;
    if (state.authorizedPlan && state.plan) { await this.execute(state.plan); return; }
    if (state.phase === "PLANNING" && state.plan?.fileRetry) return this.dispatch(state.plan);
    if (state.phase === "PLANNING" && state.observation) {
      const current = await this.core.observe();
      if (this.stopped) return;
      if (!sameObservation(state.observation, current)) throw new DecisionBlocked("项目事实已变化，请核对后重新规划");
      return this.plan(state.observation);
    }
    return this.observe(state, signals, completedResult);
  }
  private async observe(state: ResearchCheckpoint, signals: HookSignal[], completedResult: boolean) {
    await this.phase("OBSERVING", "读取项目真实状态");
    const observation = await this.core.observe();
    if (this.stopped) return;
    if (state.authority?.level === "L0") {
      await this.ports.save(s => { s.observation = observation; });
      return this.phase("WAITING", "L0 仅观察，等待项目变化");
    }
    if (!completedResult && !needsDecision(state, observation, signals)) { await this.phase("WAITING", "通知对应的事实已观察过，继续等待事件"); return; }
    if (state.cycle >= state.maxCycles) { await this.phase("PAUSED", "本次自主工作轮次预算已用完"); return; }
    await this.ports.save((s) => {
      s.observation = observation;
      s.cycle += 1;
      s.phase = "PLANNING";
      s.reason = reviewLength(s) ? "正在撰写综述，核对字数与引用" : "更新目标树，选择下一任务并规划";
      delete s.inferenceCache;
    });
    await this.plan(observation);
  }
  private async plan(observation: State) {
    const current = this.ports.read().autonomy!;
    if (current.plan && current.planVersion === current.cycle) return this.dispatch(current.plan);
    const plan = await this.core.plan(observation);
    if (this.stopped) return;
    await this.ports.save((s) => { s.plan = plan; s.planVersion = s.cycle; if (this.core.decision) s.decision = structuredClone(this.core.decision); });
    const tree = this.ports.read().autonomy!.decision;
    const node = tree?.nodes.find((n) => n.id === plan.node_id);
    if (node) await this.ports.message(`决策：${node.objective}\n\n评分 ${node.priority}；估计收益 ${node.expected_gain}；成功概率估计 ${node.confidence}；相对成本 ${node.cost}；预算 ${tree!.budget.spent}/${tree!.budget.limit}`);
    const steps = plan.steps.map(stepSummary).join("\n");
    await this.ports.message(`计划：${plan.reason}${steps ? `\n\n步骤：\n${steps}` : ""}${plan.success_condition ? `\n\n验收条件：${JSON.stringify(plan.success_condition)}` : ""}`);
    await this.dispatch(plan);
  }
  private async dispatch(plan: Plan) {
    if (this.stopped) return;
    if (plan.decision === "wait") { await this.phase("WAITING", plan.reason); return; }
    if (plan.decision === "pause") {
      await this.ports.message(`需要处理：${plan.reason}`);
      await this.phase("PAUSED", plan.reason); return;
    }
    const authorized = !plan.fileRetry && !requiresJobApproval(this.ports.read().autonomy!) && await this.ports.authorize(plan);
    if (this.stopped) return;
    if (!authorized) {
      await this.phase("WAITING", "等待实验计划授权");
      await this.ports.requestApproval(plan);
      await this.ports.message("需要处理：实验计划已准备好，请确认执行授权后继续。");
      return;
    }
    await this.execute(plan);
  }
  private async verifyApproval(plan: Plan) {
    const task = this.ports.read();
    // 补交时已有部分产物，使用对应文件的回执与空位逐件核对。
    if (plan.fileRetry) { await verifyFileRetry(task, plan); return; }
    const { authorizedPlan, observation } = task.autonomy!;
    if (!authorizedPlan && !task.autonomy!.authority?.trust) return;
    if (!observation || !sameObservation(observation, await this.core.observe())) {
      throw new DecisionBlocked("项目事实已变化，请核对后重新规划并授权");
    }
    if (authorizedPlan) { await verifyObjects(task, plan); return; }
    const permit = await executionPermission(task, plan);
    if (!permit) throw new DecisionBlocked("授权对象或有效期已变化，请重新批准");
    return permit === true ? undefined : permit;
  }
  private async execute(plan: Plan): Promise<void> {
    const trust = await this.verifyApproval(plan);
    await this.ports.verifySkills?.();
    if (this.stopped) return;
    const jobId = randomUUID();
    // 在触发副作用之前持久化身份，崩溃后只标记中断，不自动重跑。
    const task = this.ports.read();
    await this.ports.save(s => {
      reserveExecution(s, plan, jobId);
      consumeTrust(task, s, jobId, trust);
      reserveJob(s, jobId);
      s.jobId = jobId; s.phase = "EXECUTING"; s.reason = "提交实验作业";
    });
    if (this.stopped) return;
    // 执行器同步返回 running，只有真实终态回执到达才可释放执行槽。
    const receipt = new Promise<boolean>(resolve => { this.finishJob = resolve; });
    try {
      const result = await this.core.execute(plan);
      if (!this.stopped) await this.phase("WAITING", "实验运行中，等待完成事件");
      if (result.status === "running" && !await receipt) throw new DecisionBlocked("实验回执保存失败，需核对后继续");
    } finally { this.finishJob = undefined; }
  }
  async receive(result: Result): Promise<boolean> {
    const state = this.ports.read().autonomy;
    if (result.status === "running" || state?.jobId !== result.job_id || state.result) return false;
    let saved = false;
    try {
      saved = await this.acceptResult(result);
      return saved;
    } finally { this.finishJob?.(saved); }
  }
  private async acceptResult(result: Result): Promise<boolean> {
    let accepted = false;
    await this.ports.save((s) => {
      if (s.jobId !== result.job_id || s.result) return;
      s.result = result;
      settleJob(s, result);
      accepted = true;
      settleResearchReports(s, result);
    });
    if (!accepted) return false;
    await this.ports.message(`实验结果：${result.status}\n\n${result.output ?? ""}\n\n验收：${result.evaluation?.reason ?? "未完成"}`);
    return true;
  }
  async stop(): Promise<void> { this.stopped = true; await this.pumping; }
  async idle(): Promise<void> { await this.pumping; }
}
