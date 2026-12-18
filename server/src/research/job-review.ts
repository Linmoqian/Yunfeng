// 未核实的外部影响须由本机工程师按原作业身份处理，普通命令不能绕过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { CommandRejectedError } from "../task/task-runtime.js";
import type { TaskCommand, TaskState } from "../task/types.js";
import type { ResearchCheckpoint } from "./types.js";
import type { JobReview } from "./job-activities.js";
import { feedback } from "./decision/engine.js";

function unknownJob(state: ResearchCheckpoint) {
  const rows = state.jobActivities ?? [];
  const id = state.jobId ?? state.lastResult?.job_id;
  const job = rows.find(item => item.kind === "job" && item.jobId === id);
  if (!job || !rows.some(a => a.jobId === job.jobId && a.status === "unknown")) return;
  return job;
}

export function requiresJobApproval(state: ResearchCheckpoint): boolean {
  return unknownJob(state)?.reviews?.at(-1)?.decision === "replan";
}

export function guardJobResume(state: ResearchCheckpoint) {
  const job = unknownJob(state);
  if (job && job.reviews?.at(-1)?.decision !== "replan")
    throw new CommandRejectedError("job_review_required", "请核对原作业和外部影响后再决定是否重新规划");
}

function conflict(): never {
  throw new CommandRejectedError("job_review_conflict", "作业核对信息无效或已失效，请刷新任务后核对");
}

function validate(task: TaskState, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) conflict();
  const state = task.autonomy!;
  if (task.status !== "waiting_input" || state.phase !== "PAUSED") conflict();
  const job = unknownJob(state);
  const request = input as Record<string, unknown>;
  if (!job || job.jobId !== request.jobId || job.attemptId !== request.attemptId) conflict();
  return request;
}

function reviewEntry(request: Record<string, unknown>): JobReview {
  const { decision, evidence } = request;
  const at = new Date().toISOString();
  if (decision === "abandon" && Object.keys(request).length === 3) return { decision, at };
  if (Object.keys(request).length !== 4) conflict();
  if (decision === "replan" && request.acceptRisk === true) return { decision, acceptRisk: true, at };
  if (decision !== "record" || typeof evidence !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(evidence)) conflict();
  return { decision, evidence, at };
}

/** 已取消或中断的作业只留原结果及成本，不把原始输出再交给模型反思。 */
function closeOriginal(state: ResearchCheckpoint) {
  if (state.result) {
    feedback(state, state.result);
    state.lastResult = state.result;
    delete state.result;
    delete state.jobId;
  }
  delete state.interruptedPhase;
  delete state.authorizedPlan;
}

function saveReview(task: TaskState, entry: JobReview) {
  const job = unknownJob(task.autonomy!);
  if (!job) conflict();
  const reviews = job.reviews ??= [];
  if (reviews.some(r => r.decision === entry.decision && r.evidence === entry.evidence)) return;
  if (reviews.length >= 16) conflict();
  reviews.push(entry);
  if (entry.decision === "replan") closeOriginal(task.autonomy!);
  if (entry.decision === "abandon") {
    task.autonomy!.reason = "已放弃原作业，外部影响仍待核对";
    task.currentAction = task.autonomy!.reason;
  }
}

export function reviewJob(task: TaskState, command: TaskCommand, update: (change: (task: TaskState) => void) => void) {
  if (command.type === "retry" && command.jobReview !== undefined) {
    const entry = reviewEntry(validate(task, command.jobReview));
    update(current => saveReview(current, entry));
    return entry.decision !== "replan";
  }
  if (["retry", "reopen", "prompt", "steer", "followUp"].includes(command.type)) guardJobResume(task.autonomy!);
  return false;
}
