// 项目逻辑资源由已接受的委派持有，读可共享，写入独占，取消和到期释放。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamAssignment, TeamResource } from "./assignment.js";
import { TeamError, invalid, text } from "./team-policy.js";

interface Task { id: string; cwd: string; assignment?: TeamAssignment }

export function resourceOf(value: unknown): TeamResource | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object") invalid();
  if (Object.keys(value).some(k => !["mode", "isolated", "key"].includes(k))) invalid();
  const { key: raw, mode, isolated = false } = value as Record<string, unknown>;
  const key = resourceKey(raw);
  if (mode !== "read" && mode !== "write") invalid();
  if (typeof isolated !== "boolean" || (isolated && mode !== "write")) invalid();
  return { key, mode, isolated };
}

function resourceKey(value: unknown) {
  const key = text(value, 96);
  if (!/^[a-zA-Z0-9._-]+$/.test(key)) invalid();
  return key;
}

function holding(order: TeamAssignment, wanted: TeamResource) {
  const proposal = order.proposal;
  if (!order.execution || !proposal?.resource || proposal.expiresAt <= Date.now()) return false;
  if (["completed", "cancelled", "rejected"].includes(order.status)) return false;
  const { key, mode, isolated } = proposal.resource;
  return !isolated && key === wanted.key && (mode === "write" || wanted.mode === "write");
}

/** 每次写入引用上一份已接收的执行结果，独立的核验副本不推进资源版本。 */
function head(orders: TeamAssignment[], key: string) {
  const changes = orders.filter(o => o.status === "completed" && o.proposal?.resource?.key === key
    && o.proposal.resource.mode === "write");
  const replaced = new Set(changes.map(o => o.proposal!.resource!.base));
  const current = changes.filter(o => !replaced.has(o.execution?.id));
  if (current.length > 1) throw new TeamError("team_merge_conflict", 409);
  return current[0]?.execution?.id;
}

function needsLock(action: string, resource: TeamResource) {
  if (action === "accept") return !resource.isolated;
  return action === "receive" && resource.mode === "write";
}

export function checkResource(task: Task, states: Task[], action: string) {
  const wanted = task.assignment?.proposal?.resource;
  if (!wanted) return;
  const peers = states.flatMap(other => other.id !== task.id && other.cwd === task.cwd && other.assignment ? [other.assignment] : []);
  if (action === "propose") wanted.base = head(peers, wanted.key);
  if (!needsLock(action, wanted)) return;
  if (peers.some(o => holding(o, wanted))) throw new TeamError("team_resource_busy", 409);
  if (wanted.base !== head(peers, wanted.key)) throw new TeamError("team_merge_conflict", 409);
}
