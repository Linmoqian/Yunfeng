// 将工作流的模型阶段接入现有任务会话、事件流和取消机制。
// Created on 2026-12-02
// @author: https://github.com/Linmoqian

import {
  createTask,
  loadTaskCapabilities,
  loadTaskConversation,
  renameTask,
  sendTaskCommand,
  subscribeTaskEvents,
  type SessionMessageSnapshot,
  type TaskModelRef,
  type TaskStreamEvent,
} from "../../../services/taskService.ts";

interface WorkflowAgentInput {
  cwd: string;
  title: string;
  prompt: string;
  model?: TaskModelRef;
  signal: AbortSignal;
  onTask: (taskId: string) => void;
}

interface WorkflowAgentResult {
  text: string;
  tokens?: number;
  model?: string;
}

type TurnOutcome = { status: "settled" | "cancelled" } | { status: "failed"; message: string };

export class WorkflowAgentStopError extends Error {
  constructor(taskId: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`无法确认代理任务 ${taskId} 已停止：${detail}`, { cause });
    this.name = "WorkflowAgentStopError";
  }
}

function terminalOutcome(event: TaskStreamEvent): TurnOutcome | undefined {
  if (event.type !== "run_failed" && event.type !== "run_settled") return;
  const data = event.data as { reason?: string; action?: string } | undefined;
  if (event.type === "run_settled" && (data?.reason === "agent_settled" || data?.reason === "agent_end")) {
    return { status: "settled" };
  }
  return { status: "failed", message: data?.action || "代理会话提前结束" };
}

function observeTurn(taskId: string, afterSeq: number, signal: AbortSignal) {
  let settle!: (outcome: TurnOutcome) => void;
  const done = new Promise<TurnOutcome>((resolve) => { settle = resolve; });
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  const close = () => {
    closed = true;
    signal.removeEventListener("abort", cancel);
    unsubscribe?.();
    unsubscribe = undefined;
  };
  const finish = (outcome: TurnOutcome) => {
    if (closed) return;
    settle(outcome);
    close();
  };
  const cancel = () => finish({ status: "cancelled" });

  signal.addEventListener("abort", cancel, { once: true });
  try {
    unsubscribe = subscribeTaskEvents(taskId, (event) => {
      const outcome = terminalOutcome(event);
      if (outcome) finish(outcome);
    }, undefined, afterSeq);
  } catch (error) {
    close();
    throw error;
  }
  if (closed) close();
  return { done, close };
}

async function stopTask(taskId: string): Promise<void> {
  try {
    // 现有 abort 命令等待 Pi 会话回到空闲后才应答。
    await sendTaskCommand(taskId, { type: "abort" });
  } catch (error) {
    throw new WorkflowAgentStopError(taskId, error);
  }
}

async function runTurn(taskId: string, afterSeq: number, { prompt, signal }: WorkflowAgentInput): Promise<void> {
  const observation = observeTurn(taskId, afterSeq, signal);
  try {
    signal.throwIfAborted();
    try {
      // 必须等发起请求结束再中止，否则服务器可能在中止应答后才启动该轮。
      await sendTaskCommand(taskId, { type: "prompt", message: prompt });
    } catch (error) {
      observation.close();
      await stopTask(taskId);
      signal.throwIfAborted();
      throw error;
    }
    const outcome = await observation.done;
    if (signal.aborted) {
      await stopTask(taskId);
      signal.throwIfAborted();
    }
    if (outcome.status === "failed") throw new Error(outcome.message);
  } finally {
    observation.close();
  }
}

function readResult(messages: unknown[]): WorkflowAgentResult {
  const assistants = messages.filter((message): message is SessionMessageSnapshot & {
    content?: unknown;
    stopReason?: string;
    errorMessage?: string;
  } => Boolean(message && typeof message === "object" && "role" in message && message.role === "assistant"));
  const last = assistants.at(-1);
  if (!last || last.stopReason !== "stop") {
    const detail = typeof last?.errorMessage === "string" ? last.errorMessage : undefined;
    throw new Error(detail || "代理未正常生成完整结果");
  }
  const text = Array.isArray(last.content) ? last.content.flatMap((block) => (
    block?.type === "text" && typeof block.text === "string" ? [block.text] : []
  )).join("\n").trim() : "";
  if (!text) throw new Error("代理返回了空结果");
  const usage = assistants.map((message) => message.usage?.totalTokens);
  const tokens = usage.every((count) => typeof count === "number" && Number.isFinite(count) && count >= 0)
    ? usage.reduce<number>((total, count) => total + (count ?? 0), 0)
    : undefined;
  return {
    text,
    ...(tokens === undefined ? {} : { tokens }),
    ...(typeof last.model === "string" && last.model ? { model: last.model } : {}),
  };
}

export async function runWorkflowAgent(input: WorkflowAgentInput): Promise<WorkflowAgentResult> {
  const { cwd, title, model, signal, onTask } = input;
  signal.throwIfAborted();
  const { task } = await createTask(cwd, "");
  onTask(task.id);
  signal.throwIfAborted();
  await renameTask(task.id, title);
  signal.throwIfAborted();
  if (model) await sendTaskCommand(task.id, { type: "setModel", ...model });
  signal.throwIfAborted();
  await sendTaskCommand(task.id, { type: "setTools", toolNames: [] });
  const capabilities = await loadTaskCapabilities(task.id, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
  // 服务端查询失败也会返回空的可用工具列表，不能把这种情况视为已确认。
  if (!capabilities.tools.length || capabilities.activeTools.length || capabilities.tools.some((tool) => tool.active)) {
    throw new Error("无法确认代理工具已关闭");
  }

  await runTurn(task.id, task.lastEventSeq, input);
  const messages = await loadTaskConversation(task.id, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
  signal.throwIfAborted();
  return readResult(messages);
}
