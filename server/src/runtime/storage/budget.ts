// 随任务检查点保存预算汇总，跨任务共享限额也在同一短事务内核对。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DatabaseSync } from "node:sqlite";
import type { RuntimeProgress } from "../progress.js";
import { budgetSummary, checkReservation, counters, countKey, countKeys, parseBudget, type BudgetPolicy, type BudgetProposal, type BudgetSource } from "../budget.js";

interface Transactions {
  transaction<T>(write: (db: DatabaseSync) => T): T;
}

type Source = BudgetSource & { runtime?: RuntimeProgress };
type Summary = ReturnType<typeof budgetSummary>;

function ensureSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_budget (
      task_id TEXT PRIMARY KEY REFERENCES runtime_task(id), agent_id TEXT NOT NULL, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_budget_limit (
      scope TEXT PRIMARY KEY, version INTEGER NOT NULL, limits TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_budget_change (
      scope TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(scope,version))`);
}

// 数据目录仅有一个写者。未启用共享预算时，避免每次保存检查点都查询限额。
const sharedFiles = new Map<string, Set<string>>();
function configured(db: DatabaseSync) {
  const file = db.location();
  const known = file && sharedFiles.get(file);
  if (known) return known;
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='runtime_budget_limit'").get();
  const rows = table ? db.prepare("SELECT scope FROM runtime_budget_limit").all() : [];
  const scopes = new Set(rows.map(row => String(row.scope)));
  if (file) sharedFiles.set(file, scopes);
  return scopes;
}

function save(db: DatabaseSync, agentId: string, summary: Summary) {
  db.prepare(`INSERT INTO runtime_budget(task_id,agent_id,summary) VALUES(?,?,?)
    ON CONFLICT(task_id) DO UPDATE SET summary=excluded.summary WHERE summary<>excluded.summary`)
    .run(summary.taskId, agentId, JSON.stringify(summary));
}

function readLimits(db: DatabaseSync, scope: string) {
  const row = db.prepare("SELECT version,limits FROM runtime_budget_limit WHERE scope=?").get(scope);
  if (!row) return;
  const limits = parseBudget(JSON.parse(String(row.limits)));
  if (!limits) throw Error("共享预算记录不可用");
  return { scope, version: Number(row.version), limits };
}

function aggregate(db: DatabaseSync, scope: string, limits: BudgetPolicy) {
  const rows = scope === "global" ? db.prepare("SELECT summary FROM runtime_budget").all()
    : db.prepare("SELECT summary FROM runtime_budget WHERE agent_id=?").all(scope);
  const entries = rows.flatMap(row => {
    const summary: Summary = JSON.parse(String(row.summary));
    return summary.entries;
  });
  return counters(entries, limits);
}

function displayUsage(db: DatabaseSync, scope: string, limits: BudgetPolicy) {
  const { entries: _private, ...usage } = aggregate(db, scope, limits);
  const target = scope === "global" ? { scope } : { scope: "agent", agentId: scope };
  return { ...target, ...usage };
}

/** 只投影作用于该任务的额度。不向任务账页传递同主体其他任务的身份和变更明细。 */
export function applicableLimits(store: Transactions, agentId: string) {
  return store.transaction(db => {
    const known = configured(db);
    return ["global", agentId].filter(key => known.has(key)).flatMap(key => {
      const config = readLimits(db, key);
      return config ? [{ version: config.version, ...displayUsage(db, key, config.limits) }] : [];
    });
  });
}

function publicLimits(db: DatabaseSync, scope: string) {
  const config = readLimits(db, scope);
  if (!config) return;
  const rows = db.prepare("SELECT payload FROM runtime_budget_change WHERE scope=? ORDER BY version").all(scope);
  const changes = rows.flatMap(row => JSON.parse(String(row.payload)));
  return { ...config, ...displayUsage(db, scope, config.limits), changes };
}

function newReservation(db: DatabaseSync, summary: Summary) {
  if (!summary.requests.reserved && !summary.experiments.reserved) return false;
  const previous = db.prepare("SELECT json_array_length(summary,'$.entries') AS attempts FROM runtime_budget WHERE task_id=?")
    .get(summary.taskId);
  return summary.entries.length > Number(previous?.attempts ?? 0);
}

function checkScopes(db: DatabaseSync, agentId: string, scopes: ReadonlySet<string>) {
  for (const key of ["global", agentId]) {
    if (!scopes.has(key)) continue;
    const limit = readLimits(db, key);
    if (limit) checkReservation(aggregate(db, key, limit.limits));
  }
}

/** 与活动、检查点和事件一起提交，任一共享限额不允许时整笔回滚。 */
export function persistBudget(db: DatabaseSync, state: BudgetSource, runtime: RuntimeProgress) {
  if (!state.autonomy || runtime.business !== "research") return;
  const scopes = configured(db);
  if (!state.autonomy.budget && !scopes.has("global") && !scopes.has(runtime.agentId)) return;
  ensureSchema(db);
  const summary = budgetSummary(state);
  const check = newReservation(db, summary);
  if (check) checkReservation(summary);
  save(db, runtime.agentId, summary);
  if (check) checkScopes(db, runtime.agentId, scopes);
}

export function readBudget(store: Transactions, source: BudgetSource): Summary {
  if (!source.autonomy?.budget) return budgetSummary(source);
  return store.transaction(db => {
    const row = db.prepare("SELECT summary FROM runtime_budget WHERE task_id=?").get(source.id);
    if (!row) throw Error("预算记录不可用");
    const saved: Summary = JSON.parse(String(row.summary));
    return { ...saved, ...counters(saved.entries, source.autonomy?.budget) };
  });
}

export function sharedPolicy(store: Transactions, scope: string) {
  return store.transaction(db => {
    ensureSchema(db);
    return readLimits(db, scope);
  });
}

export function listLimits(store: Transactions) {
  return store.transaction(db => {
    ensureSchema(db);
    const rows = db.prepare("SELECT scope FROM runtime_budget_limit ORDER BY scope").all();
    return { scopes: rows.map(row => publicLimits(db, String(row.scope))) };
  });
}

function restricted(previous: BudgetPolicy, update: BudgetPolicy) {
  if (previous.deadline && update.deadline && update.deadline > previous.deadline) return false;
  if (update.period && JSON.stringify(update.period) !== JSON.stringify(previous.period)) return false;
  return countKeys.every(key => (update[key] ?? 0) <= (previous[key] ?? Infinity));
}

function includeHistory(db: DatabaseSync, sources: Source[], scope: string) {
  for (const source of sources) {
    if (source.runtime?.business !== "research") continue;
    const { agentId } = source.runtime;
    if (scope === "global" || scope === agentId) save(db, agentId, budgetSummary(source));
  }
}

function revise(db: DatabaseSync, scope: string, previous: ReturnType<typeof readLimits>, update: BudgetPolicy, requestId?: string) {
  const limits = { ...previous?.limits, ...update };
  const previousVersion = previous?.version ?? 0;
  const occurredAt = new Date().toISOString();
  const changes = Object.entries(update).map(([field, to]) => ({
    field, from: previous?.limits[field as keyof BudgetPolicy] ?? null, to, requestId, previousVersion, occurredAt,
  }));
  db.prepare(`INSERT INTO runtime_budget_limit VALUES(?,?,?)
    ON CONFLICT(scope) DO UPDATE SET version=excluded.version,limits=excluded.limits`)
    .run(scope, previousVersion + 1, JSON.stringify(limits));
  db.prepare("INSERT INTO runtime_budget_change VALUES(?,?,?)")
    .run(scope, previousVersion + 1, JSON.stringify(changes));
  configured(db).add(scope);
}

/** 批准时再核对共享版本，原始用量和在途预留均不改写。 */
export function grantShared(store: Transactions, scope: string, proposal: BudgetProposal) {
  return store.transaction(db => {
    const current = readLimits(db, scope);
    const { scopeVersion, field, from, to, requestId } = proposal;
    if (!current || current.version !== scopeVersion || !countKey(field)) return false;
    if (current.limits[field] !== from || to <= from) return false;
    revise(db, scope, current, { [field]: to }, requestId);
    return true;
  });
}

/** 首次启用前补计已有活动，重复配置不能使已消费或待核对用量归零。 */
export function setLimits(
  store: Transactions, sources: Source[], scope: string, expectedVersion: number, update: BudgetPolicy,
) {
  return store.transaction(db => {
    ensureSchema(db);
    const previous = readLimits(db, scope);
    if (expectedVersion !== (previous?.version ?? 0) || (previous && !restricted(previous.limits, update))) return;
    if (!previous) includeHistory(db, sources, scope);
    revise(db, scope, previous, update);
    return publicLimits(db, scope);
  });
}
