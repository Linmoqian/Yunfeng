// 同批提醒按任务去重，默认静默并仅在页面隐藏时申请一次本地通知。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useEffect, useRef } from "react";
import type { TaskState } from "@/lib/types";
import { notify, taskTransitionNotice, type TaskNotice } from "@/lib/notifications";

type Snapshot = Map<string, TaskNotice | null>;

function changes(previous: Snapshot, current: Snapshot) {
  const updated: TaskNotice[] = [];
  for (const [id, notice] of current) {
    if (!notice || !previous.has(id) || previous.get(id)?.priority === notice.priority) continue;
    updated.push(notice);
  }
  return updated.sort((a, b) => a.priority - b.priority);
}

export function useTaskNotifications(tasks: TaskState[], enabled: boolean) {
  const known = useRef<Snapshot | null>(null);
  useEffect(() => {
    const previous = known.current;
    const current = new Map(tasks.map(task => [task.id, taskTransitionNotice(task)]));
    known.current = current;
    if (!previous || !enabled || document.visibilityState !== "hidden") return;

    const updates = changes(previous, current);
    const first = updates[0];
    if (!first) return;
    const body = updates.length === 1 ? first.body : updates.length + " 个任务有新进展";
    void notify("P" + first.priority + " · " + first.title, body);
  }, [tasks, enabled]);
}
