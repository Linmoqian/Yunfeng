/* execute 的工具生命周期投影；反馈不携带文件正文、命令参数或终端输出。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { performance } from "node:perf_hooks";
import type { Step } from "./types.js";
import { beginStep, type SaveActivity } from "./job-activities.js";

export interface ExecutionFeedback {
  type: "tool_started" | "tool_finished";
  data: { callId: string; jobId: string; name: string; startedAt: string;
    finishedAt?: string; elapsedMs?: number; outcome?: "succeeded" | "failed" | "cancelled"; isError?: boolean };
}
export type FeedbackSink = ((event: ExecutionFeedback) => Promise<void>) & { save?: SaveActivity };

/** 展示通知可以合并，活动身份与结果必须由任务存储同步确认。 */
export function jobFeedback(emit: FeedbackSink, save: SaveActivity): FeedbackSink {
  return Object.assign(emit, { save });
}

const names: Record<Step["action"], string> = {
  hardware: "hardware", read_file: "read", write_file: "modify", patch_file: "modify",
  run_command: "terminal", read_horizon: "horizon", update_component: "horizon", focus_component: "horizon",
};

function trackTool(save: SaveActivity | undefined, step: Step, jobId: string, index: number) {
  if (!save || names[step.action] === "modify") return;
  return beginStep(save, jobId, index, step.action === "hardware" ? "hardware" : "tool");
}

/** 提交到 execute 的步骤包含仲裁等待；回执成功只表示工具返回，不代表实验验收。 */
export async function traceExecution<T>(jobId: string, index: number, step: Step, signal: AbortSignal, sink: FeedbackSink | undefined, operation: () => Promise<T>): Promise<T> {
  const name = names[step.action];
  const finish = trackTool(sink?.save, step, jobId, index);
  return traceCall(jobId, String(index), name, signal, sink, operation, finish);
}

/** 独立验收回执仅报告读取完成，是否达标仍以作业 evaluation 为准。 */
export function traceAcceptance<T>(jobId: string, signal: AbortSignal, sink: FeedbackSink | undefined, operation: () => Promise<T>): Promise<T> {
  return traceCall(jobId, "acceptance", "research_acceptance", signal, sink, operation);
}

async function traceCall<T>(jobId: string, key: string, name: string, signal: AbortSignal, sink: FeedbackSink | undefined,
  operation: () => Promise<T>, finish?: ReturnType<typeof beginStep>): Promise<T> {
  const data = { callId: `${jobId}:${key}`, jobId, name, startedAt: new Date().toISOString() };
  const emit = async (event: ExecutionFeedback) => {
    // UI 反馈故障不能把已经完成的副作用变成可重试实验。
    try { await sink?.(event); } catch { console.error("[research] 工具反馈保存失败"); }
  };
  const start = performance.now();
  await emit({ type: "tool_started", data });
  let outcome: "succeeded" | "failed" | "cancelled" = "failed";
  try {
    signal.throwIfAborted();
    const value = await operation();
    finish?.("succeeded", data.callId);
    outcome = "succeeded";
    return value;
  } catch (error) {
    outcome = signal.aborted ? "cancelled" : "failed";
    // 取消、非零退出码和设备异常都不能证明外部动作未经提交。
    const uncertain = signal.aborted || name === "terminal" || name === "hardware";
    finish?.(uncertain ? "unknown" : "failed");
    throw error;
  } finally {
    await emit({ type: "tool_finished", data: { ...data, outcome, isError: outcome !== "succeeded", elapsedMs: performance.now() - start, finishedAt: new Date().toISOString() } });
  }
}
