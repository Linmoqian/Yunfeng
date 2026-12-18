/* 工作台按服务端状态组织需要人工处理、正在运行和最近任务。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { ArrowUpRight, CircleAlert, CircleCheck, Clock3, Play, ShieldCheck } from "lucide-react";
import { needsTaskAttention, type TaskSummary } from "../taskPresentation";
import type { QuickOpenFilter } from "./WorkspaceQuickOpen";
import styles from "./WorkbenchTaskQueue.module.css";

interface WorkbenchTaskQueueProps {
  tasks: TaskSummary[];
  activeId?: string | null;
  onOpen: (task: TaskSummary) => void;
  onBrowse: (filter: QuickOpenFilter) => void;
}

export function WorkbenchTaskQueue({ tasks, activeId, onOpen, onBrowse }: WorkbenchTaskQueueProps) {
  const ordered = tasks.filter((task) => !task.isLegacy && task.section !== "archived")
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  const attention = ordered.filter(needsTaskAttention)
    .sort((left, right) => Number(right.section === "waiting_approval") - Number(left.section === "waiting_approval"));
  const running = ordered.filter((task) => task.section === "running");
  const recent = ordered.filter((task) => !needsTaskAttention(task) && task.section !== "running");
  const groups: Array<{ label: string; filter: QuickOpenFilter; tasks: TaskSummary[] }> = [
    { label: "待处理", filter: "attention", tasks: attention },
    { label: "运行中", filter: "running", tasks: running },
    { label: "最近任务", filter: "all", tasks: recent },
  ];
  return <div className={styles.queue} aria-label="任务动态">
    {groups.filter((group) => group.tasks.length > 0).map((group) => <section className={styles.group} key={group.filter} aria-label={group.label}>
      <div className={styles.heading}><h3>{group.label}</h3><span>{group.tasks.length}</span>
        {group.tasks.length > 3 && <button type="button" className={styles.more} onClick={() => onBrowse(group.filter)} aria-label={group.filter === "all" ? "快速打开更多任务" : `查看全部${group.label}`}><ArrowUpRight size={13} /></button>}
      </div>
      {group.tasks.slice(0, 3).map((task) => {
        const Icon = taskIcon(task);
        return <button key={task.id} type="button" className={styles.task} data-tone={task.section} aria-current={task.id === activeId || undefined}
          title={`${task.title} · ${task.projectName}`} onClick={() => onOpen(task)}>
          <Icon size={15} aria-hidden="true" />
          <span><strong>{task.title}</strong><small>{needsTaskAttention(task) ? task.statusLabel : task.projectName}</small></span>
          <ArrowUpRight className={styles.arrow} size={13} aria-hidden="true" />
        </button>;
      })}
    </section>)}
    {!ordered.length && <p className={styles.empty}>还没有任务</p>}
  </div>;
}

function taskIcon(task: TaskSummary) {
  if (task.section === "waiting_approval") return ShieldCheck;
  if (task.section === "attention") return CircleAlert;
  if (task.section === "running") return Play;
  if (task.section === "completed") return CircleCheck;
  return Clock3;
}
