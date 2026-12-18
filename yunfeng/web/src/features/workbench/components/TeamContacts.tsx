/* 团队通讯录和新建入口，成员清单与关系图共用 Rust 快照。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { App, Button, Input } from "antd";
import { Fingerprint, ChevronRight, LogOut, Plus, Radio, RotateCw, UserPlus, Users } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import { kindLabels, MemberEditor } from "./MemberEditor";
import { MemberKindIcon } from "./MemberKindIcon";
import { MemberStatus } from "./MemberStatus";
import { TeamInviteDialog, TeamJoinDialog } from "./TeamInvitationDialog";
import { TeamNodeConnection } from "./TeamNodeConnection";
import { TeamNetwork } from "./TeamNetwork";
import { TeamOwnership } from "./TeamOwnership";
import styles from "./TeamWorkspace.module.css";

function TeamSection({ title, icon, initialOpen = false, children }: { title: string; icon: ReactNode; initialOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initialOpen);
  const id = useId(), reduced = useReducedMotion();
  return <section className={styles.section}>
    <button type="button" className={styles.sectionToggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{icon}<span>{title}</span><ChevronRight size={13} className={styles.chevron} data-open={open} /></button>
    <AnimatePresence initial={false}>{open && <motion.div id={id} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: "easeOut" }} className={styles.sectionBody}><div>{children}</div></motion.div>}</AnimatePresence>
  </section>;
}

function TeamSetup({ state }: { state: TeamWorkspace }) {
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [joining, setJoining] = useState(false);
  const unavailable = !state.available || state.busy;
  const canCreate = !unavailable && !!name.trim() && (Boolean(state.connection) || !!owner.trim());
  return <>
    <TeamSection title="新建团队" icon={<Users size={15} />} initialOpen>
      <form className={styles.fields} onSubmit={(event) => {
        event.preventDefault();
        if (canCreate) void state.create(name.trim(), owner.trim());
      }}>
        <label>团队名称<Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="例如：研究小组" /></label>
        {!state.connection && <label>你的名称<Input value={owner} onChange={(event) => setOwner(event.target.value)} maxLength={80} /></label>}
        <Button className={styles.createButton} htmlType="submit" type="primary" size="small" disabled={!canCreate}>创建团队</Button>
      </form>
    </TeamSection>
    <Button className={styles.joinButton} block size="small" disabled={unavailable} icon={<UserPlus size={14} />} onClick={() => setJoining(true)}>接受邀请</Button>
    {joining && <TeamJoinDialog state={state} close={() => setJoining(false)} />}
    {!state.connection && !!state.snapshot?.savedTeams.length && <TeamSection title="本地团队" icon={<Users size={15} />} initialOpen>
      {state.snapshot.savedTeams.map((team) => <Button key={team.id} type="text" block disabled={unavailable} className={styles.savedTeam} onClick={() => void state.activate(team.id)}>{team.name}<ChevronRight size={13} /></Button>)}
    </TeamSection>}
  </>;
}

function TeamRoster({ state }: { state: TeamWorkspace }) {
  const { modal } = App.useApp();
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const disabled = !state.available || state.busy;
  const count = state.participants.length || state.team?.members.length || 0;
  const presence = new Map(state.presence.map((item) => [item.memberId, item]));
  return <>
    <section className={styles.roster} aria-label="团队成员">
      <h2>成员 <span>{count}</span></h2>
      <div className={styles.rosterActions}>
        <Button size="small" disabled={disabled} icon={<Plus size={14} />} onClick={() => setAdding(true)}>添加成员</Button>
        {state.connection && <Button size="small" type="text" disabled={disabled || state.connectionLost} icon={<UserPlus size={14} />} onClick={() => setInviting(true)}>邀请节点</Button>}
      </div>
      <ul className={styles.rosterList}>
        {state.participants.map(({ id, profile }) => <li className={styles.rosterRow} key={id}>
          <span className={styles.rosterIcon}><MemberKindIcon kind={profile.kind} size={15} /></span>
          <span className={styles.rosterIdentity}><strong title={profile.name}>{profile.name}</strong><small>{kindLabels[profile.kind]}</small></span>
          <MemberStatus enabled={profile.enabled} presence={presence.get(id)} />
        </li>)}
        {!state.participants.length && state.team?.members.map((name) => <li className={styles.rosterRow} key={name}>{name}</li>)}
      </ul>
    </section>
    <div className={styles.actions}>
      <Button type="text" size="small" disabled={disabled} icon={<RotateCw size={14} />} onClick={() => void state.reload()}>刷新</Button>
      {!state.connection && <Button type="text" size="small" disabled={disabled} icon={<LogOut size={14} />} onClick={() => modal.confirm({
        title: "关闭本地团队？",
        content: "消息和公告会保留，可以从本地团队列表恢复。",
        okText: "关闭团队",
        cancelText: "取消",
        onOk: async () => { if (!await state.leave()) throw new Error("关闭失败，请查看行内提示"); },
      })}>关闭团队</Button>}
    </div>
    {adding && <MemberEditor member={null} save={state.saveMember} close={() => setAdding(false)} />}
    {inviting && <TeamInviteDialog state={state} close={() => setInviting(false)} />}
  </>;
}

export function TeamContacts({ state }: { state: TeamWorkspace }) {
  if (!state.available) return <div className={styles.contacts} aria-label="团队通讯录">
    <TeamSection title="新建团队" icon={<Users size={16} />} initialOpen>
      <p className={styles.guide}>打开桌面端的「团队」，填写团队名称和你的名称，选择「创建团队」。</p>
    </TeamSection>
    <TeamSection title="接受邀请" icon={<UserPlus size={16} />}>
      <p className={styles.guide}>在桌面端连接节点，选择「接受邀请」，粘贴邀请内容后加入团队。</p>
    </TeamSection>
  </div>;
  const sessionKey = `${state.snapshot?.installationId}:${state.team?.id}`;
  return <div className={styles.contacts} aria-label="团队通讯录">
    {state.team ? <TeamRoster key={sessionKey} state={state} /> : <TeamSetup state={state} />}
    <TeamSection title="节点连接" icon={<Radio size={15} />}>
      <TeamNodeConnection state={state} />
      {state.snapshot && <details className={styles.nodeIdentity}>
        <summary>{state.connection ? "节点标识" : "本机安装标识"}</summary>
        <p className={styles.identifier}>{state.snapshot.installationId}</p>
      </details>}
    </TeamSection>
    {state.connection && <TeamSection title="附近电脑" icon={<Radio size={15} />}><TeamNetwork state={state} /></TeamSection>}
    {state.connection && <TeamSection title="电脑授权" icon={<Fingerprint size={15} />}><TeamOwnership state={state} /></TeamSection>}
  </div>;
}
