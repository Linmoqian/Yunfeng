// 从工作台已加载的任务聚合待处理请求与通知，静默仅影响本机提示。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Badge, Button, Popover } from "antd";
import { Bell, BellOff } from "lucide-react";
import { useMemo, useState } from "react";
import type { TaskState } from "../../../services/taskService";
import { taskToSummary, type TaskSummary } from "../taskPresentation";
import type { WorkspaceSettingsProps } from "./WorkspaceSettings";
import { ApprovalBatch } from "./ApprovalBatch";
import { pendingGoal } from "./GoalReview";
import styles from "./WorkspaceShell.module.css";

const preferences = "yunfeng-notifications-muted";
const priorities = ["P0 待核对", "P1 失败", "P2 待审批", "P3 待输入", "P4 已完成"];
type Props = {
  tasks: TaskState[]; connection: WorkspaceSettingsProps["connectionState"]; onOpen: (item: TaskSummary) => void;
};

function priority(task: TaskState) {
  if (task.status === "archived") return;
  if (task.runtime?.actual === "reconciling" || task.autonomy?.jobActivities?.some(row => row.status === "unknown")) return 0;
  if (task.status === "failed") return 1;
  if (task.pendingApprovalIds?.length || pendingGoal(task)) return 2;
  if (task.status === "waiting_input") return 3;
  if (task.status === "completed") return 4;
}

function notifications(tasks: TaskState[]) {
  const groups = priorities.map((): TaskState[] => []);
  let count = 0;
  const current = new Map(tasks.map(task => [task.id, task]));
  for (const task of current.values()) {
    const level = priority(task);
    if (level === undefined) continue;
    groups[level].push(task);
    count += new Set(task.pendingApprovalIds).size || Number(pendingGoal(task));
  }
  return { groups, count };
}

function mutedHere() {
  try { return localStorage.getItem(preferences) === "1"; } catch { return false; }
}

function Group({ tasks, title, open }: { tasks: TaskState[]; title: string; open: (item: TaskState) => void }) {
  if (!tasks.length) return null;
  return <>
    <h4>{title === priorities[2] && tasks.some(pendingGoal) ? "P2 待确认" : title} · {tasks.length}</h4>
    {tasks.map(task => <button type="button" className={styles.navButton} key={task.id}
      aria-label={(pendingGoal(task) ? "核对验收条件：" : "查看") + task.title} onClick={() => open(task)}>
      <span>{pendingGoal(task) && "核对验收条件 · "}{task.title || "未命名任务"}</span>
    </button>)}
  </>;
}

export function WorkspaceNotices({ tasks, connection, onOpen }: Props) {
  const [muted, setMuted] = useState(mutedHere);
  const [visible, setVisible] = useState(false);
  const { groups, count } = useMemo(() => notifications(tasks), [tasks]);
  function toggle() {
    setMuted(!muted);
    try { localStorage.setItem(preferences, muted ? "0" : "1"); } catch { /* 仅对本次会话生效。 */ }
  }
  function open(task: TaskState) {
    setVisible(false);
    onOpen(taskToSummary(task));
  }
  const name = muted ? "工作台通知，已静默" : "工作台通知，待处理 " + count + " 条";
  const content = <section aria-label="工作台通知" className={styles.notices}>
    <Button size="small" onClick={toggle}>{muted ? "恢复通知" : "静默通知"}</Button>
    <p>{connection === "connected" ? "本机已连接" : "本机未连接"} · 移动端送达未核实</p>
    <small>当前列表待处理 {count} 条</small>
    <ApprovalBatch tasks={groups[2]} connected={connection === "connected"} />
    {groups.map((items, level) => <Group key={level} tasks={items} title={priorities[level]} open={open} />)}
  </section>;
  return <Popover trigger="click" destroyOnHidden title="工作台通知" content={content} open={visible} onOpenChange={setVisible}>
    <button type="button" className={styles.iconButton} aria-label={name} title={name}>
      {muted ? <BellOff size={16} /> : <Badge count={count} size="small"><Bell size={16} /></Badge>}
    </button>
  </Popover>;
}
