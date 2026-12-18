/* 全屏任务时间线、底部审批和带独立草稿的输入区
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowDown, RotateCcw, Wrench } from "lucide-react";
import type { UseTaskResult } from "@/hooks/useTask";
import type { UseModelsResult } from "@/hooks/useModels";
import { statusLabel, taskControlHint } from "@/lib/taskLabels";
import { SessionBar } from "./SessionBar";
import { TaskProgress } from "./TaskProgress";
import { MapleMark } from "./MapleMark";
import { MessageRow } from "./MessageRow";
import { Composer } from "./Composer";
import { ModelMenu } from "./ModelMenu";
import { ApprovalCard } from "./ApprovalCard";
import { Button } from "./ui/button";

interface ChatPanelProps {
  task: UseTaskResult;
  models: UseModelsResult;
  online: boolean | null;
  demo: boolean;
  computer: string;
  files: () => void;
  terminal: () => void;
  draft: string;
  onDraft: (text: string) => void;
  onOpenTasks: () => void;
  onOpenTaskActions: () => void;
}

const QUICK_PROMPTS = [
  { label: "继续执行", text: "继续执行当前任务" },
  { label: "汇报进度", text: "简要汇报当前任务的进度" },
];

function statusText(task: UseTaskResult["task"]): string {
  if (task === null) return "未选择任务";
  if (task.runtime) return "";
  if (task.status === "running") return task.currentAction || "运行中";
  if (task.status === "waiting_approval") return "等待审批";
  return statusLabel(task);
}

function streamLabel(task: UseTaskResult, online: boolean | null): string {
  if (online === false) return "已断开，重连中…";
  if (task.streamStatus === "connecting") return "正在连接 Agent…";
  if (task.streamStatus === "streaming") return "Agent 正在执行";
  return "";
}

function ChatHeader({ task, online, computer, demo, files, onOpenTasks, onOpenTaskActions }: ChatPanelProps) {
  const canRetry = task.task?.status === "failed" && !taskControlHint(task.task) && online;
  return (<>
      <SessionBar title={task.task?.title || "当前任务"} computer={computer} demo={demo}
        status={streamLabel(task, online) || statusText(task.task)}
        open={onOpenTasks} files={files} actions={onOpenTaskActions} />
      {task.task && !demo && <TaskProgress task={task.task} />}
      {task.error && (
        <div className="task-error-banner">
          <span>{task.error}</span>
          {canRetry && (
            <Button size="sm" variant="outline" onClick={() => void task.retry()}>
              <RotateCcw size={13} />
              重试
            </Button>
          )}
        </div>
      )}

      {task.runningTools.length > 0 && (
        <div className="tool-activity">
          {task.runningTools.map((tool) => (
            <span key={tool.id} className="tool-chip">
              <Wrench size={12} />
              {tool.name}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

function canSubmit({ task, online, demo }: ChatPanelProps) {
  return task.task !== null && online === true && (demo || task.streamStatus !== "connecting");
}

/** 主区：任务标题 + 工具/审批卡 + 对话流 + 输入条。 */
export function ChatPanel(props: ChatPanelProps) {
  const { task, models, draft, onDraft, terminal } = props;
  const [away, setAway] = useState(false);
  const [sending, setSending] = useState(false);
  const send = async (text: string) => {
    setSending(true);
    try {
      if (await task.sendPrompt(text)) onDraft("");
    } finally {
      setSending(false);
    }
  };
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!away) scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight });
  }, [task.messages, task.streamingMessage, away]);

  const currentModel = models.findModel(task.task?.model?.provider, task.task?.model?.modelId);
  const allMessages = task.streamingMessage
    ? [...task.messages, task.streamingMessage]
    : task.messages;
  const ready = canSubmit(props);
  const controlHint = taskControlHint(task.task);
  return (
    <>
      <ChatHeader {...props} />

      <div ref={scrollRef} className="message-stream" onScroll={e => {
        const el = e.currentTarget;
        setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 84);
      }}>
        {allMessages.length === 0 && !controlHint ? (
          <div className="empty-state">
            <MapleMark size={38} className="empty-maple" />
            <h2>Yunfeng 编码助手</h2>
            <p>输入消息开始对话。</p>
            <div className="quick-prompts">
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p.text}
                  type="button"
                  className="quick-prompt"
                  disabled={!ready}
                  onClick={() => void task.sendPrompt(p.text)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          allMessages.map((m) => (
            <MessageRow
              key={m.id ?? `${m.role}-${String(m.timestamp)}`}
              message={m}
              streaming={task.streamingMessage === m}
            />
          ))
        )}
      </div>

      {away && <button className="jump-bottom" onClick={() => setAway(false)}><ArrowDown size={14} />到底部</button>}
      {task.approvals.length > 0 && (
        <motion.div className="approval-stack" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}>
          {task.approvals.map((approval) => (
            <ApprovalCard
              key={approval.requestId}
              approval={approval}
              disabled={!ready}
              onResolve={(requestId, decision, value) =>
                void task.resolveApproval(requestId, decision, value)
              }
            />
          ))}
        </motion.div>
      )}

      {controlHint ? <p className="empty-hint">{controlHint}</p> : <Composer terminal={terminal}
        value={draft} onChange={onDraft}
        disabled={!ready || sending}
        isStreaming={task.isStreaming || task.task?.status === "running"}
        onSend={send}
        onAbort={task.abort}
      >
        <ModelMenu
          options={models.options}
          currentModel={currentModel}
          disabled={!ready}
          onSelect={task.setModel}
        />
      </Composer>}
    </>
  );
}
