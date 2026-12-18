// 把科研事件映射到统一调度优先级，任务等待时保留可恢复的原阶段。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { type Priority, Scheduler } from "../runtime/scheduler.js";
import type { TaskState } from "../task/types.js";
import type { HookSignal } from "./hooks/types.js";

function priority({ event }: HookSignal): Priority {
  if (event.kind === "approval_granted") return 1;
  if (event.kind === "lifecycle") {
    if (event.action === "resumed") return 1;
    return event.action === "started" ? 2 : 4;
  }
  return event.kind === "job_completed" ? 3 : 5;
}

function taskPriority(task: TaskState, signals: HookSignal[]): Priority {
  const rank = signals.map(priority).sort()[0]!;
  if (rank === 1) return rank;
  const origin = task.autonomy?.origin?.kind;
  if (origin === "maintenance") return 4;
  return origin === "explore" ? 5 : rank;
}

export class ResearchScheduler {
  private readonly slots = new Scheduler();
  private readonly analyses = new Map<string, AbortController>();
  private readonly shutdown = new AbortController();

  graph(id: string) {
    const release = this.slots.claim(id);
    if (!release) throw new Error("GRAPH_BUSY：科研执行槽正在使用，请稍后重试");
    const controller = new AbortController();
    this.analyses.set(id, controller);
    return {
      signal: AbortSignal.any([this.shutdown.signal, controller.signal]),
      close: () => { this.analyses.delete(id); release(); },
    };
  }

  stopGraph(id: string) { this.analyses.get(id)?.abort(); }
  close() { this.shutdown.abort(); }

  schedule(task: TaskState, controller: AbortSignal, action: (value: string) => void) {
    const signal = AbortSignal.any([this.shutdown.signal, controller]);
    return async (signals: HookSignal[], work: () => Promise<void>) => {
      const rank = taskPriority(task, signals);
      const previous = task.currentAction;
      let queued = false;
      await this.slots.run(task.id, rank, signal, async () => {
        if (queued) action(previous);
        await work();
      }, () => {
        queued = true;
        action("执行槽繁忙，已排队");
      });
    };
  }
}
