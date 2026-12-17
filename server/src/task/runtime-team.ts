// 只向启动配置指定的本机团队节点核验一次性凭据，不信任调用方声明的身份。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { json, type RouteResult } from "../routes.js";
import { controlBlock } from "../runtime/storage/control.js";
import { getTaskContext } from "./task-context.js";
import { loadMaterial, saveMaterials } from "../runtime/storage/team-materials.js";
import type { TeamAssignment, TeamReceipt } from "../runtime/assignment.js";
import { verifyCopies } from "./runtime-team-execution.js";
import { applyOrder, receiptFor } from "../runtime/team-order.js";
import { checkResource } from "../runtime/team-resource.js";
import { activeDescendants, bindDelegation, checkScope, currentScope, ensureSettled, guardAncestors, materialSource } from "../runtime/team-delegation.js";
import { authorize, deny, TeamError, text, type Actor, type Input } from "../runtime/team-policy.js";

function object(value: unknown): value is Input {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function configuredNode() {
  const url = URL.parse(process.env.YUNFENG_TEAM_NODE_URL ?? "");
  if (!url || url.protocol !== "http:" || url.pathname !== "/") return;
  if (url.username || url.password || url.search || url.hash) return;
  if (["127.0.0.1", "[::1]"].includes(url.hostname)) return new URL("/v1/member", url);
}

async function authenticate(permit: string, request: Input) {
  const node = configuredNode();
  if (!node) return;
  const digest = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const scope = currentScope(getTaskContext().store, request);
  const res = await fetch(node, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ action: "redeemTask", digest, scope }),
    headers: { Authorization: "Bearer " + permit, "Content-Type": "application/json" },
  });
  if (!res.ok) return;
  const claim = await res.json() as Actor & { scopeGranted: boolean };
  return { ...claim, scope: claim.scopeGranted ? scope : undefined };
}

function verifiedCapabilities(actor: Actor) {
  const proofs = new Map<string, { capability: string; receipt: string; verifiedAt: string }>();
  for (const { assignment } of getTaskContext().store.findAll()) {
    if (assignment?.status !== "completed" || assignment.proposal?.teamId !== actor.teamId) continue;
    const current = assignment.execution;
    const receipt = assignment.receipts?.find(entry => entry.action === "receive");
    if (!current?.result || !receipt) continue;
    const previous = proofs.get(current.ownerId);
    if (!previous || receipt.at > previous.verifiedAt) {
      proofs.set(current.ownerId, { capability: current.result.capability, verifiedAt: receipt.at, receipt: receipt.id });
    }
  }
  return proofs;
}

function directory(actor: Actor, request: Input) {
  const { capability } = request;
  const verified = verifiedCapabilities(actor);
  const members = actor.visible.map(row => ({
    memberId: row.memberId, nodeId: row.nodeId, name: row.name, kind: row.kind,
    available: ["online", "idle"].includes(row.presence.status),
    observedAt: row.presence.observedAt, declared: row.declared,
    verified: verified.has(row.memberId) ? [verified.get(row.memberId)!] : [],
  })).filter(m => capability === undefined || m.declared.includes(String(capability)) || m.verified.some(v => v.capability === capability));
  return json({ members });
}

function denied() {
  return json({ error: { code: "team_identity_required", message: "本机团队成员身份未核实" } }, 403);
}

function readMaterial(taskId: string, order: TeamAssignment, actor: Actor, value: unknown) {
  if (["cancelled", "completed", "rejected"].includes(order.status)) deny();
  const proposal = order.proposal;
  if (!proposal || !proposal.materials?.some(item => item.id === value)) deny();
  if (["proposed", "negotiating"].includes(order.status) && actor.memberId !== proposal.managerId) deny();
  const materialId = text(value, 64);
  return json({ materialId, text: loadMaterial(getTaskContext().store.checkpoints, materialSource(taskId, order), materialId) });
}

