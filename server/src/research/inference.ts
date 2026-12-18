// 将科研推理的实际 SDK 请求和回执同步写入原任务检查点。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { DecisionBlocked } from "./decision/engine.js";
import { verifyModelUse } from "./authority.js";
import { beginActivity, finishActivity, type Activity } from "../runtime/activity.js";
import type { TaskModelRef, TaskState } from "../task/types.js";
import type { ResearchCheckpoint } from "./types.js";
import type { Reasoner } from "./reasoner.js";

type ModelPhase = Parameters<Reasoner>[0];
export interface ModelActivity extends Activity {
  phase: ModelPhase;
  cycle: number;
  version: 1;
  model: TaskModelRef;
  tokenCeiling?: number;
  costStatus: "reserved" | "unknown";
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
}

type Update = (change: (state: ResearchCheckpoint) => void) => void;
type Input = { phase: ModelPhase; model: TaskModelRef; context: unknown; policy: string; skills: string[]; tokenCeiling?: number };
export type UsageReporter = (usage: NonNullable<ModelActivity["usage"]>) => void;
export type Trace = (input: Input, request: (report: UsageReporter) => Promise<unknown>) => Promise<unknown>;
interface Entry { cycle: number; digest: string; attemptId: string; value?: unknown }
export type InferenceCache = Partial<Record<ModelPhase, Entry>>;

/** 结构校验失败只限制在当前请求的修正次数内，不能触发任意网络重试。 */
export class InvalidModelOutput extends Error {}
/** 仅允许适配器传递已脱敏的服务状态。 */
export class ModelFailure extends DecisionBlocked {}

function close(row: ModelActivity, status: "succeeded" | "failed" | "unknown",
  usage?: ModelActivity["usage"], result?: unknown): ModelActivity {
  const receipt = result === undefined ? undefined : "sha256:" + createHash("sha256").update(JSON.stringify(result)).digest("hex");
  return { ...row, ...finishActivity(row, status, receipt), costStatus: "unknown", usage };
}

function lookup(task: TaskState, input: Input) {
  const state = task.autonomy!;
  const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const entry = state.inferenceCache?.[input.phase];
  if (!entry || entry.cycle !== state.cycle) return { digest };
  const previous = state.modelActivities?.find(item => item.attemptId === entry.attemptId);
  if (!previous || previous.version !== 1 || entry.digest !== digest) {
    throw new DecisionBlocked("推理版本、模型或输入已变更，请重新核对后规划");
  }
  if (previous.status === "succeeded") return { digest, previous, value: entry.value };
  if (previous.attempt >= 2) throw new ModelFailure("同一推理已达到两次尝试上限，请核对数据或调整方案");
  return { digest, previous };
}

function inferenceKey(state: ResearchCheckpoint, phase: ModelPhase) {
  const job = phase === "reflect" ? state.result?.job_id : undefined;
  return `research:${state.cycle}:${phase}` + (job ? `:${job}` : "");
}

/** 仅对同轮同版本和同输入的结构化结果复用；重试保留原活动身份。 */
export function traceInference(task: TaskState, update: Update, manualKey?: string): Trace {
  let manualAttempt: ModelActivity | undefined;
  return async (input, request) => {
    verifyModelUse(task.autonomy!);
    const { phase, model } = input;
    const cycle = task.autonomy!.cycle;
    const { digest, previous, value } = manualKey
      ? { digest: "", previous: manualAttempt, value: undefined }
      : lookup(task, input);
    if (previous?.status === "succeeded") return value;
    const key = manualKey ?? inferenceKey(task.autonomy!, phase);
    const row: ModelActivity = {
      ...beginActivity("model", key, previous), phase, cycle, version: 1, model, costStatus: "reserved",
      tokenCeiling: input.tokenCeiling,
    };
    const entry = { cycle, digest, attemptId: row.attemptId };
    update(s => {
      s.modelActivities = [...(s.modelActivities ?? []), row];
      if (!manualKey) s.inferenceCache = { ...s.inferenceCache, [phase]: entry };
    });
    let usage: ModelActivity["usage"];
    const finish = (status: "succeeded" | "failed" | "unknown", result?: unknown) => update(s => {
      const closed = close(row, status, usage, result);
      if (manualKey) manualAttempt = closed;
      s.modelActivities = s.modelActivities!.map(item => item.attemptId === row.attemptId ? closed : item);
      if (manualKey || s.inferenceCache?.[phase]?.attemptId !== entry.attemptId) return;
      s.inferenceCache = { ...s.inferenceCache, [phase]: { ...entry, value: result } };
      if (status === "unknown" && s.phase !== "PAUSED") s.interruptedPhase = s.phase;
    });
    let result: unknown;
    try { result = await request(tokens => { usage = tokens; }); }
    catch (error) {
      finish(error instanceof InvalidModelOutput ? "failed" : "unknown");
      if (error instanceof InvalidModelOutput || error instanceof ModelFailure) throw error;
      throw new ModelFailure("推理未确认，费用未知，请核对后重试");
    }
    finish("succeeded", result);
    return result;
  };
}

export function hasPendingModel(state: ResearchCheckpoint) {
  return state.modelActivities?.some(item => item.status === "running");
}

/** 失去外部模型的在途回执时，保留活动身份和轮次，等待工程师处理。 */
export function interruptInference(task: TaskState) {
  const state = task.autonomy!;
  state.modelActivities = state.modelActivities?.map(row => row.status === "running" ? close(row, "unknown") : row);
  state.interruptedPhase = state.phase;
  state.phase = "PAUSED";
  state.reason = "推理中断，费用未知。请核对后决定是否重试。";
  task.status = "waiting_input";
  task.currentAction = `已暂停：${state.reason}`;
  delete state.approvalId;
  delete state.authorizedPlan;
}
