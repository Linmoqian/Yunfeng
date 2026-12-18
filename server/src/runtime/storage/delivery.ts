// 从已提交的任务检查点按消费者领取公开进度，不复制模型和工具输出。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import { currentGeneration } from "./owner.js";

const leaseDurationMs = 30_000;
const attemptLimit = 3;
const consumerLimit = 32;

function nextEvent(db: DatabaseSync, taskId: string, after: number) {
  return db.prepare(`SELECT task_id AS taskId, seq, json_extract(payload,'$.id') AS id,
    json_extract(payload,'$.type') AS type, json_extract(payload,'$.data.business') AS source,
    json_extract(payload,'$.occurredAt') AS occurredAt, json_extract(payload,'$.data.agentId') AS agentId,
    json_extract(payload,'$.data.goalId') AS goalId, json_extract(payload,'$.data.workflowId') AS workflowId,
    json_extract(payload,'$.data.runId') AS runId, json_extract(payload,'$.data.generation') AS generation,
    json_extract(payload,'$.data.version') AS version, json_extract(payload,'$.data.desired') AS desired,
    json_extract(payload,'$.data.actual') AS actual
    FROM runtime_event WHERE task_id=? AND seq>? AND json_extract(payload,'$.type')='runtime_checkpoint'
    ORDER BY seq LIMIT 1`).get(taskId, after);
}

type Receipt = { action: "ack" | "fail"; consumer: string; eventId: string; claimId: string };
type Replay = { action: "replay"; consumer: string; eventId: string; cycle: number };
export type DeliveryCommand = { action: "list" } | { action: "subscribe" | "claim"; consumer: string } | Receipt | Replay;

export class DeliveryConflict extends Error {
  constructor(readonly code: "stale_delivery" | "consumer_limit" | "consumer_not_found") {
    super(code);
  }
}

interface Subscriber {
  consumer: string;
  acknowledgedThrough: number;
  attempt: number;
  cycle: number;
  claimId?: string;
  leaseUntil?: number;
  retryAt?: number;
  lastClaim?: string;
  lastId?: string;
}

function subscription(row: Record<string, unknown>): Subscriber {
  const active = row.claim_generation === currentGeneration() && Number(row.lease_until) > Date.now();
  return {
    consumer: String(row.consumer), acknowledgedThrough: Number(row.through_seq),
    attempt: Number(row.attempt), cycle: Number(row.cycle), retryAt: Number(row.retry_at) || undefined,
    claimId: active ? String(row.claim_id) : undefined,
    leaseUntil: active ? Number(row.lease_until) : undefined,
    lastClaim: row.last_claim ? String(row.last_claim) : undefined,
    lastId: row.last_id ? String(row.last_id) : undefined,
  };
}

function phase(row: Subscriber, event: ReturnType<typeof nextEvent>) {
  if (!event) return "idle";
  if (row.claimId) return "processing";
  if (row.attempt >= attemptLimit) return "dead";
  if (row.retryAt && row.retryAt > Date.now()) return "deferred";
  return "pending";
}

function publicState(row: Subscriber, event: ReturnType<typeof nextEvent>) {
  const { consumer, acknowledgedThrough, attempt, leaseUntil } = row;
  const status = phase(row, event);
  const reason = attempt && !row.claimId ? row.retryAt ? "consumer_failed" : "lease_expired" : undefined;
  const retryAt = status === "deferred" ? row.retryAt : undefined;
  return { consumer, acknowledgedThrough, status, attempt, cycle: row.cycle, leaseUntil, eventId: event?.id, reason, retryAt };
}

function list(db: DatabaseSync, taskId: string) {
  const consumers = db.prepare("SELECT * FROM runtime_consumer WHERE task_id=? ORDER BY consumer").all(taskId);
  return { taskId, subscriptions: consumers.map(subscription).map(row =>
    publicState(row, nextEvent(db, taskId, row.acknowledgedThrough))) };
}

