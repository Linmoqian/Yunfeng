/* 独立路由和工作区页签共用任务看板。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { useNavigate } from "react-router-dom";

import { App as TaskboardApp } from "../../features/taskboard/App";
import "../../features/taskboard/styles.css";
import styles from "./TaskboardPage.module.css";

export function TaskboardPage({
  embedded = false,
  onOpenTaskSession,
}: {
  embedded?: boolean;
  onOpenTaskSession?: (taskId: string) => void | Promise<void>;
}) {
  const navigate = useNavigate();

  function openTaskFromRoute(taskId: string) {
    navigate({ pathname: "/", search: `?${new URLSearchParams({ task: taskId })}` });
  }

  return (
    <div className={`taskboard-route ${styles.root}`}>
      <TaskboardApp
        onBackToWorkspace={embedded ? undefined : () => navigate("/")}
        onOpenTaskSession={embedded ? onOpenTaskSession : openTaskFromRoute}
      />
    </div>
  );
}
