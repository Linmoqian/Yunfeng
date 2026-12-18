/* Rust 本地协作 IPC 契约；不提供浏览器内存实现。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { invoke } from "@tauri-apps/api/core";
import type { MemberCard, MemberProfile } from "../../../../../../team-service/sdk/src/types";
import type { MemberActivity, MemberPresence } from "../../../../../../team-service/sdk/src/types";
export type { MemberActivity, MemberPresence } from "../../../../../../team-service/sdk/src/types";
export type { MemberCard, MemberProfile, MemberKind, MemberAccess } from "../../../../../../team-service/sdk/src/types";

export interface CollaborationLink { title: string; url: string }
export interface LocalTeam { id: string; name: string; owner: string; members: string[] }
export type { ComputerIdentity as NetworkComputer } from "../../../../../../team-service/sdk/src/TeamNodeControl";
import type { ComputerNetwork as TeamNetwork } from "../../../../../../team-service/sdk/src/TeamNodeControl";
export interface TeamInvitation { address: string; team: string; ticket: string }
export interface CollaborationSnapshot {
  network?: TeamNetwork | null;
  ownership?: { ownerId: string | null; relationshipManagementAllowed: boolean };
  relationSources?: Record<string, "automatic" | "manual">;
  connection?: { id: string; name: string; address: string; peerFailures: number };
  presence?: MemberPresence[];
  installationId: string;
  mode: "empty" | "local";
  team: LocalTeam | null;
  savedTeams: LocalTeam[];
  messages: { id: string; name: string; text: string; createdAt: number; memberId?: string | null }[];
  board: string;
  links: CollaborationLink[];
  networkAvailable: boolean;
  participants: MemberCard[];
  relations: { memberId: string; parentId: string | null }[];
}
export type CollaborationAction =
  | { action: "network"; operation: "pair" | "confirm" | "revoke" | "refresh"; address?: string; id?: string; code?: string }
  | { action: "ownership"; ownerId: string | null; relationshipManagementAllowed: boolean }
  | { action: "autoGroup" }
  | { action: "nodeConnect"; address: string; directory?: string }
  | { action: "nodeDisconnect" | "nodeRefresh" }
  | { action: "nodeJoin"; invitation: TeamInvitation }
  | { action: "presence"; status: MemberActivity }
  | { action: "relation"; relation: { memberId: string; parentId: string | null } }
  | { action: "snapshot" | "leave" }
  | { action: "create"; name: string; owner: string }
  | { action: "message"; id: string; text: string }
  | { action: "board"; announcement: string; links: CollaborationLink[] }
  | { action: "activate"; id: string }
  | { action: "member"; member: { id: string; profile: MemberProfile } };

/** 调用主窗口的协作能力；失败返回 Rust 稳定错误，不保存前端副本。 */
export function collaborationAction(input: CollaborationAction): Promise<CollaborationSnapshot> {
  return invoke<CollaborationSnapshot>("collaboration_action", { input });
}
/** 生成当前团队的邀请，单独返回票据。 */
export function createTeamInvitation(): Promise<TeamInvitation> {
  return invoke<TeamInvitation>("collaboration_action", { input: { action: "nodeInvite" } });
}
export function collaborationError(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string" && (error.code.startsWith("COLLAB_") || error.code.startsWith("NODE_")) && "message" in error && typeof error.message === "string") return error.code === "COLLAB_CANCELLED" ? "" : error.message;
  return "协作服务调用失败，请在桌面应用中重试";
}

/** UI 权限只作提示；宿主在提交时重新检查一次授权。 */
export function canManageRelation(member: MemberCard, snapshot: CollaborationSnapshot | null): boolean {
  return member.nodeId === snapshot?.installationId || (member.profile.kind === "agent" && !!snapshot?.network?.trusted.some((peer) => peer.id === member.nodeId && peer.allowed));
}
