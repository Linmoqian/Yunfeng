// 将已登记的科研尝试换算成预留、已回报和待核对用量。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { Activity } from "./activity.js";
import { activeTime, activeUsage, fileReceipts, written, writeUsage, type JobCharge, type Measurement } from "./budget-meter.js";
import { budgetWindow, parsePeriod, type BudgetPeriod } from "./budget-window.js";

export class BudgetBlocked extends Error {}

export const countKeys = ["requests", "tokens", "experiments", "retries", "concurrency", "activeMs", "writeBytes"] as const;
export type CountKey = typeof countKeys[number];

export type BudgetField = CountKey | "decisionBudget" | "maxCycles";
export interface BudgetProposal {
  scope?: "global" | "agent";
  agentId?: string;
  scopeVersion?: number;
  field: BudgetField;
  requestId: string;
  approvalVersion: number;
  from: number;
  to: number;
  previousVersion: number;
}

export interface BudgetPolicy extends Partial<Record<CountKey, number>> {
  period?: BudgetPeriod;
  deadline?: string;
  money?: { mode: "strict"; currency: "CNY" | "USD"; limit: number };
  pending?: BudgetProposal;
  changes?: { from: number; to: number; previousVersion: number; occurredAt: string; field?: BudgetField; requestId?: string }[];
}

interface ModelCharge extends Activity {
  tokenCeiling?: number;
  usage?: { totalTokens: number };
}

interface ChargeEntry {
  writeBytes?: Measurement;
  activeMs: ReturnType<typeof activeTime>;
  attemptId: string;
  activityId: string;
  kind: "model" | "job";
  startedAt: string;
  status: "reserved" | "settled" | "unknown";
  basis: "reported" | "ceiling" | "unbounded" | "job";
  tokens: number;
  retry: boolean;
}

export interface BudgetSource {
  id: string;
  autonomy?: {
    phase?: string;
    budget?: BudgetPolicy;
    decision?: { budget: { spent: number; limit: number } };
    modelActivities?: readonly ModelCharge[];
    jobActivities?: readonly JobCharge[];
  };
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function strictMoney(value: unknown): NonNullable<BudgetPolicy["money"]> {
  if (!record(value) || Object.keys(value).length !== 3) throw new BudgetBlocked("金额预算格式无效");
  const { mode, currency, limit } = value;
  if (mode !== "strict" || (currency !== "CNY" && currency !== "USD")
    || typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) throw new BudgetBlocked("金额预算限制无效");
  return { mode, currency, limit };
}

export function countKey(key: string): key is CountKey {
  return countKeys.some(value => key === value);
}

function deadline(value: unknown) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new BudgetBlocked("截止时间无效");
  const iso = new Date(value).toISOString();
  if (iso !== value && iso.replace(".000Z", "Z") !== value) throw new BudgetBlocked("截止时间须为 UTC 时间");
  return iso;
}

function applyLimit(limits: BudgetPolicy, key: string, limit: unknown) {
  if (key === "deadline") {
    limits.deadline = deadline(limit);
    return;
  }
  if (key === "period" && record(limit)) {
    limits.period = parsePeriod(limit);
    if (!limits.period) throw new BudgetBlocked("预算周期或时区无效");
    return;
  }
  if (key === "money") {
    limits.money = strictMoney(limit);
    return;
  }
  if (!countKey(key) || (limit !== 0 && !positive(limit))) throw new BudgetBlocked("预算限制无效");
  limits[key] = limit;
}

export function parseBudget(value: unknown): BudgetPolicy | undefined {
  if (value === undefined) return;
  if (!record(value)) throw new BudgetBlocked("预算格式无效");
  const limits: BudgetPolicy = {};
  for (const [key, limit] of Object.entries(value)) applyLimit(limits, key, limit);
  return limits;
}

function modelEntry(row: ModelCharge): ChargeEntry {
  const { attemptId, activityId, startedAt } = row;
  const reported = row.usage?.totalTokens;
  const status = row.status === "running" ? "reserved" : positive(reported) ? "settled" : "unknown";
  const basis = positive(reported) ? "reported" : positive(row.tokenCeiling) ? "ceiling" : "unbounded";
  const tokens = positive(reported) ? reported : row.tokenCeiling ?? 0;
  return { attemptId, activityId, kind: "model", startedAt, status, basis, tokens, retry: row.attempt > 1, activeMs: activeTime(row) };
}

