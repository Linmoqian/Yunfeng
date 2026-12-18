/* 从任务快照展示持久失败原因与恢复入口，不依赖临时流错误。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { Button, Popover } from "antd";
import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { Capsule } from "../../../components/common";
import type { TaskState } from "../../../services/taskService";
import styles from "./TaskAttention.module.css";
import { settingsForError, type SettingsTarget } from "../settingsNavigation";

interface TaskAttentionProps {
  task: TaskState;
  canResend: boolean;
  busy: boolean;
  onResend: () => Promise<void>;
  onEdit: () => void;
  onOpenSettings?: (target: SettingsTarget) => void;
}

export function TaskAttention({ task, canResend, busy, onResend, onEdit, onOpenSettings }: TaskAttentionProps) {
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (task.status !== "failed") return null;
  const reason = task.attentionReason?.trim() || task.currentAction?.trim() || "本轮运行失败，服务端未提供具体原因。";
  const missingCredentials = /No API key found/i.test(reason);
  const target = settingsForError(reason, task.model?.provider);

  async function resend() {
    setResending(true);
    setError(null);
    try { await onResend(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "重新发送失败，请稍后重试。"); }
    finally { setResending(false); }
  }

  const summary = missingCredentials ? "模型未配置凭据" : reason.split("\n")[0];
  return <section className={styles.card} aria-label="需要你介入" onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <Capsule appearance="plain" className={styles.line}>
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.label}>需要介入</span>
      <span className={styles.summary} role="alert" title={summary}>{summary}</span>
      <Popover open={open} onOpenChange={setOpen} trigger="click" placement="top" content={<div className={styles.details}>
        <p className={styles.detailTitle}>{missingCredentials ? "当前模型缺少登录凭据，无法开始回复。" : "本轮运行失败"}</p>
        <p className={styles.hint}>{missingCredentials
          ? "配置当前模型的登录凭据，或在会话信息中切换到已配置的模型，再重新发送。"
          : "处理失败原因后重新发送，或补充说明。"}</p>
        <details><summary>原始错误</summary><p className={styles.raw}>{reason}</p></details>
        <div className={styles.actions}>
          {target && onOpenSettings && <Button size="small" type="primary" onClick={() => { setOpen(false); onOpenSettings(target); }}>
            {target.section === "model" ? "配置模型供应商" : "检查网络连接"}
          </Button>}
          <Button size="small" type="text" disabled={busy || resending} onClick={() => { setOpen(false); onEdit(); }}>补充说明</Button>
          {canResend && <Button size="small" loading={resending} disabled={busy || resending} onClick={() => void resend()}>重新发送上一条</Button>}
        </div>
      </div>}>
        <Button ref={trigger} className={styles.trigger} type="text" size="small" aria-label="查看处理方式" aria-expanded={open}>处理<ChevronDown size={12} aria-hidden="true" /></Button>
      </Popover>
    </Capsule>
    {error && <p className={styles.reason} role="alert">{error}</p>}
  </section>;
}