function revokeChildren(taskId: string, cause: TeamReceipt) {
  if (cause.action !== "cancel" && cause.action !== "handoff") return;
  const { store } = getTaskContext();
  for (const child of activeDescendants(store.findAll(), taskId, cause)) {
    store.update(child.id, state => {
      const assignment = state.assignment!;
      assignment.status = "cancelled";
      state.currentAction = "上级授权已撤销，保留原执行结果";
      state.status = "archived";
      (assignment.receipts ??= []).push({
        id: randomUUID(), requestId: randomUUID(), memberId: cause.memberId,
        action: "cancel", digest: cause.digest, at: cause.at, sourceReceipt: cause.id,
      });
    });
  }
}

function updateOrder(actor: Actor, request: Input) {
  const { store } = getTaskContext();
  const taskId = text(request.taskId, 64);
  const task = store.get(taskId);
  if (!task?.assignment) deny();
  authorize(task.assignment, actor, request);
  checkScope(actor, store, request);
  guardAncestors(task.assignment, store);
  if (request.action === "material") return readMaterial(taskId, task.assignment, actor, request.materialId);
  const result = receiptFor(task.assignment, actor, request);
  if (!result.duplicate) {
    if (request.action !== "cancel" && request.action !== "reject" && controlBlock(store.checkpoints, task)) {
      return json({ error: { code: "control_held", message: "本机控制已暂停任务" } }, 409);
    }
    store.update(taskId, state => {
      const order = state.assignment!;
      const currentAction = applyOrder(order, actor, request, result.receipt,
        () => verifyCopies(store.checkpoints, materialSource(taskId, order), order));
      if (!result.receipt.late) state.currentAction = currentAction;
      const tasks = store.findAll();
      checkResource(state, tasks, result.receipt.action);
      ensureSettled(tasks, taskId, result.receipt);
      if (request.action === "handoff") guardAncestors(order, store);
      if (order.status === "completed") { state.status = "completed"; state.phase = "done"; }
      if (order.status === "rejected" || order.status === "cancelled") state.status = "archived";
      if (request.action === "propose") {
        bindDelegation(state, store, request);
        order.proposal!.materials ??= saveMaterials(store.checkpoints, taskId, request.materials);
      }
    });
  }
  revokeChildren(taskId, result.receipt);
  if (result.receipt.late) return json({ taskId, ...result });
  return json({ taskId, assignment: task.assignment, ...result });
}

function dispatch(actor: Actor, request: Input) {
  try {
    if (request.action === "directory") return directory(actor, request);
    return updateOrder(actor, request);
  } catch (error) {
    if (!(error instanceof TeamError)) throw error;
    return json({ error: { code: error.code, message: "请核对当前任务状态、成员权限和请求" } }, error.status);
  }
}

async function verified(body: Input) {
  const { request, permit } = body;
  if (!object(request) || typeof permit !== "string" || !/^[a-f0-9]{64}$/.test(permit) || Object.keys(body).length !== 2) return;
  const actor = await authenticate(permit, request).catch(() => undefined);
  if (!actor?.memberId || !actor.nodeId || !actor.teamId) return;
  return { actor, request };
}

export async function teamRequest(body: Input): Promise<RouteResult> {
  const proof = await verified(body);
  return proof ? dispatch(proof.actor, proof.request) : denied();
}

/** 记忆只能沿用本人已接受的任务范围，复核人只读。 */
export async function verifyTeamMember(body: Input) {
  const proof = await verified(body);
  if (!proof) return;
  const { actor, request } = proof;
  if (typeof request.action !== "string" || !request.action.startsWith("memory.") || typeof request.taskId !== "string") return;
  const order = getTaskContext().store.get(request.taskId)?.assignment;
  if (!order?.execution || !["accepted", "executed", "delivered", "disputed", "approved"].includes(order.status)) return;
  try {
    authorize(order, actor);
    checkScope(actor, getTaskContext().store, request);
    guardAncestors(order, getTaskContext().store);
    return { teamId: actor.teamId, memberId: actor.memberId, canWrite: actor.memberId !== order.proposal?.reviewerId };
  } catch (error) {
    if (!(error instanceof TeamError)) throw error;
  }
}
