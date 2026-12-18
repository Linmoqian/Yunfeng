/* 电脑所有者授权与本机 Agent 自动配置；显示节点确认的状态。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { Button, Select, Switch } from "antd";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import styles from "./TeamWorkspace.module.css";

export function TeamOwnership({ state }: { state: TeamWorkspace }) {
  const ownership = state.snapshot?.ownership;
  if (!state.connection || !ownership) return null;
  const disabled = !state.available || state.busy || state.connectionLost;
  const owners = state.participants.filter((member) => member.nodeId === state.snapshot?.installationId && member.profile.kind === "human" && member.profile.enabled);
  return <div className={styles.fields}>
    <label>电脑所有者<Select aria-label="电脑所有者" value={ownership.ownerId ?? undefined} disabled={disabled} options={owners.map((member) => ({ value: member.id, label: member.profile.name }))} onChange={(id) => void state.saveOwnership(id, false)} placeholder="选择本机人类成员" /></label>
    <label>允许可信团队调整 Agent 关系 <Switch style={{ alignSelf: "flex-start", width: "auto" }} aria-label="允许可信团队调整 Agent 关系" checked={ownership.relationshipManagementAllowed} disabled={disabled || !ownership.ownerId} onChange={(allowed) => void state.saveOwnership(ownership.ownerId, allowed)} /></label>
    <p className={styles.hint}>一次授权允许可信电脑调整本机 Agent 的关系；撤销后保留已有关系。</p>
    <Button disabled={disabled || !ownership.relationshipManagementAllowed} onClick={() => void state.autoGroup()}>自动配置本机 Agent</Button>
  </div>;
}
