// 校验当前科研计划上的有界任务信任，未知范围不能降级成一次批准。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import type { TaskState } from "../task/types.js";
import { AuthorityError, type DataUse } from "./authority.js";
import { approvalScope, type ApprovalScope } from "./risk.js";
import { requiresJobApproval } from "./job-review.js";
import type { Plan, ResearchCheckpoint } from "./types.js";

export interface TrustRequest { digest: string; maxUses: number; expiresAt: string }

function validLimits(maxUses: unknown, expiresAt: unknown) {
  if (typeof maxUses !== "number" || !Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000) return false;
  if (typeof expiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(expiresAt)) return false;
  return Date.parse(expiresAt) > Date.now() && new Date(expiresAt).toISOString() === expiresAt;
}

function trustable(state: ResearchCheckpoint) {
  return !!state.authority && state.authority.level >= "L3" && !state.plan?.fileRetry && !state.plan?.pendingPublication
    && !requiresJobApproval(state);
}

export function validTrust(state: ResearchCheckpoint, input: unknown): input is TrustRequest {
  const scope = state.approvalScope;
  if (!scope || !input || typeof input !== "object" || Array.isArray(input)) return false;
  if (scope.risk >= "R3" || !trustable(state)) return false;
  const fields = input as Record<string, unknown>;
  return Object.keys(fields).length === 3 && fields.digest === scope.digest && validLimits(fields.maxUses, fields.expiresAt);
}

export interface TaskTrust {
  id: string;
  taskId: string;
  subject: string;
  purposes: DataUse[];
  scope: ApprovalScope;
  expiresAt: string;
  maxUses: number;
  used: number;
  jobId: string;
  revokedAt?: string;
}

export function saveApproval(state: ResearchCheckpoint, approved: boolean, request?: TrustRequest) {
  delete state.approvalId;
  if (!approved) return;
  state.authorizedPlan = JSON.stringify(state.plan);
  if (request) state.approvalScope!.requested = request;
}

function available(task: TaskState, grant: TaskTrust) {
  return !grant.revokedAt && grant.taskId === task.id && grant.subject === task.runtime?.agentId && grant.used < grant.maxUses
    && Date.parse(grant.expiresAt) > Date.now();
}

export async function matchingTrust(task: TaskState, plan: Plan) {
  const state = task.autonomy!;
  const grant = state.authority?.trust;
  if (!grant || !trustable(state) || !available(task, grant)) return false;
  const scope = await approvalScope(task, plan);
  return scope.digest === grant.scope.digest ? grant.id : false;
}

function consumeExisting(task: TaskState, state: ResearchCheckpoint, id: string, jobId: string) {
  const grant = state.authority?.trust;
  if (!grant || id !== grant.id || !available(task, grant)) throw new AuthorityError("任务信任已失效，请重新批准");
  state.authorizedPlan = JSON.stringify(state.plan);
  state.approvalScope = { ...grant.scope, planVersion: state.planVersion };
  grant.used += 1;
  grant.jobId = jobId;
}

/** 与作业身份一起提交，排队时和重启失效的单次确认都不会提前生效。 */
export function consumeTrust(task: TaskState, state: ResearchCheckpoint, jobId: string, existing?: string) {
  if (existing) return consumeExisting(task, state, existing, jobId);
  if (!state.authorizedPlan || !state.approvalScope?.requested) return;
  const { requested, ...scope } = state.approvalScope;
  if (!validTrust(state, requested)) throw new AuthorityError("任务信任已失效，请核对后重新批准");
  const policy = state.authority!;
  policy.trust = {
    id: randomUUID(), taskId: task.id, subject: task.runtime!.agentId, purposes: [...policy.uses],
    scope, maxUses: requested.maxUses, expiresAt: requested.expiresAt, used: 1, jobId,
  };
  delete state.approvalScope.requested;
}
