/* 邀请凭据只存在对话框草稿，Rust 验证后才切换团队快照。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Modal } from "antd";
import { Copy } from "lucide-react";
import { useId, useState } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import type { TeamInvitation } from "../services/collaborationService";
import styles from "./TeamWorkspace.module.css";

type Props = { state: TeamWorkspace; close: () => void };

function parseInvitation(text: string): TeamInvitation | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Object.keys(value).length !== 3) return null;
    if ("address" in value && "team" in value && "ticket" in value &&
        typeof value.address === "string" && typeof value.team === "string" && typeof value.ticket === "string") {
      return { address: value.address, team: value.team, ticket: value.ticket };
    }
  } catch {
    return null;
  }
  return null;
}

export function TeamInviteDialog({ state, close }: Props) {
  const [secret, setSecret] = useState("");
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  async function generate() {
    if (pending || state.busy) return;
    setPending(true);
    setFailed(false);
    try {
      const invitation = await state.createInvitation();
      if (invitation) setSecret(JSON.stringify(invitation));
      else setFailed(true);
    } finally {
      setPending(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setFeedback("邀请已复制");
    } catch {
      setFeedback("剪贴板不可用，请显示邀请内容后手动复制。");
    }
  }
  return <Modal centered open title="邀请节点" width={420} onCancel={pending ? undefined : close} keyboard={!pending} closable={!pending} mask={{ closable: !pending }} footer={[
    <Button key="close" disabled={pending} onClick={close}>关闭</Button>,
    secret
      ? <Button key="copy" type="primary" icon={<Copy size={14} />} onClick={() => void copy()}>复制邀请</Button>
      : <Button key="generate" type="primary" disabled={!state.connection || state.connectionLost || state.busy} loading={pending} onClick={() => void generate()}>生成邀请</Button>,
  ]}>
    <div className={styles.invitation}>
      <p className={styles.hint}>邀请仅限一个节点使用，10 分钟内有效。请只发给要加入团队的人。</p>
      {secret && <Input.Password aria-label="邀请内容" value={secret} readOnly autoComplete="off" />}
      {feedback && <p role="status" className={styles.hint}>{feedback}</p>}
      {failed && <p role="alert" className={styles.saveError}>{state.notice || "邀请未生成，请重试。"}</p>}
    </div>
  </Modal>;
}

export function TeamJoinDialog({ state, close }: Props) {
  const formId = useId();
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const canJoin = Boolean(state.connection) && !state.connectionLost;
  async function join() {
    if (pending || !canJoin || !draft.trim()) return;
    const invitation = parseInvitation(draft);
    setInvalid(!invitation);
    setFailed(false);
    if (!invitation) return;
    setPending(true);
    try {
      if (await state.acceptInvitation(invitation)) close();
      else setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return <Modal centered open title="接受邀请" width={420} onCancel={pending ? undefined : close} keyboard={!pending} closable={!pending} mask={{ closable: !pending }} footer={[
    <Button key="close" disabled={pending} onClick={close}>关闭</Button>,
    <Button key="join" type="primary" form={formId} htmlType="submit" disabled={!canJoin || !draft.trim() || state.busy} loading={pending}>加入团队</Button>,
  ]}>
    <form id={formId} className={styles.invitation} onSubmit={(event) => { event.preventDefault(); void join(); }}>
      {!canJoin && <p className={styles.hint}>{state.connectionLost ? "节点连接正在恢复。" : "请先在通讯录的「节点连接」中连接空闲的本机节点。"}</p>}
      <label>邀请内容<Input.Password autoFocus aria-label="邀请内容" aria-invalid={invalid} placeholder="粘贴完整邀请" value={draft} disabled={pending || !canJoin} autoComplete="off" maxLength={1024} visibilityToggle={false} onChange={(event) => { setDraft(event.target.value); setInvalid(false); setFailed(false); }} /></label>
      {invalid && <p role="alert" className={styles.saveError}>邀请格式无效，请重新复制完整邀请。</p>}
      {failed && <p role="alert" className={styles.saveError}>{state.notice || "加入失败，请检查邀请后重试。"}</p>}
    </form>
  </Modal>;
}
