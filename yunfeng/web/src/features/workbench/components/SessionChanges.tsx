// 在当前站点按任务来源与工作流保存已看过的版本和轮次，不保存内容或路径。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useEffect, useState } from "react";
import { Button } from "antd";
import { Check } from "lucide-react";
import type { TaskState } from "../../../services/taskService";
import styles from "./ResearchRuntimeCard.module.css";

interface Marker { version: number; cycle?: number }

function read(key: string, version: number) {
  try {
    const last = JSON.parse(localStorage.getItem(key) || "null") as Marker | null;
    if (last && Number.isSafeInteger(last.version) && last.version < version) return last;
  } catch { /* 浏览器禁用存储时不推测离开期间的进度。 */ }
}

function nextStep(task: TaskState, pending: number) {
  if (pending) return "待处理 " + pending + "，请核对授权范围";
  if (task.status === "completed") return "查看验收与交付";
  if (task.runtime?.actual === "reconciling") return "先核对外部影响";
  if (task.autonomy?.phase === "PAUSED") return "补充目标或继续";
  if (task.status === "failed") return "查看失败原因";
  return task.currentAction;
}

export function SessionChanges({ task, pending, visible }: { task: TaskState | null; pending: number; visible: boolean }) {
  if (!visible || !task?.runtime || !task.serviceGeneration) return null;
  return <Changes key={task.runtime.workflowId} task={task} pending={pending} />;
}

function Changes({ task, pending }: { task: TaskState; pending: number }) {
  const { version, workflowId } = task.runtime!;
  const key = ["yunfeng-seen", task.source, task.runtime!.business, task.id, workflowId].join(":");
  const cycle = task.autonomy?.cycle;
  const [previous, setPrevious] = useState(() => read(key, version));
  useEffect(() => {
    function record() {
      if (document.hidden) return;
      try { localStorage.setItem(key, JSON.stringify({ version, cycle })); } catch { /* 不影响会话。 */ }
    }
    function changed() {
      if (document.hidden) return;
      setPrevious(read(key, version));
      record();
    }
    record();
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, [key, version, cycle]);
  if (!previous) return null;
  const rounds = previous.cycle !== undefined && cycle !== undefined && cycle !== previous.cycle;
  const change = rounds ? `第 ${previous.cycle} 轮到第 ${cycle} 轮` : `${version - previous.version} 次状态更新`;
  const next = nextStep(task, pending);
  const reason = task.attentionReason || task.autonomy?.reason;
  return <aside aria-label="离开期间的变化" className={styles.changes}>
    <div><strong>离开期间 · {change}</strong>
      {reason && reason !== next && <p>{reason}</p>}
      <p>下一步 · {next}</p>
    </div>
    <Button type="text" icon={<Check size={16} />} aria-label="已读" title="已读" onClick={() => setPrevious(undefined)} />
  </aside>;
}
