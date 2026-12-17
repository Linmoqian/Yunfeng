// 恢复科研阶段前比对可重复观察的事实，避免使用失效的模型输入。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TaskState } from "../task/types.js";
import type { ResearchCheckpoint, State } from "./types.js";
import { interruptJob } from "./job-activities.js";
import { settleResearchReports } from "./components.js";
import { contextChanged } from "./context.js";
import type { HookSignal } from "./hooks/types.js";
import { prepareFileRetry } from "./file-retry.js";

// 持久输入包含真实文件和项目状态。进程内存、瞬时时间及 UI 进度会因换进程而改变。
function snapshot(state: State, watching?: Set<string>) {
  const facts = state.facts.filter(({ key, value }) => {
    if (key.startsWith("file:")) return typeof value === "string" && (!watching || watching.has(key));
    if (key === "hardware.sequence" || key === "project.cwd") return true;
    return !watching && (key.startsWith("project.") || key === "git.status");
  });
  return JSON.stringify({
    facts: facts.map(({ key, value }) => [key, value]).sort(([a], [b]) => String(a).localeCompare(String(b))),
    constraints: state.constraints,
    memory: state.memory,
  });
}

export function sameObservation(previous: State, current: State) {
  return snapshot(previous) === snapshot(current);
}

/** 重新挂接等待任务时先读现场。仅有恢复通知且事实未变，不能再扣一轮。 */
export function needsDecision(state: ResearchCheckpoint, current: State, signals: HookSignal[]) {
  const recovered = signals.every(({ event }) => event.kind === "lifecycle" && event.action === "recovered");
  if (recovered && state.observation && state.plan?.decision === "wait") {
    const watching = new Set((state.plan.observe_paths ?? []).map(path => "file:" + path));
    const condition = state.decision?.mission.condition ?? state.plan.success_condition;
    if (condition) watching.add("file:" + condition.path);
    if (!watching.size) return !sameObservation(state.observation, current);
    return snapshot(state.observation, watching) !== snapshot(current, watching);
  }
  return contextChanged(state.observation, current, signals);
}

/** 同步保留待核对作业、子活动及对应报告。暂停时保留调用方已给出的原因。 */
export function markInterrupted(task: TaskState, restarting: boolean) {
  const state = task.autonomy!;
  interruptJob(state);
  state.result = {
    job_id: state.jobId!, status: "interrupted", completedAt: new Date().toISOString(),
    output: restarting ? "服务重启，作业结果未知；不会自动重跑" : "作业未返回结果，核对项目后继续",
  };
  settleResearchReports(state, state.result);
  if (!restarting) return;
  delete state.approvalId;
  delete state.authorizedPlan;
  state.phase = "PAUSED";
  state.reason = "作业中断，核对后继续";
  task.status = "waiting_input";
  task.currentAction = "已暂停：作业中断，核对后继续";
}

/** 目标或模型由工程师变更后，不能让旧计划再次请求审批。保留作业凭据用于核对。 */
export function invalidatePlan(state: ResearchCheckpoint) {
  delete state.interruptedPhase;
  delete state.inferenceCache;
  delete state.planVersion;
}

/** 仅保留旧科研入口已约定的续期行为。具名预算、授权和工作台目标都需显式续额。 */
function legacyRenewal(state: ResearchCheckpoint): boolean {
  if (state.origin || state.continuation || state.authority || state.budget) return false;
  return !state.decision?.acceptance && state.decision?.mission.brief === undefined;
}

export function resumeCheckpoint(state: ResearchCheckpoint, retry: boolean) {
  if (state.termination) {
    (state.priorTerminations ??= []).push(state.termination);
    delete state.termination;
  }
  if (retry && state.planVersion === state.cycle && prepareFileRetry(state)) return;
  state.phase = state.interruptedPhase ?? "OBSERVING";
  if (!state.interruptedPhase && legacyRenewal(state)) state.maxCycles = Math.max(state.maxCycles, state.cycle + 20);
  delete state.interruptedPhase;
}

/** 重启不沿用单次授权。完整计划仍属于原轮次，重新校验后再申请。 */
export function expireApproval(task: TaskState) {
  const state = task.autonomy!;
  delete state.approvalId;
  delete state.authorizedPlan;
  if (state.plan && state.planVersion === state.cycle) state.interruptedPhase = "PLANNING";
  state.phase = "PAUSED";
  state.reason = "重启后授权已失效";
  task.status = "waiting_input";
  task.currentAction = "已暂停：重启后授权已失效";
}
