/* 按任务状态分组的手机与平板看板
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { Ellipsis } from "lucide-react";
import type { TaskState } from "@/lib/types";
import { BOARD_COLUMNS, groupTasksByStatus } from "@/lib/taskLabels";
import { folderTitle } from "./TaskList";
import { TaskStatusCapsule } from "./TaskStatusCapsule";

interface TaskBoardProps {
  tasks: TaskState[];
  owner?: (taskId: string) => string;
  onPick: (task: TaskState) => void;
  onMore: (task: TaskState) => void;
}

/** 任务看板：点击任务回到对话，更多按钮打开操作单。 */
export function TaskBoard({ tasks, owner, onPick, onMore }: TaskBoardProps) {
  const groups = groupTasksByStatus(tasks);

  return (
    <div className="task-board">
      <div className="task-board-scroll">
        {BOARD_COLUMNS.map((column) => {
          const columnTasks = groups.get(column.status) ?? [];
          return (
            <section key={column.status} className="board-column">
              <header className="board-column-header">
                <i className={"task-dot " + column.status} style={{ backgroundColor: column.status === "running" ? undefined : column.dotVar }} />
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
                      {task.status === "running" && task.currentAction && <TaskStatusCapsule task={task} />}
                      <span className="board-meta">
                        <span>{folderTitle(task.cwd)}{owner && " · " + (owner(task.id) || "未分配")}</span>
                        {task.updatedAt && <time dateTime={task.updatedAt} title={new Date(task.updatedAt).toLocaleString()}>
                          {new Date(task.updatedAt).toLocaleString("zh-CN", {
                            month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
                          })}
                        </time>}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="任务操作"
                      aria-label={task.title + "，任务操作"}
                      onClick={() => onMore(task)}
                    >
                      <Ellipsis size={18} />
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