function jobEntry(row: JobCharge, files: ReadonlyMap<string, JobCharge>): ChargeEntry {
  const { attemptId, activityId, startedAt } = row;
  const status = row.status === "running" ? "reserved" : row.status === "unknown" ? "unknown" : "settled";
  return { attemptId, activityId, kind: "job", startedAt, status, basis: "job", tokens: 0,
    retry: !!row.retryOf, activeMs: activeTime(row), writeBytes: written(row, files) };
}

function counter(entries: ChargeEntry[], field: CountKey, limit?: number) {
  let used = 0, reserved = 0, unknown = 0;
  for (const row of entries) {
    const amount = field === "tokens" ? row.tokens : 1;
    if (row.status === "reserved") reserved += amount;
    else if (row.status === "settled") used += amount;
    else unknown += amount;
  }
  const remaining = limit === undefined ? undefined : Math.max(0, limit - used - reserved - unknown);
  return { limit, used, reserved, unknown, remaining };
}

/** 按唯一尝试身份汇总，重放同一回执不会累加开销。 */
export function budgetSummary(state: BudgetSource) {
  const source = state.autonomy;
  const attempts = new Map(source?.modelActivities?.map(row => [row.attemptId, modelEntry(row)]));
  const jobs = source?.jobActivities ?? [];
  const files = fileReceipts(jobs);
  for (const action of jobs) {
    if (action.kind === "job") attempts.set(action.attemptId, jobEntry(action, files));
  }
  const entries = [...attempts.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const original = source?.decision?.budget;
  const decision = original && {
    ...original, basis: "estimate", remaining: Math.max(0, Number((original.limit - original.spent).toFixed(6))),
  };
  const charges = counters(entries, source?.budget);
  return { taskId: state.id, decision, changes: source?.budget?.changes ?? [], ...charges };
}

export function counters(entries: ChargeEntry[], limits?: BudgetPolicy) {
  const { current, window } = budgetWindow(entries, limits?.period);
  const models = current.filter(row => row.kind === "model");
  const requests = counter(models, "requests", limits?.requests);
  const tokens = counter(models, "tokens", limits?.tokens);
  const activeMs = activeUsage(current, limits?.activeMs);
  const writeBytes = writeUsage(entries, current, limits?.writeBytes);
  const concurrency = counter(current.filter(row => row.status === "reserved"), "concurrency", limits?.concurrency);
  const retries = counter(current.filter(row => row.retry), "retries", limits?.retries);
  const experiments = counter(current.filter(row => row.kind === "job"), "experiments", limits?.experiments);
  const unknownAttempts = entries.filter(row => row.kind === "model" && row.status !== "reserved").length;
  const money = limits?.money
    ? { ...limits.money, status: "no_verified_ceiling", unknownAttempts }
    : { mode: "usage", status: unknownAttempts ? "unknown" : "none", unknownAttempts };
  return { requests, tokens, money, activeMs, writeBytes, experiments, retries, concurrency, window, entries, deadline: limits?.deadline };
}

function exceeded(value: ReturnType<typeof counter>) {
  return value.limit !== undefined && value.used + value.reserved + value.unknown > value.limit;
}

function checkCounters(summary: ReturnType<typeof counters>) {
  if (summary.writeBytes.limit !== undefined && summary.writeBytes.unboundedAttempts) {
    throw new BudgetBlocked("写入量没有可信上界，无法按预算预留");
  }
  if (exceeded(summary.writeBytes)) throw new BudgetBlocked("写入字节超过预算，已暂停");
  if (exceeded(summary.activeMs)) throw new BudgetBlocked("活跃时长超过预算，已暂停");
  if (exceeded(summary.concurrency)) throw new BudgetBlocked("并发数超过预算，已暂停");
  if (exceeded(summary.retries)) throw new BudgetBlocked("重试次数超过预算，已暂停");
  if (exceeded(summary.experiments)) throw new BudgetBlocked("实验次数超过预算，已暂停");
  if (exceeded(summary.requests)) throw new BudgetBlocked("模型请求次数超过预算，已暂停");
}

/** 仅在登记新尝试时执行限额检查，已发生的消耗仍需如实保存。 */
export function checkReservation(summary: ReturnType<typeof counters>) {
  if (summary.deadline && Date.now() >= Date.parse(summary.deadline)) throw new BudgetBlocked("预算截止时间已到，已暂停");
  if (summary.money.mode === "strict") throw new BudgetBlocked("严格金额模式缺少可信价格上界，已暂停");
  checkCounters(summary);
  const unbounded = summary.entries.some(row => row.basis === "unbounded");
  if (summary.tokens.limit !== undefined && (unbounded || exceeded(summary.tokens))) {
    throw new BudgetBlocked("模型令牌无法按预算预留，已暂停");
  }
}
