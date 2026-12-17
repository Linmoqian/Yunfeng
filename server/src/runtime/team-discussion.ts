// 独立否决后保留异步议题的争议证据，结论仅触发复核，不代表通过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamAssignment, TeamReceipt } from "./assignment.js";
import { conflict, currentExecution, deny, invalid, manages, text, type Actor, type Input } from "./team-policy.js";

function deadline(value: unknown, until: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= Date.now() || value > until) invalid();
  return value;
}

function openIssue(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!manages(order, actor)) deny();
  const terms = order.proposal!;
  if (order.issue || !terms.reviewerId) conflict();
  const { materialIds } = request;
  const allowed = new Set(terms.materials?.map(item => item.id));
  if (!Array.isArray(materialIds) || !materialIds.length || materialIds.length > 8 || materialIds.some(id => !allowed.has(id))) deny();
  order.issue = {
    id: receipt.id, topic: text(request.topic), materialIds, notes: [],
    participants: [actor.memberId, order.execution!.ownerId, terms.reviewerId],
    deadline: deadline(request.deadline, terms.expiresAt),
  };
  return "分歧待补证";
}

function conclude(order: TeamAssignment, actor: Actor, request: Input) {
  if (!manages(order, actor)) deny();
  const issue = order.issue!;
  const authors = new Set(issue.notes.map(entry => entry.memberId));
  if (!authors.has(order.execution!.ownerId) || !authors.has(order.proposal!.reviewerId!)) conflict();
  const responsibleId = text(request.responsibleId, 64);
  if (!issue.participants.includes(responsibleId)) deny();
  issue.responsibleId = responsibleId;
  issue.conclusion = text(request.conclusion);
  issue.deadline = deadline(request.deadline, order.proposal!.expiresAt);
  order.status = "delivered";
  return "已记录分歧结论，等待独立复核";
}

export function discuss(order: TeamAssignment, actor: Actor, request: Input, receipt: TeamReceipt) {
  if (!["openIssue", "comment", "conclude"].includes(receipt.action)) invalid();
  currentExecution(order, request);
  if (order.status !== "disputed") conflict();
  if (receipt.action === "openIssue") return openIssue(order, actor, request, receipt);
  const issue = order.issue;
  if (!issue || issue.id !== request.issueId || issue.conclusion || issue.deadline <= Date.now()) conflict();
  if (receipt.action === "conclude") return conclude(order, actor, request);
  if (issue.notes.length >= 12) conflict();
  issue.notes.push({ memberId: actor.memberId, at: receipt.at, position: text(request.position), evidence: text(request.evidence) });
  return "已记录异议与证据，等待结论";
}
