/* 独立路由和工作区页签共用任务看板。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { useNavigate } from "react-router-dom";

import { App as TaskboardApp } from "../../features/taskboard/App";
import "../../features/taskboard/styles.css";
import styles from "./TaskboardPage.module.css";

interface TaskboardPageProps {
  embedded?: boolean;
  onOpenTaskSession?: (taskId: string) => void | Promise<void>;
  workflowRequested?: boolean;
  onWorkflowOpened?: () => void;
  onOpenAgentTask?: (id: string) => void;
}

export function TaskboardPage({ embedded = false, onOpenTaskSession, workflowRequested, onWorkflowOpened, onOpenAgentTask }: TaskboardPageProps) {
  const navigate = useNavigate();

  function openTaskFromRoute(taskId: string) {
    navigate({ pathname: "/", search: `?${new URLSearchParams({ task: taskId })}` });
  }

  return (
    <div className={`taskboard-route ${styles.root}`} data-embedded={embedded || undefined}>
      <TaskboardApp embedded={embedded} onBackToWorkspace={embedded ? undefined : () => navigate("/")}
        workflowRequested={workflowRequested} onWorkflowOpened={onWorkflowOpened}
        onOpenTaskSession={embedded ? onOpenTaskSession : openTaskFromRoute}
        onOpenAgentTask={onOpenAgentTask ?? onOpenTaskSession ?? openTaskFromRoute} />
    </div>
  );
}
