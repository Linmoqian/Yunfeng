/* 独立路由和工作区页签共用任务看板。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { useNavigate } from "react-router-dom";

import { App as TaskboardApp } from "../../features/taskboard/App";
import "../../features/taskboard/styles.css";
import styles from "./TaskboardPage.module.css";

export function TaskboardPage({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();

  return (
    <div className={`taskboard-route ${styles.root}`}>
      <TaskboardApp onBackToWorkspace={embedded ? undefined : () => navigate("/")} />
    </div>
  );
}