function settle(db: DatabaseSync, taskId: string, row: Subscriber, request: Receipt) {
  const event = nextEvent(db, taskId, row.acknowledgedThrough);
  if (request.action === "ack" && request.eventId === row.lastId && request.claimId === row.lastClaim) {
    return { ...publicState(row, event), duplicate: true };
  }
  if (!event || event.id !== request.eventId || row.claimId !== request.claimId) {
    throw new DeliveryConflict("stale_delivery");
  }
  if (request.action === "fail") {
    const retryAt = Date.now() + 500 * 2 ** (row.attempt - 1);
    db.prepare(`UPDATE runtime_consumer SET claim_id=NULL,claim_generation=NULL,lease_until=NULL,retry_at=?
      WHERE task_id=? AND consumer=?`).run(retryAt, taskId, row.consumer);
    return publicState({ ...row, claimId: undefined, leaseUntil: undefined, retryAt }, event);
  }
  db.prepare(`UPDATE runtime_consumer SET through_seq=?,last_id=?,last_claim=claim_id,
      claim_id=NULL,claim_generation=NULL,lease_until=NULL,attempt=0,cycle=1,retry_at=NULL
    WHERE task_id=? AND consumer=?`).run(event.seq, event.id, taskId, row.consumer);
  const next = { consumer: row.consumer, acknowledgedThrough: Number(event.seq), attempt: 0, cycle: 1 };
  return publicState(next, nextEvent(db, taskId, next.acknowledgedThrough));
}

function replay(db: DatabaseSync, taskId: string, row: Subscriber, request: Replay) {
  const event = nextEvent(db, taskId, row.acknowledgedThrough);
  if (phase(row, event) !== "dead" || request.eventId !== event?.id || request.cycle !== row.cycle) {
    throw new DeliveryConflict("stale_delivery");
  }
  db.prepare(`UPDATE runtime_consumer SET claim_id=NULL,claim_generation=NULL,lease_until=NULL,
    attempt=0,cycle=cycle+1,retry_at=NULL WHERE task_id=? AND consumer=?`).run(taskId, row.consumer);
  return publicState({ ...row, attempt: 0, cycle: row.cycle + 1, retryAt: undefined }, event);
}

function claim(db: DatabaseSync, taskId: string, row: Subscriber) {
  const event = nextEvent(db, taskId, row.acknowledgedThrough);
  const state = publicState(row, event);
  if (!event || state.status !== "pending") return state;
  const claimId = randomUUID();
  const leaseUntil = Date.now() + leaseDurationMs;
  const attempt = row.attempt + 1;
  db.prepare(`UPDATE runtime_consumer SET claim_id=?,claim_generation=?,lease_until=?,attempt=?,retry_at=NULL
    WHERE task_id=? AND consumer=?`).run(claimId, currentGeneration(), leaseUntil, attempt, taskId, row.consumer);
  // 只关联同一任务的公开检查点。领取和确认本身不再产生事件。
  const linked = {
    ...event, target: row.consumer, correlationId: event.workflowId, hop: 0,
    rootEventId: nextEvent(db, taskId, 0)?.id, causeEventId: row.lastId ?? null,
  };
  const processing = { ...row, claimId, attempt, leaseUntil, retryAt: undefined };
  return { ...publicState(processing, event), event: linked, claimId };
}

function subscribe(db: DatabaseSync, taskId: string, consumer: string): Subscriber {
  const count = db.prepare("SELECT COUNT(*) AS n FROM runtime_consumer WHERE task_id=?").get(taskId);
  if (Number(count?.n) >= consumerLimit) throw new DeliveryConflict("consumer_limit");
  db.prepare("INSERT INTO runtime_consumer(task_id,consumer) VALUES(?,?)").run(taskId, consumer);
  return { consumer, acknowledgedThrough: 0, attempt: 0, cycle: 1 };
}

/** 单条领取与独立订阅位置都由同一任务事务保护。 */
export function deliver(store: RuntimeCheckpoints, taskId: string, command: DeliveryCommand) {
  return store.transaction(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS runtime_consumer (
      task_id TEXT NOT NULL REFERENCES runtime_task(id), consumer TEXT NOT NULL,
      through_seq INTEGER NOT NULL DEFAULT 0, claim_id TEXT, last_id TEXT, last_claim TEXT,
      attempt INTEGER NOT NULL DEFAULT 0, cycle INTEGER NOT NULL DEFAULT 1,
      claim_generation INTEGER, lease_until INTEGER, retry_at INTEGER,
      PRIMARY KEY(task_id, consumer))`);
    if (command.action === "list") return list(db, taskId);
    const { consumer, action } = command;
    const found = db.prepare("SELECT * FROM runtime_consumer WHERE task_id=? AND consumer=?").get(taskId, consumer);
    if (!found && action !== "subscribe") throw new DeliveryConflict("consumer_not_found");
    const row = found ? subscription(found) : subscribe(db, taskId, consumer);
    if (action === "ack" || action === "fail") return settle(db, taskId, row, command);
    if (action === "replay") return replay(db, taskId, row, command);
    if (action === "claim") return claim(db, taskId, row);
    return publicState(row, nextEvent(db, taskId, row.acknowledgedThrough));
  });
}
