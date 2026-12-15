/* 按完整工作目录组织任务，保留各项目的展开状态
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { ChevronDown, FolderClosed, FolderOpen, MoreHorizontal, Plus } from "lucide-react";
import { motion } from "motion/react";
import type { TaskState } from "@/lib/types";
import { TaskStatusCapsule } from "./TaskStatusCapsule";

export type TaskActions = {
  onPick: (task: TaskState) => void;
  onMore: (task: TaskState) => void;
  onNew: (cwd?: string) => void;
};

export function folderTitle(cwd: string) {
  return cwd.split(/[\\/]/).filter(Boolean).pop() || cwd || "默认目录";
}

function timeLabel(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

type Props = TaskActions & { tasks: TaskState[]; activeId?: string };

export function TaskList({ tasks, activeId, onPick, onMore, onNew }: Props) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const groups = new Map<string, TaskState[]>();
  const counts = new Map<string, number>();
  for (const t of [...tasks].sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))) {
    const name = folderTitle(t.cwd);
    if (!groups.has(t.cwd)) counts.set(name, (counts.get(name) ?? 0) + 1);
    const rows = groups.get(t.cwd) ?? [];
    rows.push(t);
    groups.set(t.cwd, rows);
  }
  return [...groups].map(([cwd, rows]) => {
    const name = folderTitle(cwd);
    const folded = closed[cwd] === true;
    const Folder = folded ? FolderClosed : FolderOpen;
    return <section key={cwd} className="project-group">
      <div className="project-heading">
        <button className="project-label" title={cwd} aria-expanded={!folded}
          onClick={() => setClosed({ ...closed, [cwd]: !folded })}>
          <ChevronDown size={15} /><Folder size={17} />
          <span title={cwd}>{counts.get(name) === 1 ? name : cwd}</span>
          <small>{rows.length}</small>
        </button>
        <button className="icon-button" title={"在 " + name + " 新建任务"} onClick={() => onNew(cwd)}>
          <Plus size={18} />
        </button>
      </div>
      {!folded && <motion.div initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }}>
        {rows.map(task => <div key={task.id}
          className={"session-item-wrap" + (task.id === activeId ? " is-active" : "")}>
          <button className="task-item-main" onClick={() => onPick(task)}>
            <span className="row-title">{task.title || "未命名任务"}</span>
            <small>{timeLabel(task.updatedAt)}</small>
            <TaskStatusCapsule task={task} />
          </button>
          <button className="task-more-button" title="任务操作" onClick={() => onMore(task)}>
            <MoreHorizontal size={16} />
          </button>
        </div>)}
      </motion.div>}
    </section>;
  });
}
