// 登记团队指派的原始意图，不把声明的成员身份视为执行授权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";

export interface TeamAssignment {
  assignmentId: string;
  memberId: string;
  nodeId: string;
  message: string;
  status: "pending";
}

function validSubject(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}

function hasIdentity(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 3;
}

function parse(body: Record<string, unknown>, message: string): TeamAssignment | undefined {
  if (Object.keys(body).some(key => !["cwd", "message", "assignment"].includes(key))) return;
  if (typeof body.cwd !== "string" || !body.cwd.trim() || !message.trim()) return;
  const value = body.assignment;
  if (!hasIdentity(value)) return;
  const { assignmentId, memberId, nodeId } = value;
  if (typeof assignmentId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(assignmentId)) return;
  if (!validSubject(memberId) || !validSubject(nodeId)) return;
  return { assignmentId, memberId, nodeId, message, status: "pending" };
}

interface Seed {
  source: "task";
  business: "team";
  sessionId: string;
  cwd: string;
  title: string;
  assignment: TeamAssignment;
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
    const prior = existing.assignment;
    if (existing.cwd !== cwd || prior?.memberId !== assignment.memberId ||
      prior.nodeId !== assignment.nodeId || prior.message !== message) return { error: "assignment_conflict" } as const;
    return { task: existing, created: false } as const;
  }
  const task = store.create({
    source: "task", business: "team", sessionId: randomUUID(), cwd,
    title: message.trim().slice(0, 60), assignment,
  });
  return { task, created: true } as const;
}
