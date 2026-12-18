// 先持久化科研进展，再发布面向工作台的脱敏快照和文件变化。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TaskState } from "../task/types.js";
import type { getTaskContext } from "../task/task-context.js";
import type { getMemoryContext } from "../plugins/memory/index.js";
import type { ResearchCheckpoint, ResearchPhase } from "./types.js";

const phaseLabels = { OBSERVING: "观察项目", PLANNING: "制定计划", EXECUTING: "提交实验", WAITING: "等待事件", REFLECTING: "核对与反思", PAUSED: "已暂停", COMPLETED: "目标已验收", FAILED: "需要处理" };
export function publicResearchTask(task: TaskState) {
  return {
    ...task,
    ...(task.assignment?.target ? { assignment: { ...task.assignment, target: undefined } } : {}),
    ...(task.autonomy ? { autonomy: { ...task.autonomy, observation: undefined, inferenceCache: undefined } } : {}),
  };
}

function status(phase: ResearchPhase, approval?: string) {
  if (phase === "COMPLETED") return "completed";
  if (phase === "FAILED") return "failed";
  if (phase === "WAITING" || phase === "PAUSED") return approval ? "waiting_approval" : "waiting_input";
  return "running";
}

function updateView(task: TaskState) {
  const state = task.autonomy!;
  const phase = state.phase;
  task.status = status(phase, state.approvalId);
  task.phase = phase === "COMPLETED" ? "done" : phase === "REFLECTING" ? "verifying" : phase === "PLANNING" ? "planning" : "implementing";
  task.currentAction = phaseLabels[phase] + "：" + state.reason;
}

export async function saveProgress(
  context: ReturnType<typeof getTaskContext>, memory: ReturnType<typeof getMemoryContext>["service"],
  id: string, change: (state: ResearchCheckpoint) => void,
) {
  const task = context.store.get(id)!;
  const { jobId, result } = task.autonomy!;
  context.store.update(id, current => {
    const state = current.autonomy!;
    const previous = state.observation;
    change(state);
    if (state.observation && previous !== state.observation) current.memoryUse = memory.references(state.observation.memory);
    updateView(current);
  });
  const state = task.autonomy!;
  if (state.phase === "EXECUTING" && state.jobId !== jobId) await context.runtime.beginChanges(id);
  if ((jobId && !state.jobId) || (state.result && state.result !== result && state.result.status !== "running")) {
    await context.runtime.finishChanges(id);
  }
  await context.hub.emit(id, "task_updated", publicResearchTask(task));
}
