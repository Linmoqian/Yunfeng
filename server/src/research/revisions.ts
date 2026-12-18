// 为工程师补充指令保留目标修订与当时的计划，不复用旧授权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TaskState } from "../task/types.js";
import type { Plan, ResearchCheckpoint } from "./types.js";
import { invalidatePlan } from "./recovery.js";

export interface GoalRevision {
  version: number;
  at: string;
  message: string;
  previousPlan?: number;
  plan?: Plan;
}

/** 修订只改变后续决策。初始目标、验证条件、既有结果和已用额度留在原树。 */
function revise(state: ResearchCheckpoint, message: string) {
  const revisions = state.revisions ??= [];
  revisions.push({
    version: revisions.length + 2, at: new Date().toISOString(), message,
    previousPlan: state.planVersion, plan: state.planVersion ? state.plan : undefined,
  });
  invalidatePlan(state);
  delete state.authorizedPlan;
  if (!state.result && !state.jobId) delete state.plan;
}
/** 暂停与新修订落在同一检查点。等待在途任务停止时即可看见新版本。 */
export function pauseResearch(task: TaskState, reason: string, instruction?: string) {
  const state = task.autonomy!;
  state.phase = "PAUSED";
  state.reason = reason;
  delete state.authorizedPlan;
  task.status = "waiting_input";
  task.currentAction = "已暂停：" + reason;
  if (instruction) revise(state, instruction);
}
