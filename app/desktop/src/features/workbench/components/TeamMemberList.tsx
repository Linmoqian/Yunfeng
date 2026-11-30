/* 主区关系入口与成员编辑，直属关系以 Rust 快照为准。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import type { MemberCard } from "../services/collaborationService";
import { MemberEditor } from "./MemberEditor";
import { TeamOrganization } from "./TeamOrganization";

export function TeamMemberList({ state }: { state: TeamWorkspace }) {
  const [editing, setEditing] = useState<MemberCard | null>(null);
  return <>
    <TeamOrganization state={state} edit={setEditing} />
    {editing && <MemberEditor member={editing} save={state.saveMember} close={() => setEditing(null)} />}
  </>;
}
