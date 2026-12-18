// 显式委派共用的身份、时效、权限和执行代次检查。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamAssignment } from "./assignment.js";

export type Input = Record<string, unknown>;
interface Visible {
  memberId: string;
  nodeId: string;
  name: string;
  kind: string;
  access: string;
  declared: string[];
  presence: { status: string; observedAt: number | null };
}
export interface Actor {
  scope?: string[];
  memberId: string;
  nodeId: string;
  teamId: string;
  access: string;
  visible: Visible[];
}

export class TeamError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
export function deny(): never { throw new TeamError("team_forbidden", 403); }
export function conflict(): never { throw new TeamError("team_conflict", 409); }
export function invalid(): never { throw new TeamError("team_invalid_action", 400); }

export function text(value: unknown, max = 240): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) invalid();
  return value.trim();
}

export function direct(actor: Actor, id: string) {
  return actor.memberId !== id && actor.visible.some(m => m.memberId === id && m.access !== "observer");
}

export function assignee(order: TeamAssignment) {
  return order.execution?.ownerId ?? order.memberId;
}

export function manages(order: TeamAssignment, actor: Actor, action?: unknown) {
  if (actor.memberId !== order.proposal?.managerId || actor.access !== "editor") return false;
  // 直属关系失效只保留原发起人的收回权。责任链和接手人的当前资格仍须核验。
  return action === "handoff" || action === "cancel" || direct(actor, assignee(order));
}

export function previousDelivery(order: TeamAssignment, actor: Actor, request?: Input) {
  if (request?.action !== "deliver") return;
  return order.history?.find(old => old.ownerId === actor.memberId && old.id === request.executionId
    && old.generation === request.generation && old.result);
}

export function authorize(order: TeamAssignment, actor: Actor, request?: Input) {
  if (actor.nodeId !== order.nodeId || actor.access === "observer") deny();
  const proposal = order.proposal;
  if (!proposal) return;
  if (actor.teamId !== proposal.teamId) deny();
  if (proposal.expiresAt <= Date.now()) throw new TeamError("team_expired", 403);
  if (manages(order, actor, request?.action)) return;
  if (actor.memberId === assignee(order) || actor.memberId === proposal.reviewerId) return;
  if (!previousDelivery(order, actor, request)) deny();
}

export function currentExecution(order: TeamAssignment, request: Input) {
  const execution = order.execution;
  if (!execution || request.executionId !== execution.id || request.generation !== execution.generation) conflict();
  return execution;
}

export function currentOwner(order: TeamAssignment, actor: Actor, request: Input) {
  const execution = currentExecution(order, request);
  if (actor.memberId !== execution.ownerId) deny();
  if (Object.keys(request).length !== 5) invalid();
  return execution;
}
