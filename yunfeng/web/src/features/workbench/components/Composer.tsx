/* 会话输入与发送，科研模式统一补充目标，运行控制由状态栏承载。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { ArrowUp, BookOpen, Bug, Files, ListChecks, ScanSearch, Code2, FlaskConical, ListEnd, Square, Zap } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import styles from "./Composer.module.css";
import type { ResearchOptions } from "../../../services/taskService";
import { ResearchGoalPreview } from "./ResearchGoalPreview";

type StreamStatus = "connecting" | "idle" | "streaming" | "error";

interface ComposerProps {
  frozen?: string;
  onNewResearch?: () => void;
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
  offline?: boolean;
  onSubmit: (text: string, mode?: "followUp", options?: ResearchOptions) => Promise<void>;
  onStop: () => Promise<void>;
}

export function Composer({ isDraft, research = false, status, changes, queued, modelLabel, running, isLegacy, sending, streamStatus, stopping, offline, frozen, onNewResearch, onSubmit, onStop }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const [preview, setPreview] = useState(false);
  const messageId = useId();
  const commands = useDraftCommands(draft, setDraft, research, messageId);
  const submitting = useRef(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const active = !research && !isDraft && !isLegacy;
  const queueing = active && running;
  const showStop = active && (running || streamStatus === "streaming" || stopping);
  const disabled = [offline, sending, stopping, commands.controls, !draft.trim()].some(Boolean);


  async function handleSubmit() {
    if (disabled || submitting.current) return;
    if (research && isDraft) return setPreview(true);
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

  if (frozen) return <FrozenInput {...{ frozen, changes, status, onNewResearch }} />;
  return (
    <div className={styles.dock}>
    {preview && <ResearchGoalPreview draft={draft.trim()} model={modelLabel} busy={sending} onClose={() => setPreview(false)}
      onConfirm={async (text, options) => { await onSubmit(text, "followUp", options); setDraft(""); }} />}
    {changes}
    {status}
    {queued}
    <form
      className={styles.composer} data-draft={isDraft}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      <label className="sr-only" htmlFor={messageId}>输入消息</label>
      {commands.menu}
      <Input.TextArea
        className={styles.message}
        id={messageId}
        value={draft}
        aria-controls={commands.controls}
        aria-activedescendant={commands.active}
        onBlur={commands.dismiss}
        onKeyDownCapture={commands.keyDown}
        onChange={(event) => commands.edit(event.target.value)}
        onPressEnter={(event) => {
          if (!event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault();
            void handleSubmit();
          }
        }}
        placeholder={placeholder(research, isDraft, queueing)}
        autoSize={{ minRows: 1, maxRows: 6 }}
        disabled={sending}
        maxLength={10000}
      />
      {offline && <p className={styles.feedback} role="status">正在核对连接，草稿不会自动发送。</p>}
      {feedback && <p className={styles.feedback} role="alert">{feedback}</p>}
      <div className={styles.footer}>
        {!isDraft && <span className={styles.mode}>{research ? <FlaskConical size={13} /> : <Code2 size={13} />}{research ? "科研" : "开发"}</span>}

        <span className={styles.model} title={modelLabel}><Zap size={13} aria-hidden="true" /><span>{modelLabel || (research ? "项目默认模型" : "服务默认模型")}</span></span>
        <SubmissionActions {...{showStop, stopping, offline, onStop, sending, disabled, queueing, isLegacy}} />
      </div>
    </form>
    <DraftIdeas visible={isDraft} draft={draft} research={research} onSelect={text => {
      setDraft(text);
      document.getElementById(messageId)?.focus();
    }} />
    </div>
  );
}

function FrozenInput({ frozen, changes, status, onNewResearch }: Pick<ComposerProps, "frozen" | "changes" | "status" | "onNewResearch">) {
  return <div className={styles.dock}>
    {changes}{status}
    <div className={styles.footer}>
      <Input disabled aria-label="输入消息" placeholder="此任务已结束" />
      {onNewResearch && <Button onClick={onNewResearch}>另建研究任务</Button>}
    </div>
    <p className={styles.feedback}>{frozen}</p>
  </div>;
}

function placeholder(research: boolean, isDraft: boolean, running: boolean) {
  if (research) return isDraft ? "输入研究目标，发送后核对…" : "补充目标，重新规划…";
  if (running) return "Agent 正在运行，消息将排入下一轮";
  return isDraft ? "描述任务，输入 / 查看快捷指令…" : "给 Yunfeng 发送消息";
}

type ActionProps = Pick<ComposerProps, "stopping" | "offline" | "onStop" | "sending" | "isLegacy"> & {
  showStop: boolean; disabled: boolean; queueing: boolean;
};

function SubmissionActions({showStop, stopping, offline, onStop, sending, disabled, queueing, isLegacy}: ActionProps) {
  const submitLabel = queueing ? "排队到下一轮" : isLegacy ? "发送并接入任务" : "发送消息";
  return <div className={styles.actions}>
    {showStop && <Button
      className={styles.stop}
      shape="circle"
      onClick={() => void onStop()}
      disabled={stopping || offline}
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
  </div>;
}

const developmentIdeas = [
  [Files, "了解项目", "请梳理当前项目的目录结构、主要入口和本地运行方式。"],
  [ScanSearch, "审查改动", "请检查当前未提交的改动，按风险列出问题和对应的验证方法。"],
  [Bug, "排查问题", "请帮我定位问题，先分析可能的原因和复现方法。现象是："],
] as const;
const researchIdeas = [
  [BookOpen, "文献综述", "请围绕以下主题整理文献综述，标明可核查的来源和研究局限："],
  [ListChecks, "梳理证据", "请对比以下观点的支持证据、反例和不确定性："],
] as const;

function DraftIdeas({ visible, draft, research, onSelect }: {
  visible: boolean; draft: string; research: boolean; onSelect: (text: string) => void;
}) {
  if (!visible) return null;
  const ideas = research ? researchIdeas : developmentIdeas;
  return <div className={styles.ideas}>
    {!draft && ideas.map(([Icon, label, text]) => <button key={label} type="button" onClick={() => onSelect(text)}>
      <Icon size={15} aria-hidden="true" />{label}
    </button>)}
  </div>;
}

function useDraftCommands(draft: string, setDraft: (value: string) => void, research: boolean, inputId: string) {
  const [index, highlight] = useState(0);
  const [dismissed, hide] = useState(false);
  const ideas = research ? researchIdeas : developmentIdeas;
  const open = draft === "/" && !dismissed;
  const selected = index % ideas.length;
  const controls = open ? inputId + "-commands" : undefined;
  function edit(text: string) {
    hide(false);
    highlight(0);
    setDraft(text);
  }
  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || event.nativeEvent.isComposing || event.shiftKey || event.keyCode === 229) return;
    switch (event.key) {
      case "Escape": hide(true); break;
      case "ArrowDown": highlight((selected + 1) % ideas.length); break;
      case "ArrowUp": highlight((selected + ideas.length - 1) % ideas.length); break;
      case "Enter": edit(ideas[selected][2]); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  const menu = open && <div className={styles.commands} role="listbox" id={controls} aria-label="快捷指令">
    {ideas.map(([Icon, label, text], i) => <button key={label} type="button" tabIndex={-1}
      id={controls + "-" + i} role="option" aria-selected={i === selected}
      onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} onClick={() => edit(text)}>
      <Icon size={16} /><strong>{label}</strong><span>{text}</span>
    </button>)}
  </div>;
  return { menu, controls, active: open ? controls + "-" + selected : undefined, keyDown, edit, dismiss: () => hide(true) };
}
