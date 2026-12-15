/* 按任务状态横向排列五列看板
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { MoreHorizontal } from "lucide-react";
import type { TaskState } from "@/lib/types";
import { BOARD_COLUMNS, groupTasksByStatus } from "@/lib/taskLabels";
import { TaskStatusCapsule } from "./TaskStatusCapsule";

interface TaskBoardProps {
  tasks: TaskState[];
  onPick: (task: TaskState) => void;
  onMore: (task: TaskState) => void;
}

/** 任务看板：按状态分列、横向滚动吸附；点击卡片回到对话，更多按钮打开操作单。 */
export function TaskBoard({ tasks, onPick, onMore }: TaskBoardProps) {
  const groups = groupTasksByStatus(tasks);

  return (
    <div className="task-board">
      <div className="task-board-scroll">
        {BOARD_COLUMNS.map((column) => {
          const columnTasks = groups.get(column.status) ?? [];
          return (
            <section key={column.status} className="board-column">
              <header className="board-column-header">
                <span className="board-column-dot" style={{ background: column.dotVar }} />
                {column.label}
                <span className="board-column-count">{columnTasks.length}</span>
              </header>
              <div className="board-column-body">
                {columnTasks.length === 0 && <div className="board-column-empty">暂无任务</div>}
                {columnTasks.map((task) => (
                  <div key={task.id} className="board-card">
                    <button
                      type="button"
                      className="board-card-main"
                      onClick={() => onPick(task)}
                      title={task.cwd}
                    >
                      <span className="board-card-title">{task.title || "未命名任务"}</span>
                      <TaskStatusCapsule task={task} />
                      <small>
                        {task.updatedAt ? new Date(task.updatedAt).toLocaleString() : ""}
                      </small>
                    </button>
                    <button
                      type="button"
                      className="board-card-more"
                      title="任务操作"
                      onClick={() => onMore(task)}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
