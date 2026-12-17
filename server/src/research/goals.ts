// 将工程师给定的目标边界与模型待确认的验收草案分开存放。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DecisionState, DecisionProposal, Mission } from "./decision/types.js";
import type { TaskState } from "../task/types.js";
import type { Plan } from "./types.js";
import { record, text } from "./values.js";

const fields = ["constraints", "invariants", "preferences", "prohibited", "deliverables"];

export function setBrief(tree: DecisionState, raw: unknown) {
  if (raw === undefined) return;
  const entries = Object.entries(record(raw));
  if (entries.some(([key]) => !fields.includes(key))) throw Error("未知目标说明字段");
  const brief = entries.map(([key, value]) => [key, text(value, 500).trim()] as const);
  if (brief.reduce((total, [, value]) => total + value.length, 0) > 1200) throw Error("目标补充说明总长不能超过 1200 字");
  tree.mission.brief = Object.fromEntries(brief);
  tree.mission.review = tree.acceptance ? "confirmed" : "pending";
  if (tree.acceptance) tree.mission.confirmedAt = new Date().toISOString();
}

/** 提案只进入待确认草案，不能被独立验收器当作已授权标准。 */
export function reviewDraft(mission: Mission, proposal: DecisionProposal): Plan {
  mission.proposedCondition = proposal.mission_condition;
  return { decision: "pause", reason: "请确认目标验收条件后再执行。" + proposal.reason, steps: [] };
}
/** 人工关闭只记录结束方式，验收结论由独立核对的结果保留。 */
export function finishResearch(task: TaskState, archive: boolean) {
  const state = task.autonomy!;
  task.status = archive ? "archived" : "completed";
  task.phase = "done";
  if (state.termination || state.phase === "COMPLETED") return;
  state.termination = { kind: archive ? "cancelled" : "manual", at: new Date().toISOString() };
  state.reason = archive ? "任务已取消，保留原验收记录" : "工程师人工结束任务，保留原验收记录";
  task.currentAction = state.reason;
}
