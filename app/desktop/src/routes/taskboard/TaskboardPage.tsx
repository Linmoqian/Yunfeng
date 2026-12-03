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
  workflowRequested?: boolean;
  onWorkflowOpened?: () => void;
  onOpenAgentTask?: (id: string) => void;
}

export function TaskboardPage({ embedded = false, workflowRequested, onWorkflowOpened, onOpenAgentTask }: TaskboardPageProps) {
  const navigate = useNavigate();

  return (
    <div className={`taskboard-route ${styles.root}`}>
      <TaskboardApp onBackToWorkspace={embedded ? undefined : () => navigate("/")}
        workflowRequested={workflowRequested} onWorkflowOpened={onWorkflowOpened}
        onOpenAgentTask={onOpenAgentTask ?? ((id) => navigate({ pathname: "/", search: new URLSearchParams({ task: id }).toString() }))} />
    </div>
  );
}
