// 由可信宿主的当前成员范围校验正式委派，在任务原检查点内登记操作回执。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import type { TeamAssignment, TeamReceipt, TeamResult } from "./assignment.js";
import { closeForHandoff, discuss, requireSettledIssue } from "./team-discussion.js";
import { resourceOf } from "./team-resource.js";

import { assignee, conflict, currentExecution, currentOwner, deny, direct, invalid, manages, previousDelivery, text, type Actor, type Input } from "./team-policy.js";

function propose(order: TeamAssignment, actor: Actor, request: Input) {
  if (actor.access !== "editor" || !direct(actor, order.memberId)) deny();
  if (order.status !== "pending") conflict();
  const { cost, expiresAt } = request;
  if (typeof cost !== "number" || cost <= 0 || !Number.isFinite(cost)) invalid();
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) invalid();
  const reviewerId = reviewer(actor, order, request.reviewerId);
  order.proposal = {
    resource: resourceOf(request.resource),
    teamId: actor.teamId, managerId: actor.memberId, reviewerId, cost, expiresAt,
    purpose: text(request.purpose), requirement: text(request.requirement),
  };
  order.status = "proposed";
}

function reviewer(actor: Actor, order: TeamAssignment, value: unknown) {
  if (value === undefined) return;
  const id = text(value, 64);
  if (id === order.memberId || !direct(actor, id)) deny();
  return id;
}

export function receiptFor(order: TeamAssignment, actor: Actor, request: Input) {
  const requestId = text(request.requestId, 128);
  const action = text(request.action, 32);
  const digest = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const previous = order.receipts?.find(entry => entry.requestId === requestId);
  if (previous) {
    if (previous.digest !== digest || previous.memberId !== actor.memberId) conflict();
    return { receipt: previous, duplicate: true };
  }
  const late = previousDelivery(order, actor, request);
  if (late) {
    if (Object.keys(request).length !== 5) invalid();
    const recorded = order.receipts?.find(r => r.late && r.executionId === late.id && r.generation === late.generation);
    if (recorded) return { receipt: recorded, duplicate: true };
  }
  const receipt: TeamReceipt = {
    id: randomUUID(), requestId, memberId: actor.memberId, action, digest, at: new Date().toISOString(),
  };
  return { receipt, duplicate: false };
}

function negotiate(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (actor.memberId !== assignee(order)) deny();
  if (order.status !== "proposed" || !order.proposal) conflict();
  if ((order.receipts ?? []).filter(r => r.action === "negotiate").length > 3) conflict();
  const { cost } = request;
  if (typeof cost !== "number" || cost <= 0 || cost > order.proposal.cost) invalid();
  order.counter = { id: receipt.id, cost, reason: text(request.reason) };
  order.status = "negotiating";
  return "等待管理者确认协商条件";
}

function confirmCounter(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!manages(order, actor)) deny();
  if (order.status !== "negotiating" || !order.counter || !order.proposal || request.offerId !== order.counter.id) conflict();
  order.proposal.cost = order.counter.cost;
  order.proposal.revision = receipt.id;
  delete order.counter;
  order.status = "proposed";
  return "新条件已确认，等待本人接受";
}

function accept(order: TeamAssignment, actor: Actor, request: Input) {
  if (actor.memberId !== assignee(order)) deny();
  if (order.status !== "proposed" || !order.proposal) conflict();
  if (order.proposal.revision !== request.revision) conflict();
  order.execution ??= { id: randomUUID(), ownerId: actor.memberId, generation: 1 };
  order.status = "accepted";
}

function review(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  const current = currentExecution(order, request);
  if (actor.memberId !== order.proposal?.reviewerId || actor.memberId === current.ownerId) deny();
  if (order.status !== "delivered") conflict();
  const { decision } = request;
  if (decision !== "approve" && decision !== "reject") invalid();
  receipt.evidence = text(request.evidence);
  receipt.decision = decision;
  order.status = decision === "approve" ? "approved" : "disputed";
  return decision === "approve" ? "独立复核通过，等待接收" : "独立复核驳回，等待补证";
}

function receive(order: TeamAssignment, actor: Actor, request: Input) {
  currentExecution(order, request);
  if (!manages(order, actor)) deny();
  const reviewerId = order.proposal?.reviewerId;
  if (reviewerId && !direct(actor, reviewerId)) deny();
  if (order.status !== (reviewerId ? "approved" : "delivered")) conflict();
  order.status = "completed";
  return "已接收交付";
}

function reject(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (assignee(order) !== actor.memberId) deny();
  if (order.status !== "proposed" && order.status !== "negotiating") conflict();
  receipt.evidence = text(request.reason);
  order.status = "rejected";
  return "成员已拒绝委派";
}

function cancel(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!manages(order, actor, "cancel")) deny();
  if (["completed", "rejected", "cancelled"].includes(order.status)) conflict();
  receipt.evidence = text(request.reason);
  order.status = "cancelled";
  return "已取消，原执行结果留存";
}

function handoff(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!manages(order, actor, "handoff")) deny();
  if (order.status !== "accepted" && order.status !== "executed") conflict();
  const current = currentExecution(order, request);
  const next = text(request.nextMemberId, 64);
  if (!direct(actor, next) || next === order.proposal?.reviewerId || next === current.ownerId) deny();
  if (current.generation >= 4 || order.history?.some(old => old.ownerId === next)) conflict();
  receipt.evidence = text(request.reason);
  receipt.executionId = current.id;
  receipt.generation = current.generation;
  (order.history ??= []).push(current);
  closeForHandoff(order, receipt.id);
  order.execution = { id: current.id, ownerId: next, generation: current.generation + 1 };
  order.proposal!.revision = receipt.id;
  order.status = "proposed";
  return "原执行者已交接，等待新负责人接受";
}

export function applyOrder(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt, execute: () => TeamResult) {
  (order.receipts ??= []).push(receipt);
  if (request.action === "propose") {
    propose(order, actor, request);
    return "已提议，等待成员确认";
  }
  if (request.action === "accept") {
    accept(order, actor, request);
    return "已接受，等待执行者启动";
  }
  if (request.action === "negotiate") return negotiate(order, actor, request, receipt);
  if (request.action === "reject") return reject(order, actor, request, receipt);
  if (request.action === "cancel") return cancel(order, actor, request, receipt);
  if (request.action === "confirm") return confirmCounter(order, actor, request, receipt);
  if (request.action === "handoff") return handoff(order, actor, request, receipt);
  return perform(order, actor, request, receipt, execute);
}

function perform(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt, execute: () => TeamResult) {
  const previous = previousDelivery(order, actor, request);
  if (previous) {
    Object.assign(receipt, { late: true, executionId: previous.id, generation: previous.generation });
    return "旧代作业回执仅作证据";
  }
  requireSettledIssue(order, receipt.action);
  if (request.action === "execute") {
    const current = currentOwner(order, actor, request);
    if (order.status !== "accepted") conflict();
    current.result = execute();
    order.status = "executed";
    return "材料已实测，等待交付";
  }
  if (request.action === "deliver") {
    currentOwner(order, actor, request);
    if (order.status !== "executed") conflict();
    order.status = "delivered";
    return "已交付，等待核验";
  }
  if (request.action === "review") return review(order, actor, request, receipt);
  if (request.action === "receive") return receive(order, actor, request);
  return discuss(order, actor, request, receipt);
}
