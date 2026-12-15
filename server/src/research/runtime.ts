/* 事件驱动外层 Runtime：等待期间不占用模型循环，恢复不重放副作用。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { randomUUID } from "node:crypto";
import type { TaskState } from "../task/types.js";
import type { AgentCore, Plan, ResearchCheckpoint, ResearchPhase, Result } from "./types.js";
import { DecisionBlocked, feedback, reserveExecution } from "./decision/engine.js";
import type { HookSignal } from "./hooks/types.js";
import { contextChanged, notifiedFilesChanged } from "./context.js";
import { settleResearchReports } from "./components.js";
interface Ports {
  read(): TaskState;
  save(change: (state: ResearchCheckpoint) => void): Promise<void>;
  message(text: string): Promise<void>;
  authorize(plan: Plan): Promise<boolean>;
  requestApproval(plan: Plan): Promise<void>;
  settled(): void;
}
export class ResearchRuntime {
  private pumping: Promise<void> | null = null;
  private active = false;
  private stopped = false;
  constructor(private readonly core: AgentCore, private readonly ports: Ports) {}
  private phase(phase: ResearchPhase, reason: string) { return this.stopped ? Promise.resolve() : this.ports.save((s) => { s.phase = phase; s.reason = reason; }); }
  get busy(): boolean { return this.active; }
  /** Hook 层一次交付一个合并批次；繁忙时由有界事件队列保留通知。 */
  trigger(signals: HookSignal[]): boolean {
    if (this.stopped || this.active || !signals.length) return false;
    this.active = true;
    this.pumping = this.turn(signals).catch(async (error) => {
      if (!this.stopped) {
        const reason = error instanceof Error ? error.message : String(error);
        await this.ports.message(`需要处理：${reason}`);
        await this.phase(error instanceof DecisionBlocked ? "PAUSED" : "FAILED", reason);
      }
    }).finally(() => { this.pumping = null; this.active = false; if (!this.stopped) this.ports.settled(); });
    return true;
  }
  private async turn(signals: HookSignal[]): Promise<void> {
    let state = this.ports.read().autonomy!;
    if (["PAUSED", "COMPLETED", "FAILED"].includes(state.phase)) return;
    if (!state.result && !await notifiedFilesChanged(this.ports.read(), signals)) return;
    if (this.stopped) return;
    await this.ports.save((s) => { s.trigger = { signals, receivedAt: new Date().toISOString() }; });
    const completedResult = state.result && state.result.status !== "running";
    if (state.result && state.result.status !== "running") {
      const result = state.result;
      const executed = Boolean(state.plan?.steps.length);
      await this.phase("REFLECTING", "核对结果并记录经验");
      const learning = await this.core.reflect(state.result);
      if (this.stopped) return;
      const complete = state.plan?.decision === "complete" && (state.plan.mission_complete || !state.decision) && state.result.evaluation?.passed;
      await this.ports.save((s) => { feedback(s, s.result!); const node = s.decision?.nodes.find((n) => n.jobId === s.result!.job_id); if (node) node.reflection = learning.summary; s.learning = learning; s.lastResult = s.result; delete s.result; delete s.jobId; delete s.authorizedPlan; });
      // 反思与下一问题保存在检查点和记忆中；对话只播报实际实验结果和最终验收。
      if (complete) await this.ports.message("研究完成：目标验收条件已通过。");
      else if (result.status !== "succeeded" || (executed && (state.plan?.steps.some((s) => s.action === "read_horizon" && s.query !== undefined) || !(state.component?.state.jobId === result.job_id && state.component.state.conclusion)))) {
        await this.ports.message(`${result.status === "succeeded" ? "实验结论" : "需要处理"}：${learning.summary}`);
      }
      if (complete) { await this.phase("COMPLETED", "目标验收条件已通过"); return; }
    } else if (state.jobId || state.approvalId) return;
    state = this.ports.read().autonomy!;
    if (state.authorizedPlan && state.plan) { await this.execute(state.plan); return; }
    await this.phase("OBSERVING", "读取项目真实状态");
    const observation = await this.core.observe();
    if (this.stopped) return;
    if (!completedResult && !contextChanged(state.observation, observation, signals)) { await this.phase("WAITING", "通知对应的事实已观察过，继续等待事件"); return; }
    if (state.cycle >= state.maxCycles) { await this.phase("PAUSED", "本次自主工作轮次预算已用完"); return; }
    await this.ports.save((s) => { s.observation = observation; s.cycle += 1; });
    await this.phase("PLANNING", "更新目标树，选择下一任务并规划");
    const plan = await this.core.plan(observation);
    if (this.stopped) return;
    await this.ports.save((s) => { s.plan = plan; if (this.core.decision) s.decision = structuredClone(this.core.decision); });
    const tree = this.ports.read().autonomy!.decision;
    const node = tree?.nodes.find((n) => n.id === plan.node_id);
    if (node) await this.ports.message(`决策：${node.objective}\n\n评分 ${node.priority}；估计收益 ${node.expected_gain}；成功概率估计 ${node.confidence}；相对成本 ${node.cost}；预算 ${tree!.budget.spent}/${tree!.budget.limit}`);
    const steps = plan.steps.map((step) => step.action === "hardware" ? `硬件清单 ${step.id}，摘要 ${step.digest}` : step.action === "write_file" ? `写入 ${step.path}` : step.action === "patch_file" ? `精确修改 ${step.path}` : step.action === "read_file" ? `读取 ${step.path}` : step.action === "read_horizon" ? step.query === undefined ? `读取视界 ${step.domain}` : `向 Europe PMC / Crossref 发送查询 ${JSON.stringify(step.query)}，保存来源至 ${step.path}` : step.action === "focus_component" ? `聚焦节点 ${step.target}` : step.action === "update_component" ? `更新科研组件，报告 ${step.patch.source}` : `运行 ${step.program}，参数 ${JSON.stringify(step.args)}`).join("\n");
    await this.ports.message(`计划：${plan.reason}${steps ? `\n\n步骤：\n${steps}` : ""}${plan.success_condition ? `\n\n验收条件：${JSON.stringify(plan.success_condition)}` : ""}`);
    if (plan.decision === "wait") { await this.phase("WAITING", plan.reason); return; }
    if (plan.decision === "pause") {
      await this.ports.message(`需要处理：${plan.reason}`);
      await this.phase("PAUSED", plan.reason); return;
    }
    const authorized = await this.ports.authorize(plan);
    if (this.stopped) return;
    if (!authorized) {
      await this.phase("WAITING", "等待实验计划授权");
      await this.ports.requestApproval(plan);
      await this.ports.message("需要处理：实验计划已准备好，请确认执行授权后继续。");
      return;
    }
    await this.execute(plan);
  }
  private async execute(plan: Plan): Promise<void> {
    if (this.stopped) return;
    const jobId = randomUUID();
    // 在触发副作用之前持久化身份，崩溃后只标记中断，不自动重跑。
    await this.ports.save((s) => { reserveExecution(s, plan, jobId); s.jobId = jobId; s.phase = "EXECUTING"; s.reason = "提交实验作业"; });
    if (this.stopped) return;
    await this.core.execute(plan);
    if (!this.stopped) await this.phase("WAITING", "实验运行中，等待完成事件");
  }
  async receive(result: Result): Promise<boolean> {
    const state = this.ports.read().autonomy;
    if (result.status === "running" || state?.jobId !== result.job_id || state.result) return false;
    let accepted = false;
    await this.ports.save((s) => {
      if (s.jobId !== result.job_id || s.result) return;
      s.result = result;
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
