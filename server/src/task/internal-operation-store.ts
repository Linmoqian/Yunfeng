/* 为任务交办和科研唤起保存原子记录，独立于任务原有的数据格式。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ResearchEvent } from "../research/hooks/types.js";

export type SubmissionReservation =
  | { status: "reserved" | "pending" | "conflict" }
  | { status: "committed"; taskId: string };

export interface WakeIntent {
  taskId: string;
  key: string;
  event: ResearchEvent;
  availableAt: string;
}

export interface WakeClaim extends WakeIntent {
  claimToken: string;
}

interface SubmissionRow {
  fingerprint: string;
  task_id: string | null;
}

interface WakeRow {
  task_id: string;
  intent_key: string;
  event: string;
  available_at: number;
}

function wakeIntent(row: WakeRow): WakeIntent {
  return {
    taskId: row.task_id,
    key: row.intent_key,
    event: JSON.parse(row.event) as ResearchEvent,
    availableAt: new Date(row.available_at).toISOString(),
  };
}

function dueTime(value: string): number {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error("唤起时间无效");
  return time;
}

function processHasExited(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** 服务入口在创建任务运行时前持有此锁，退出时用原 token 释放。 */
export function acquireTaskExecutionHost(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return new InternalOperationStore(dataDir, () => new Date().toISOString()).acquireExecutionHost();
}

export class InternalOperationStore {
  private readonly file: string;

  constructor(dataDir: string, private readonly now: () => string) {
    this.file = join(dataDir, "task-operations.sqlite");
    closeSync(openSync(this.file, "a", 0o600));
    chmodSync(this.file, 0o600);
    this.transaction((db) => {
      const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
      if (version > 2) throw new Error("任务操作数据库版本较新，请使用兼容服务");
      if (version === 0) db.exec(`
        CREATE TABLE IF NOT EXISTS submission_request (
          scope TEXT NOT NULL,
          request_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          task_id TEXT,
          PRIMARY KEY(scope, request_id)
        );
        CREATE TABLE IF NOT EXISTS wake_intent (
          task_id TEXT NOT NULL,
          intent_key TEXT NOT NULL,
          available_at INTEGER NOT NULL,
          event TEXT CHECK(event IS NULL OR json_valid(event)),
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'claimed', 'complete')),
          claim_token TEXT,
          CHECK((status = 'claimed') = (claim_token IS NOT NULL)),
          CHECK((status = 'complete') = (event IS NULL)),
          PRIMARY KEY(task_id, intent_key)
        );
        CREATE INDEX IF NOT EXISTS wake_pending ON wake_intent(status, available_at);
      `);
      if (version < 2) db.exec(`
        CREATE TABLE IF NOT EXISTS task_execution_host (
          singleton INTEGER PRIMARY KEY CHECK(singleton=1),
          host TEXT NOT NULL,
          pid INTEGER NOT NULL CHECK(pid > 0 AND pid <= 2147483647),
          owner_token TEXT NOT NULL
        );
        PRAGMA user_version=2;
      `);
    });
  }

  acquireExecutionHost(): () => void {
    const ownerToken = randomUUID();
    const host = hostname();
    this.transaction((db) => {
      const owner = db.prepare("SELECT host, pid FROM task_execution_host WHERE singleton=1").get();
      if (owner && (owner.host !== host || typeof owner.pid !== "number" || !processHasExited(owner.pid))) {
        throw new Error("任务数据目录已有执行宿主，或原进程退出状态无法确认");
      }
      db.prepare(`
        INSERT INTO task_execution_host(singleton, host, pid, owner_token) VALUES (1, ?, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET host=excluded.host, pid=excluded.pid, owner_token=excluded.owner_token
      `).run(host, process.pid, ownerToken);
    });
    return () => this.open((db) => { db.prepare("DELETE FROM task_execution_host WHERE singleton=1 AND owner_token=?").run(ownerToken); });
  }

