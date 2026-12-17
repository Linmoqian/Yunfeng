// 递归委派共享上级授权，按有效代次核对材料、成本和深度，不复制材料正文。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamAssignment, TeamProposal, TeamReceipt } from "./assignment.js";
import { conflict, deny, invalid, text, type Actor, type Input } from "./team-policy.js";

interface Task { id: string; cwd: string; assignment?: TeamAssignment }
interface Tasks { get(id: string): Task | undefined; findAll(): Task[] }

function count(value: unknown, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) invalid();
  return value;
}

function limits(value: unknown) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || !("maxDepth" in value) || !("maxTasks" in value)) invalid();
  return { maxDepth: count(value.maxDepth, 3), maxTasks: count(value.maxTasks, 8) };
}

function inherited(terms: TeamProposal, ids: unknown = []) {
  if (!Array.isArray(ids) || ids.length > 8 || new Set(ids).size !== ids.length) deny();
  return ids.map(id => {
    const material = terms.materials?.find(item => item.id === id);
    if (!material) deny();
    return { ...material };
  });
}

function budget(orders: Task[], rootId: string, parentId: string, child: TeamAssignment, terms: TeamProposal) {
  const root = orders.find(task => task.id === rootId)?.assignment;
  const allowed = root?.proposal?.delegation;
  if (!allowed || child.ancestry!.length > allowed.maxDepth) deny();
  const peers = orders.filter(task => task.assignment !== child && task.assignment?.ancestry?.[0]?.taskId === rootId);
  if (peers.length >= allowed.maxTasks) deny();
  const siblings = peers.filter(task => task.assignment!.ancestry!.at(-1)!.taskId === parentId);
  const spent = siblings.reduce((sum, task) => sum + task.assignment!.proposal!.cost, 0);
  if (spent + child.proposal!.cost > terms.cost) deny();
}

function managers(order: TeamAssignment, store: Tasks) {
  if (!order.proposal) return [];
  const ids = (order.ancestry ?? []).map(link => store.get(link.taskId)?.assignment?.proposal?.managerId ?? "");
  return [order.proposal.managerId, ...ids.reverse()];
}

/** 核验范围由已登记的委派决定，不能由请求提交的成员名单替代。 */
export function currentScope(store: Tasks, request: Input) {
  const order = typeof request.taskId === "string" && store.get(request.taskId)?.assignment;
  if (order && order.proposal) return managers(order, store);
  if (request.action !== "propose" || typeof request.parentTaskId !== "string") return [];
  const parent = store.get(request.parentTaskId)?.assignment;
  return parent ? managers(parent, store) : [];
}

export function checkScope(actor: Actor, store: Tasks, request: Input) {
  const expected = currentScope(store, request);
  if (expected.length && expected.some((id, index) => !id || id !== actor.scope?.[index])) deny();
}

/** 在子单读取、执行和记忆访问时均重新检查，即使上级刚提交取消而下级尚未写完也立即失效。 */
export function guardAncestors(order: TeamAssignment, store: Tasks) {
  for (const link of order.ancestry ?? []) {
    const ancestor = store.get(link.taskId)?.assignment;
    if (!ancestor?.execution || !ancestor.proposal || ancestor.proposal.expiresAt <= Date.now()) deny();
    if (ancestor.execution.id !== link.executionId || ancestor.execution.generation !== link.generation) deny();
    if (["completed", "rejected", "cancelled"].includes(ancestor.status)) deny();
    if ([order.execution?.ownerId, order.memberId].includes(ancestor.proposal.managerId)) deny();
  }
}

export function materialSource(taskId: string, order: TeamAssignment) {
  return order.ancestry?.[0]?.taskId ?? taskId;
}

function parentOf(task: Task, store: Tasks, parentId: string) {
  const parent = store.get(parentId);
  const order = parent?.assignment;
  const child = task.assignment!;
  if (!parent || !order?.execution || !order.proposal || task.cwd !== parent.cwd || order.nodeId !== child.nodeId) deny();
  if (order.proposal.teamId !== child.proposal!.teamId || order.execution.ownerId !== child.proposal!.managerId) deny();
  if (order.status !== "accepted" && order.status !== "executed") deny();
  return { order, execution: order.execution, terms: order.proposal };
}

export function bindDelegation(task: Task, store: Tasks, request: Input) {
  const child = task.assignment!;
  const proposal = child.proposal!;
  if (request.parentTaskId === undefined) {
    if (request.materialIds !== undefined) deny();
    proposal.delegation = limits(request.delegation);
    return;
  }
  const parentId = text(request.parentTaskId, 64);
  const { order, execution, terms } = parentOf(task, store, parentId);
  if (request.materials !== undefined || request.delegation !== undefined || proposal.resource) deny();
  if (proposal.expiresAt > terms.expiresAt || child.memberId === execution.ownerId) deny();
  child.ancestry = [...(order.ancestry ?? []), { taskId: parentId, executionId: execution.id, generation: execution.generation }];
  guardAncestors(child, store);
  budget(store.findAll(), child.ancestry[0].taskId, parentId, child, terms);
  proposal.materials = inherited(terms, request.materialIds);
}

export function activeDescendants(tasks: Task[], taskId: string, cause: TeamReceipt) {
  return tasks.filter(({ assignment }) => {
    const parent = assignment?.ancestry?.find(link => link.taskId === taskId);
    if (!parent || !assignment || ["completed", "rejected", "cancelled"].includes(assignment.status)) return false;
    return cause.action !== "handoff" || parent.generation === cause.generation;
  });
}

export function ensureSettled(tasks: Task[], taskId: string, receipt: TeamReceipt) {
  if (receipt.action !== "deliver" || receipt.late) return;
  const pending = activeDescendants(tasks, taskId, receipt);
  if (pending.some(child => child.assignment!.proposal!.expiresAt > Date.now())) conflict();
}
