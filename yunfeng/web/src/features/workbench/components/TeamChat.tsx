/* 主区集中显示团队消息和直属关系图，操作结果由 Rust 快照确认。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { ArrowLeft, ArrowUp, MessageSquare, Network, Users } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import { TeamMemberList } from "./TeamMemberList";
import { TeamIntroduction } from "./TeamIntroduction";
import { Capsule } from "./Capsule";
import styles from "./TeamWorkspace.module.css";
import composer from "./Composer.module.css";
import shell from "./WorkspaceShell.module.css";

export function TeamChat(props: { state: TeamWorkspace; onBack: () => void }) {
  return <TeamConversation key={`${props.state.snapshot?.installationId}:${props.state.team?.id}`} {...props} />;
}

function ConnectionStatus({ state }: { state: TeamWorkspace }) {
  const { connection, connectionLost } = state;
  const label = connectionLost ? "重连中"
    : connection ? (connection.peerFailures ? "部分邻居暂不可达" : "节点已连接") : "本地 · 未联网";
  return <Capsule className={styles.localStatus} title={connection ? `${connection.name} · ${connection.address}` : "仅保存在本机"} animateOnMount={false}><span />{label}</Capsule>;
}

function TeamMessageLog({ state }: { state: TeamWorkspace }) {
  const reduced = useReducedMotion();
  if (!state.team) return <div className={styles.chatLog}><TeamIntroduction available={state.available} /></div>;
  return <div className={styles.chatLog} role="log" aria-label="团队消息"><motion.div className={styles.messages} initial={false}>
    {state.messages.map((message) => <motion.article key={message.id} initial={reduced ? false : { opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }}><span className={styles.avatar} aria-hidden="true">{Array.from(message.name)[0]}</span><small>{message.name}</small><p>{message.text}</p></motion.article>)}
    {!state.messages.length && <div className={styles.empty}>
      <span className={styles.emptyIcon}><Users size={24} strokeWidth={1.5} /></span>
      <h3>暂无团队消息</h3><p>发送第一条消息，让成员了解接下来的安排。</p>
    </div>}
  </motion.div></div>;
}

function canCompose(state: TeamWorkspace, draft: string) {
  return state.available && !!state.team && !state.busy && state.canSend !== false && !!draft.trim();
}

function TeamConversation({ state, onBack }: { state: TeamWorkspace; onBack: () => void }) {
  const [graph, setGraph] = useState(false);
  const [draft, setDraft] = useState("");
  const [messageId, setMessageId] = useState(() => crypto.randomUUID());
  const sending = useRef(false);
  async function send() {
    if (!canCompose(state, draft) || sending.current) return;
    const submitted = draft;
    sending.current = true;
    try {
      if (await state.send(messageId, submitted)) {
        setDraft((current) => current === submitted ? "" : current);
        setMessageId(crypto.randomUUID());
      }
    } finally { sending.current = false; }
  }
  return <section className={styles.chat} aria-label="团队">
    <header className={styles.toolbar}>
      <button className={shell.iconButton} type="button" onClick={onBack} aria-label="返回工作区" title="返回工作区"><ArrowLeft size={16} /></button>
      <h2>{state.team?.name ?? "团队"}</h2>
      {state.team && <button type="button" className={styles.viewToggle} aria-label={graph ? "返回团队消息" : "查看团队关系图"} data-graph={graph} onClick={() => setGraph(!graph)}>
        {graph ? <MessageSquare size={14} /> : <Network size={14} />}<span>{graph ? "消息" : "关系图"}</span>
      </button>}
      {state.snapshot && <ConnectionStatus state={state} />}
    </header>
    {state.available && state.notice && <p className={styles.notice} role="status">{state.notice}</p>}
    {graph ? <div className={styles.organizationCanvas} aria-label="团队关系图"><div className={styles.organizationContent}><TeamMemberList state={state} /></div></div>
      : <TeamMessageLog state={state} />}
    {state.team && !graph && <div className={composer.dock}><form className={`${composer.composer} ${styles.composer}`} onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <Input.TextArea aria-label="团队消息" value={draft} onChange={(event) => { setDraft(event.target.value); setMessageId(crypto.randomUUID()); }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); void send(); } }} maxLength={4000} placeholder={state.canSend ? "写团队消息…" : "当前成员仅可查看消息"} disabled={!state.available || state.canSend === false} autoSize={{ minRows: 2, maxRows: 5 }} />
      <div className={composer.footer}><small className={styles.shortcut}>Enter 发送，Shift + Enter 换行</small><Button className={`${composer.submit} ${styles.submit}`} type="primary" shape="circle" htmlType="submit" aria-label="发送团队消息" loading={state.busy} disabled={!canCompose(state, draft)} icon={<ArrowUp size={15} />} /></div>
    </form></div>}
  </section>;
}
