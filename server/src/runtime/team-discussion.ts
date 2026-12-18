// 会议范围取自已接受的派工，争议结论仅触发复核，不代表通过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamAssignment, TeamReceipt } from "./assignment.js";
import { conflict, currentExecution, deny, invalid, manages, text, type Actor, type Input } from "./team-policy.js";

function deadline(value: unknown, until: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= Date.now() || value > until) invalid();
  return value;
}

function references(order: TeamAssignment, ids: unknown): string[] {
  const allowed = new Set(order.proposal?.materials?.map(item => item.id));
  if (!Array.isArray(ids) || !ids.length || ids.length > 8 || new Set(ids).size !== ids.length) deny();
  if (ids.some(id => typeof id !== "string" || !allowed.has(id))) deny();
  return ids;
}

export function closeForHandoff(order: TeamAssignment, receiptId: string) {
  if (!order.issue) return;
  if (!order.issue.conclusion) order.issue.supersededBy = receiptId;
  (order.previousIssues ??= []).push(order.issue);
  delete order.issue;
}

function nextRound(order: TeamAssignment, actor: Actor) {
  if ((order.previousIssues?.length ?? 0) >= 4) conflict();
  if (!order.issue) return;
  const { conclusion, escalation } = order.issue;
  if (!conclusion && !(escalation && manages(order, actor))) conflict();
  if ((order.previousIssues?.length ?? 0) >= 3) conflict();
  (order.previousIssues ??= []).push(order.issue);
}

function openIssue(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  const terms = order.proposal!;
  nextRound(order, actor);
  const dispute = order.status === "disputed";
  if (dispute && !manages(order, actor)) deny();
  const participants = [terms.managerId, order.execution!.ownerId];
  if (terms.reviewerId) participants.push(terms.reviewerId);
  if (!participants.includes(actor.memberId)) deny();
  order.issue = {
    id: receipt.id, kind: dispute ? "dispute" : "meeting", topic: text(request.topic),
    participants, materialIds: references(order, request.materialIds), notes: [],
    deadline: deadline(request.deadline, terms.expiresAt),
  };
  return dispute ? "分歧待补证" : "等待参与者核对会议议题";
}

export function requireSettledIssue(order: TeamAssignment, action: string) {
  if (order.issue && !order.issue.conclusion && ["execute", "deliver", "receive", "review"].includes(action)) conflict();
}

function conclude(order: TeamAssignment, actor: Actor, request: Input) {
  if (!manages(order, actor)) deny();
  const issue = order.issue!;
  const authors = new Set(issue.notes.map(entry => entry.memberId));
  if (!authors.has(order.execution!.ownerId)) conflict();
  if (order.status === "disputed" && !authors.has(order.proposal!.reviewerId!)) conflict();
  const responsibleId = text(request.responsibleId, 64);
  if (!issue.participants.includes(responsibleId)) deny();
  issue.responsibleId = responsibleId;
  issue.conclusion = text(request.conclusion);
  issue.deadline = deadline(request.deadline, order.proposal!.expiresAt);
  if (order.status !== "disputed") return "会议结论已记录，等待责任人确认后续动作";
  order.status = "delivered";
  return "已记录分歧结论，等待独立复核";
}

function pending(order: TeamAssignment, actor: Actor, request: Input) {
  const issue = order.issue;
  if (!issue || issue.id !== request.issueId || issue.conclusion || issue.escalation) conflict();
  if (!issue.participants.includes(actor.memberId)) deny();
  return issue;
}

export function discuss(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!["openIssue", "comment", "conclude", "escalate"].includes(receipt.action)) invalid();
  currentExecution(order, request);
  if (!["accepted", "executed", "delivered", "disputed"].includes(order.status)) conflict();
  if (receipt.action === "openIssue") return openIssue(order, actor, request, receipt);
  const issue = pending(order, actor, request);
  if (receipt.action === "escalate") {
    issue.escalation = { reason: text(request.reason), by: actor.memberId, to: order.proposal!.managerId, at: receipt.at };
    return "议题已交授权管理者裁定，等待重新核验或取消";
  }
  if (issue.deadline <= Date.now()) conflict();
  if (receipt.action === "conclude") return conclude(order, actor, request);
  if (issue.notes.length >= 12) conflict();
  issue.notes.push({ memberId: actor.memberId, at: receipt.at, position: text(request.position), evidence: text(request.evidence) });
  return "已记录异议与证据，等待结论";
}