  reserveSubmission(scope: string, requestId: string, fingerprint: string): SubmissionReservation {
    return this.transaction((db) => {
      const reserved = db.prepare(`
        INSERT INTO submission_request(scope, request_id, fingerprint) VALUES (?, ?, ?)
        ON CONFLICT(scope, request_id) DO NOTHING
      `).run(scope, requestId, fingerprint);
      if (Number(reserved.changes) === 1) return { status: "reserved" };

      const existing = this.submission(db, scope, requestId)!;
      if (existing.fingerprint !== fingerprint) return { status: "conflict" };
      if (existing.task_id === null) return { status: "pending" };
      return { status: "committed", taskId: existing.task_id };
    });
  }

  completeSubmission(scope: string, requestId: string, taskId: string): void {
    this.transaction((db) => {
      const existing = this.submission(db, scope, requestId);
      if (!existing) throw new Error("交办回执缺少预留");
      if (existing.task_id === taskId) return;
      if (existing.task_id !== null) throw new Error("交办请求已有其他任务回执");
      db.prepare("UPDATE submission_request SET task_id=? WHERE scope=? AND request_id=?").run(taskId, scope, requestId);
    });
  }

  registerWakeIntent(taskId: string, key: string, event: ResearchEvent, availableAt = this.now()): boolean {
    const time = dueTime(availableAt);
    return this.open((db) => Number(db.prepare(`
      INSERT INTO wake_intent(task_id, intent_key, event, available_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(task_id, intent_key) DO NOTHING
    `).run(taskId, key, JSON.stringify(event), time).changes) === 1);
  }

  listWakeIntents(taskId?: string): WakeIntent[] {
    return this.open((db) => {
      const base = "SELECT task_id, intent_key, event, available_at FROM wake_intent WHERE status='pending'";
      const rows = taskId === undefined
        ? db.prepare(`${base} ORDER BY available_at, rowid`).all()
        : db.prepare(`${base} AND task_id=? ORDER BY available_at, rowid`).all(taskId);
      return (rows as unknown as WakeRow[]).map(wakeIntent);
    });
  }

  claimWakeIntent(taskId: string, key: string): WakeClaim | undefined {
    const claimToken = randomUUID();
    const time = dueTime(this.now());
    return this.open((db) => {
      const row = db.prepare(`
        UPDATE wake_intent SET status='claimed', claim_token=?
        WHERE task_id=? AND intent_key=? AND status='pending' AND available_at <= ?
        RETURNING task_id, intent_key, event, available_at
      `).get(claimToken, taskId, key, time) as unknown as WakeRow | undefined;
      return row && { ...wakeIntent(row), claimToken };
    });
  }

  settleWakeIntent(taskId: string, key: string, claimToken: string, outcome: "complete" | "retry"): boolean {
    const status = outcome === "complete" ? "complete" : "pending";
    return this.open((db) => Number(db.prepare(`
      UPDATE wake_intent SET status=?, claim_token=NULL, event=CASE WHEN ? = 'complete' THEN NULL ELSE event END
      WHERE task_id=? AND intent_key=? AND status='claimed' AND claim_token=?
    `).run(status, status, taskId, key, claimToken).changes) === 1);
  }

  /** 单一执行宿主启动时恢复遗留领取。现有运行实例未退出时不得调用。 */
  recoverWakeIntents(): number {
    return this.open((db) => Number(db.prepare(`
      UPDATE wake_intent SET status='pending', claim_token=NULL WHERE status='claimed'
    `).run().changes));
  }

  private submission(db: DatabaseSync, scope: string, requestId: string): SubmissionRow | undefined {
    return db.prepare("SELECT fingerprint, task_id FROM submission_request WHERE scope=? AND request_id=?")
      .get(scope, requestId) as unknown as SubmissionRow | undefined;
  }

  private open<T>(operation: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(this.file);
    try {
      db.exec("PRAGMA busy_timeout=1000");
      return operation(db);
    } finally {
      db.close();
    }
  }

  private transaction<T>(operation: (db: DatabaseSync) => T): T {
    return this.open((db) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(db);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        try { if (db.isTransaction) db.exec("ROLLBACK"); } catch { /* 保留原始存储错误。 */ }
        throw error;
      }
    });
  }
}
