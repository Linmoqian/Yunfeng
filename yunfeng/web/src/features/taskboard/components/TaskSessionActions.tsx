/* 任务卡片审批与会话入口。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import type { Task } from "../types";
import completeIcon from "../assets/figma-taskboard/card-complete.svg";
import { TaskboardIcon } from "./TaskboardIcon";

export function showProcessing(task: Task, running: boolean, hasConversation: boolean) {
  return task.status === "in_progress" && (task.approvalPending === undefined || running || hasConversation);
}

export function TaskSummary({ task, visible }: { task: Task; visible: boolean }) {
  const summary = visible ? task.description.trim() : "";
  return summary ? <p className="task-shared-summary">{summary}</p> : null;
}

export function ReviewAction({ task, onComplete, onOpenTaskSession }: {
  task: Task;
  onComplete?: (task: Task) => void;
  onOpenTaskSession?: (task: Task) => void;
}) {
  const reviewAction = task.approvalPending ? onOpenTaskSession : onComplete;
  const reviewLabel = task.approvalPending ? "查看审批" : "完成";
  if (task.status !== "in_review" || !reviewAction) return null;
  return <button
    className="task-card-complete"
    type="button"
    aria-label={`${reviewLabel} ${task.identifier}`}
    title={reviewLabel}
    onClick={(event) => {
      event.stopPropagation();
      reviewAction(task);
    }}
  >
    {!task.approvalPending && <img src={completeIcon} alt="" aria-hidden="true" />}
    <span>{reviewLabel}</span>
  </button>;
}

export function ConversationLink({
  threadId,
  onOpen,
}: {
  threadId: string;
  onOpen: (threadId: string) => void;
}) {
  return (
    <button
      className="issue-conversation-link"
      type="button"
      title={`查看对话 ${threadId}`}
      onClick={() => onOpen(threadId)}
    >
      <TaskboardIcon name="conversation" />
      <strong>查看对话</strong>
      <span className="conversation-divider" aria-hidden="true" />
      <span className="conversation-thread-id">{threadId}</span>
    </button>
  );
}

export function TaskConversation({ currentTask, opensWorkspaceTask, openingThread, onOpenInThread, onOpenThread }: {
  currentTask: Task;
  opensWorkspaceTask: boolean;
  openingThread: boolean;
  onOpenInThread: (task: Task) => void;
  onOpenThread: (threadId: string) => void;
}) {
  if (opensWorkspaceTask) {
    return (
      <div className="issue-conversation-list" aria-label="任务对话">
        <button
          className="issue-conversation-link"
          type="button"
          disabled={openingThread}
          onClick={() => onOpenInThread(currentTask)}
        >
          <TaskboardIcon name="conversation" />
          <strong>{openingThread ? "正在打开…" : "打开任务对话"}</strong>
        </button>
      </div>
    );
  }
  if (!currentTask.threadId) return null;
  return (
    <div className="issue-conversation-list" aria-label="处理此议题的对话">
      <ConversationLink threadId={currentTask.threadId} onOpen={onOpenThread} />
    </div>
  );
}
