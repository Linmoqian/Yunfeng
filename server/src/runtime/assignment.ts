// 登记团队指派的原始意图，不把声明的成员身份视为执行授权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { bindOriginal, parseTarget, type TeamTarget } from "./storage/team-target.js";

export interface TeamReceipt {
  mergedSha256?: string;
  sourceReceipt?: string;
  late?: true;
  executionId?: string;
  generation?: number;
  id: string;
  requestId: string;
  memberId: string;
  action: string;
  digest: string;
  at: string;
  evidence?: string;
  decision?: "approve" | "reject";
}

export interface TeamResource {
  revision?: string;
  key: string;
  mode: "read" | "write";
  isolated: boolean;
  base?: string;
}

export interface TeamProposal {
  delegation?: { maxDepth: number; maxTasks: number };
  resource?: TeamResource;
  revision?: string;
  materials?: { id: string; name: string }[];
  teamId: string;
  managerId: string;
  purpose: string;
  cost: number;
  requirement: string;
  expiresAt: number;
  reviewerId?: string;
}

export interface TeamResult {
  capability: "material.sha256" | "assignment.sha256";
  files: Array<{ id: string; sha256: string; bytes: number; lines: number }>;
}

export interface TeamIssue {
  supersededBy?: string;
  escalation?: { reason: string; by: string; to: string; at: string };
  kind?: "meeting" | "dispute";
  id: string;
  topic: string;
  materialIds: string[];
  participants: string[];
  deadline: number;
  notes: { memberId: string; evidence: string; position: string; at: string }[];
  conclusion?: string;
  responsibleId?: string;
}

export interface TeamExecution {
  id: string;
  ownerId: string;
  generation: number;
  result?: TeamResult;
}

export interface TeamAssignment {
  target?: TeamTarget;
  ancestry?: { taskId: string; executionId: string; generation: number }[];
  issue?: TeamIssue;
  previousIssues?: TeamIssue[];
  assignmentId: string;
  memberId: string;
  nodeId: string;
  message: string;
  status: "pending" | "proposed" | "negotiating" | "rejected" | "accepted" | "executed" | "delivered" | "disputed" | "approved" | "completed" | "cancelled";
  counter?: { id: string; cost: number; reason: string };
  execution?: TeamExecution;
  history?: TeamExecution[];
  proposal?: TeamProposal;
  receipts?: TeamReceipt[];
}

function validSubject(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}

function hasIdentity(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => ["assignmentId", "memberId", "nodeId", "target"].includes(key));
}

function parse(body: Record<string, unknown>, message: string): TeamAssignment | undefined {
  if (Object.keys(body).some(key => !["cwd", "message", "assignment"].includes(key))) return;
  if (typeof body.cwd !== "string" || !body.cwd.trim() || !message.trim()) return;
  const value = body.assignment;
  if (!hasIdentity(value)) return;
  const { assignmentId, memberId, nodeId } = value;
  if (typeof assignmentId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(assignmentId)) return;
  if (!validSubject(memberId) || !validSubject(nodeId)) return;
  return withTarget({ assignmentId, memberId, nodeId, message, status: "pending" }, value.target);
}

function withTarget(order: TeamAssignment, input: unknown) {
  if (input === undefined) return order;
  const target = parseTarget(input);
  if (target) return { ...order, target };
}

interface Seed {
  source: "task";
  business: "team";
  sessionId: string;
  cwd: string;
  title: string;
  assignment: TeamAssignment;
}

function sameIntent(prior: TeamAssignment, current: TeamAssignment) {
  const original = prior.target, target = current.target;
  return prior.memberId === current.memberId && prior.nodeId === current.nodeId && prior.message === current.message &&
    original?.path === target?.path && original?.baseSha256 === target?.baseSha256 && original?.resultSha256 === target?.resultSha256;
}

/** 通过原任务存储创建待接单记录，会话标识仅用于关联。 */
export function registerAssignment<T extends { cwd: string; assignment?: TeamAssignment }>(
  store: { create(seed: Seed): T; findAll(): T[] }, body: Record<string, unknown>, cwd: string | undefined, message: string,
) {
  const assignment = parse(body, message);
  if (!assignment || !cwd) return { error: "invalid_assignment" } as const;
  // 注册与首次落盘之间不等待外部操作，避免两个请求分别创建同一条指派。
  const existing = store.findAll().find(task => task.assignment?.assignmentId === assignment.assignmentId);
  if (existing) {
    if (existing.cwd !== cwd || !sameIntent(existing.assignment!, assignment)) return { error: "assignment_conflict" } as const;
    return { task: existing, created: false } as const;
  }
  if (assignment.target && !bindOriginal(cwd, assignment.target)) return { error: "invalid_assignment" } as const;
  const task = store.create({
    source: "task", business: "team", sessionId: randomUUID(), cwd,
    title: message.trim().slice(0, 60), assignment,
  });
  return { task, created: true } as const;
}
