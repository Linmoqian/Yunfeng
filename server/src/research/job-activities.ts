// 在科研任务的同一检查点保存作业身份和核对凭据，避免重复结算。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { beginActivity, finishActivity, type Activity } from "../runtime/activity.js";
import { plannedWrites } from "../runtime/budget-meter.js";
import type { Plan, ResearchCheckpoint } from "./types.js";

export interface JobReview {
  decision: "record" | "abandon" | "replan";
  evidence?: string;
  acceptRisk?: true;
  at: string;
}

export interface JobActivity extends Activity {
  plannedWrites?: number[];
  jobId: string;
  stepIndex?: number;
  planVersion?: number;
  planDigest?: string;
  retryOf?: string;
  reviews?: JobReview[];
}

type History = Pick<ResearchCheckpoint, "jobId" | "jobActivities" | "plan" | "planVersion" | "inferenceCache">;

export function digest(text: string): string {
  return "sha256:" + createHash("sha256").update(text).digest("hex");
}

export function planDigest(plan: Plan): string {
  return digest(JSON.stringify([plan.node_id, plan.steps, plan.success_condition]));
}

export type SaveActivity = (change: (state: History) => void) => void;

/** 与同一次预算预留共同提交，由调用方在外部动作开始前完成。 */
export function reserveJob(state: History, jobId: string): void {
  if (state.jobActivities?.some(item => item.jobId === jobId)) throw Error("作业已登记，须核对原回执");
  const row: JobActivity = { ...beginActivity("job", jobId), jobId, planVersion: state.planVersion };
  row.plannedWrites = plannedWrites(state.plan?.steps);
  if (state.plan) row.planDigest = planDigest(state.plan);
  if (state.plan?.fileRetry) {
    row.retryOf = state.plan.fileRetry.jobId;
    // 只对新作业的真实结果重新反思，旧作业及推理历史继续留存。
    delete state.inferenceCache?.reflect;
  }
  (state.jobActivities ??= []).push(row);
}

type JobResult = {
  job_id: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
};

/** 随已接受的作业结果一起提交。不改写旧版缺少身份记录的任务。 */
export function settleJob(state: ResearchCheckpoint, result: JobResult): void {
  const job = state.jobActivities?.find(item => item.jobId === result.job_id && item.kind === "job");
  if (!job || job.status !== "running" || result.status === "running") return;
  const status = result.status === "interrupted" ? "unknown" : result.status;
  const receipt = digest(JSON.stringify(result));
  Object.assign(job, finishActivity(job, status, receipt));
  if (state.phase === "PAUSED") return;
  if (state.jobActivities?.some(row => row.jobId === result.job_id && row.status === "unknown")) {
    state.phase = "PAUSED";
    state.reason = "作业已结束，外部影响未知。请核对后决定是否重新规划";
  }
}

/** 重启或停止后仅标记同一作业内缺回执的动作，已核对的产物与其他作业保持原样。 */
export function interruptJob(state: History): void {
  for (const row of state.jobActivities ?? []) {
    if (row.jobId === state.jobId && row.status === "running") Object.assign(row, finishActivity(row, "unknown"));
  }
}

function priorFailure(state: History, index: number) {
  const retry = state.plan?.fileRetry;
  if (!retry || index !== 0) return;
  const last = state.jobActivities?.find(a => a.jobId === retry.jobId && a.stepIndex === retry.confirmed.length);
  if (last?.kind !== "file" || last.status !== "failed") throw Error("未确认原文件提交失败");
  return last;
}

function reserveStep(state: History, jobId: string, stepIndex: number, kind: JobActivity["kind"]) {
  const rows = state.jobActivities;
  const job = rows?.find(row => row.jobId === jobId && row.kind === "job");
  if (!rows || state.jobId !== jobId || job?.status !== "running") throw Error("原作业已失效");
  if (rows.some(row => row.jobId === jobId && row.stepIndex === stepIndex)) throw Error("该步骤已提交，须先核对原结果");
  const previous = priorFailure(state, stepIndex);
  const row = beginActivity(kind, previous?.key ?? `${jobId}:${stepIndex}`, previous);
  rows.push({ ...row, jobId, stepIndex });
  return row.attemptId;
}

/** 操作前登记，完成回执只更新同一次尝试。存档错误必须中断后续执行。 */
export function beginStep(save: SaveActivity, jobId: string, stepIndex: number, kind: JobActivity["kind"]) {
  let attemptId: string | undefined;
  save(state => { attemptId = reserveStep(state, jobId, stepIndex, kind); });
  if (!attemptId) throw Error("作业步骤未能登记");
  return (status: Exclude<Activity["status"], "running">, receipt?: string) => save(state => {
    const row = state.jobActivities?.find(item => item.attemptId === attemptId);
    if (row?.status === "running") Object.assign(row, finishActivity(row, status, receipt));
  });
}
