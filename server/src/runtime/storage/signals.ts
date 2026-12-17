// 在同一运行时数据库登记已确认的外部信号，按来源版本去重。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { SignalTrigger } from "../signals.js";
import type { RuntimeCheckpoints } from "./checkpoints.js";

function schema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_signal (
    seq INTEGER PRIMARY KEY, stream TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
    event_id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL,
    receipt TEXT NOT NULL, UNIQUE(stream,name,version)
  );
  CREATE TABLE IF NOT EXISTS runtime_signal_claim (
    event_id TEXT NOT NULL REFERENCES runtime_signal(event_id), group_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES runtime_task(id), PRIMARY KEY(event_id, group_id)
  )`);
}

interface Receipt {
  eventId: string;
  value?: number;
  version: number;
  name: string;
  status: "received" | "rejected" | "expired";
  reason?: string;
  source: "local";
  rootId: string;
  hops: number;
  causeId?: string;
  expiresAt?: string;
}

interface Fact {
  name: string;
  value?: number;
  version: number;
  expiresAt?: string;
  causeId?: string;
}

function lineage(db: DatabaseSync, scope: string, fact: Fact, receipt: Receipt) {
  if (!fact.causeId || receipt.status === "rejected") return;
  const row = db.prepare("SELECT receipt FROM runtime_signal WHERE stream=? AND event_id=? AND status='received' AND expires>?")
    .get(scope, fact.causeId, Date.now());
  if (!row) return "invalid_cause";
  const parent: Receipt = JSON.parse(String(row.receipt));
  receipt.causeId = parent.eventId;
  receipt.rootId = parent.rootId;
  receipt.hops = parent.hops + 1;
  if (parent.name === fact.name) return "echo";
  if (parent.hops >= 8) return "hop_limit";
}

function disposition(db: DatabaseSync, scope: string, name: string, version: number, expired: boolean) {
  if (expired) return { status: "expired", reason: "expired" } as const;
  // 过期事实仍阻止旧版本回放。被拒绝的因果链只留作审计，不能推进有效版本。
  const prev = db.prepare(`SELECT MAX(version) AS latest FROM runtime_signal WHERE stream=? AND name=?
    AND status IN ('received','expired')`).get(scope, name);
  if (Number(prev?.latest) > version) return { status: "rejected", reason: "old_version" } as const;
  return { status: "received" } as const;
}

export function receiveSignal(store: RuntimeCheckpoints, scope: string, fact: Fact) {
  const { name, version, expiresAt } = fact;
  return store.transaction(db => {
    schema(db);
    const row = db.prepare("SELECT receipt FROM runtime_signal WHERE stream=? AND name=? AND version=?")
      .get(scope, name, version);
    if (row) {
      const saved: Receipt = JSON.parse(String(row.receipt));
      if (saved.value !== fact.value || saved.causeId !== fact.causeId || saved.expiresAt !== expiresAt) return;
      return { ...saved, duplicate: true };
    }
    const eventId = randomUUID();
    const now = Date.now();
    const expires = expiresAt ? Date.parse(expiresAt) : now + 86_400_000;
    const receipt: Receipt = {
      eventId, version, name, value: fact.value, causeId: fact.causeId, expiresAt, source: "local", rootId: eventId, hops: 0,
      ...disposition(db, scope, name, version, expires <= now),
    };
    const reason = lineage(db, scope, fact, receipt);
    if (reason) Object.assign(receipt, { status: "rejected", reason });
    db.prepare(`INSERT INTO runtime_signal(stream,name,version,event_id,at,expires,status,receipt)
      VALUES(?,?,?,?,?,?,?,?)`).run(scope, name, version, eventId, now, expires, receipt.status, JSON.stringify(receipt));
    return { ...receipt, duplicate: false };
  });
}

function selection(policy: SignalTrigger["policy"]) {
  if (policy?.kind === "accumulate") return { order: "DESC", limit: 128, minimum: Number.MIN_VALUE };
  const order = policy?.kind === "latest" || policy?.kind === "debounce" ? "DESC" : "ASC";
  const limit = policy?.kind === "batch" ? policy.count : 1;
  const minimum = policy?.kind === "threshold" ? policy.minimum : null;
  return { order, limit, minimum };
}

function candidateRows(db: DatabaseSync, scope: string, trigger: SignalTrigger, taskId: string) {
  const before = trigger.deadline ? Date.parse(trigger.deadline) : Number.MAX_SAFE_INTEGER;
  const { policy } = trigger;
  const { order, limit, minimum } = selection(policy);
  const query = db.prepare(`SELECT seq,event_id,at,json_extract(receipt,'$.value') AS value FROM runtime_signal AS signal
    WHERE stream=? AND name=? AND seq>? AND version>? AND at<? AND expires>? AND status='received'
    AND (? IS NULL OR json_extract(receipt,'$.value') >= ?)
    AND NOT EXISTS (SELECT 1 FROM runtime_signal_claim
      WHERE event_id=signal.event_id AND group_id=? AND task_id<>?)
    ORDER BY seq ${order} LIMIT ?`);
  const now = Date.now();
  return (name: string, after: number) =>
    query.all(scope, name, after, policy?.afterVersion ?? 0, before, now, minimum, minimum, trigger.group ?? "", taskId, limit);
}

function combined(find: ReturnType<typeof candidateRows>, trigger: SignalTrigger) {
  const matched: { seq: number; id: string }[] = [];
  let after = 0;
  for (const name of trigger.names) {
    const [row] = find(name, after);
    if (!row && trigger.match !== "any") return [];
    if (!row) continue;
    matched.push({ seq: Number(row.seq), id: String(row.event_id) });
    if (trigger.match === "sequence") after = Number(row.seq);
  }
  if (trigger.match === "any") return matched.sort((a, b) => a.seq - b.seq).slice(0, 1).map(item => item.id);
  return matched.map(item => item.id);
}

function accumulate(rows: Record<string, SQLOutputValue>[], minimum: number) {
  const ids: string[] = [];
  let sum = 0;
  for (const row of rows.reverse()) {
    sum += Number(row.value);
    ids.push(String(row.event_id));
    if (sum >= minimum) return ids;
  }
  return [];
}

function matching(db: DatabaseSync, scope: string, trigger: SignalTrigger, taskId: string) {
  const find = candidateRows(db, scope, trigger, taskId);
  const { policy, deadline } = trigger;
  if (!policy) return combined(find, trigger);
  const rows = find(trigger.names[0], 0);
  if (!rows.length) return [];
  if (policy.kind === "accumulate") return accumulate(rows, policy.minimum);
  if (policy.kind === "batch" && rows.length < policy.count) return [];
  if (policy.kind === "debounce") {
    const ready = Number(rows[0].at) + policy.quietMs;
    if (deadline && ready >= Date.parse(deadline)) return [];
    if (ready > Date.now()) return ready;
  }
  return rows.map(row => String(row.event_id));
}

/** 组合到齐才一起领取，崩溃后原任务可续领，其他竞争者只能等待新版本。 */
export function activeSignals(store: RuntimeCheckpoints, scope: string, trigger: SignalTrigger, taskId: string) {
  return store.transaction(db => {
    schema(db);
    const ids = matching(db, scope, trigger, taskId);
    if (typeof ids === "number") return ids;
    if (trigger.group && ids.length) {
      const claim = db.prepare("INSERT OR IGNORE INTO runtime_signal_claim(event_id,group_id,task_id) VALUES(?,?,?)");
      for (const id of ids) claim.run(id, trigger.group, taskId);
    }
    return ids;
  });
}
