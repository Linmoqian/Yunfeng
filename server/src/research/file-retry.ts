// 仅在工程师显式重试时生成文件补交清单，原计划和已确认产物不可替换。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { lstat } from "node:fs/promises";
import type { TaskState } from "../task/types.js";
import { DecisionBlocked } from "./decision/engine.js";
import { digest, planDigest, type JobActivity } from "./job-activities.js";
import { projectPath, readProjectText } from "./project.js";
import type { Plan, ResearchCheckpoint, Step } from "./types.js";

export interface FileRetry {
  jobId: string;
  confirmed: { path: string; receipt: string }[];
}

type Write = Extract<Step, { action: "write_file" }>;
const writes = (step: Step): step is Write => step.action === "write_file";

function assertOrigin(state: ResearchCheckpoint, jobId: string, plan: Plan) {
  const job = state.jobActivities?.find(a => a.jobId === jobId && a.kind === "job");
  if (job?.status !== "failed" || job.planVersion !== state.cycle || state.planVersion !== state.cycle
    || job.planDigest !== planDigest(plan)) throw new DecisionBlocked("原作业或计划已变化，禁止补交");
}

function confirmedFile(file: Write, row: JobActivity | undefined) {
  if (row?.status !== "succeeded" || row.receipt !== digest(file.content)) throw new DecisionBlocked("缺少原文件凭据");
  return { path: file.path, receipt: row.receipt };
}

/** 同轮次只从明确失败的一件开始，不能借 retry 重发整个批次或夹带其他操作。 */
export function prepareFileRetry(state: ResearchCheckpoint): boolean {
  const { lastResult, plan } = state;
  if (state.result || lastResult?.status !== "failed" || !plan || plan.fileRetry || !plan.steps.every(writes)) return false;
  const jobId = lastResult.job_id;
  const files = state.jobActivities?.filter(a => a.jobId === jobId && a.kind === "file") ?? [];
  const failed = files.at(-1);
  if (!failed?.stepIndex || failed.status !== "failed" || failed.stepIndex !== files.length - 1) return false;
  assertOrigin(state, jobId, plan);
  const first = failed.stepIndex;
  const confirmed = plan.steps.slice(0, first).map((step, i) => confirmedFile(step, files[i]));
  state.plan = { ...plan, steps: plan.steps.slice(first), fileRetry: { jobId, confirmed },
    reason: `保留前 ${first} 件已核实的文件，仅补交以下未提交项，请重新确认` };
  state.phase = "PLANNING";
  return true;
}

async function requireVacant(cwd: string, step: Step) {
  if (!writes(step) || process.env.YUNFENG_RESEARCH_NATIVE !== undefined)
    throw new DecisionBlocked("当前执行器不能保证只创建缺失文件");
  const target = await projectPath(cwd, step.path);
  try { await lstat(target); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
  }
  throw new DecisionBlocked("补交目标已存在或无法核实，请核对原文件");
}

/** 审批等待期间项目可能变化，必须在预留新成本和提交前复查本轮授权及完整计划。 */
export async function verifyFileRetry(task: TaskState, plan: Plan) {
  const retry = plan.fileRetry;
  const state = task.autonomy!;
  if (!retry || state.authorizedPlan !== JSON.stringify(plan) || state.lastResult?.job_id !== retry.jobId)
    throw new DecisionBlocked("文件补交授权或原作业已失效");
  const originals: Write[] = [];
  for (const { path, receipt } of retry.confirmed) {
    const content = await readProjectText(task.cwd, path);
    if (digest(content) !== receipt) throw new DecisionBlocked("已提交文件发生变化，请先核对");
    originals.push({ action: "write_file", path, content });
  }
  assertOrigin(state, retry.jobId, { ...plan, steps: [...originals, ...plan.steps] });
  for (const step of plan.steps) await requireVacant(task.cwd, step);
}
