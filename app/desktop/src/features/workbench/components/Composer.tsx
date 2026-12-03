/* 会话输入、发送与运行控制。科研模式统一补充目标。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { ArrowUp, Code2, FlaskConical, ListEnd, Square, Zap } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import styles from "./Composer.module.css";

type StreamStatus = "connecting" | "idle" | "streaming" | "error";

interface ComposerProps {
  isDraft: boolean;
  research?: boolean;
  status?: ReactNode;
  changes?: ReactNode;
  queued?: ReactNode;
  modelLabel?: string;
  running: boolean;
  isLegacy: boolean;
  sending: boolean;
  streamStatus: StreamStatus;
  stopping: boolean;
  onSubmit: (text: string) => Promise<void>;
  onStop: () => Promise<void>;
}

export function Composer({ isDraft, research = false, status, changes, queued, modelLabel, running, isLegacy, sending, streamStatus, stopping, onSubmit, onStop }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const submitting = useRef(false);
  const messageId = useId();
  const [feedback, setFeedback] = useState<string | null>(null);

  const queueing = !research && running && !isDraft && !isLegacy;
  const showStop = !research && !isDraft && !isLegacy && (running || streamStatus === "streaming" || stopping);
  const disabled = sending || stopping || !draft.trim();
  const submitLabel = queueing ? "排队到下一轮" : isLegacy ? "发送并接入任务" : "发送消息";

  async function handleSubmit() {
    if (disabled || submitting.current) return;
    const original = draft;
    submitting.current = true;
    setFeedback(null);
    try {
      await onSubmit(original.trim());
      // 只在服务端接收后清空本次草稿，保留尚未发送的新输入。
      setDraft((current) => current === original ? "" : current);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : queueing ? "排队失败，请稍后重试。" : "发送失败，请稍后重试。");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <div className={styles.dock}>
    {changes}
    {status}
    {queued}
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      <label className="sr-only" htmlFor={messageId}>输入消息</label>
      <Input.TextArea
        className={styles.message}
        id={messageId}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onPressEnter={(event) => {
          if (!event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault();
            void handleSubmit();
          }
        }}
        placeholder={research ? (isDraft ? "输入研究目标…" : "补充目标，重新规划…") : queueing ? "Agent 正在运行，消息将排入下一轮" : isDraft ? "输入后建立新对话" : "给 Yunfeng 发送消息"}
        autoSize={{ minRows: 1, maxRows: 6 }}
        disabled={sending}
        maxLength={10000}
      />
      {feedback && <p className={styles.feedback} role="alert">{feedback}</p>}
      <div className={styles.footer}>
        <span className={styles.mode}>{research ? <FlaskConical size={14} /> : <Code2 size={14} />}{research ? "科研" : "开发"}</span>
        <span className={styles.model} title={modelLabel}><Zap size={13} aria-hidden="true" /><span>{modelLabel || (research ? "项目默认模型" : "服务默认模型")}</span></span>
        <div className={styles.actions}>
          {showStop && <Button
            className={styles.stop}
            shape="circle"
            onClick={() => void onStop()}
            disabled={stopping}
            loading={stopping}
            icon={<Square size={11} fill="currentColor" />}
            aria-label="停止生成"
            title="停止生成"
          />}
          <Button
            className={queueing ? styles.queue : styles.submit}
            type="primary"
            htmlType="submit"
            shape={queueing ? "round" : "circle"}
            disabled={disabled}
            loading={sending}
            icon={queueing ? <ListEnd size={14} /> : <ArrowUp size={17} />}
            aria-label={submitLabel}
            title={submitLabel}
          >{queueing ? "排队" : null}</Button>
        </div>
      </div>
    </form>
    </div>
  );
}
