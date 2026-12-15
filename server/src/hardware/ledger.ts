// 按设备站、程序和任务隔离本机委托记录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Instance = { nodeId: string; memberId: string };
export type Reservation = { id: string; taskId: string; resource: string; ttlMs: number } & (
  { action: "resource.reserve"; baud?: never } | { action: "uart.capture"; baud: number }
);
export type Receipt = Reservation & Instance & {
  state: "dispatching" | "running" | "unknown" | "interrupted" | "failed" | "succeeded" | "cancelled";
  createdAt: number; expiresAt: number; reason?: string; session?: number;
  cancel?: "released" | "pending" | "unknown" | "finished";
};

export class StationLedger {
  private readonly file: string;

  constructor(home: string) {
    this.file = join(home, "station.sqlite");
    this.use(db => {
      const version = db.prepare("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 1 && version !== 2) throw new Error("STATION_VERSION");
      db.exec(`CREATE TABLE IF NOT EXISTS delegation (
        id TEXT PRIMARY KEY, node TEXT NOT NULL, member TEXT NOT NULL, task TEXT NOT NULL,
        scope TEXT NOT NULL, expires INTEGER NOT NULL, remaining INTEGER NOT NULL CHECK(remaining >= 0),
        revoked INTEGER, created INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS delegation_instance ON delegation(node, member, created);
      CREATE TABLE IF NOT EXISTS operation (
        node TEXT NOT NULL, member TEXT NOT NULL, id TEXT NOT NULL,
        receipt TEXT NOT NULL CHECK(json_valid(receipt)), PRIMARY KEY(node,member,id)
      ) STRICT;
      PRAGMA user_version=2;`);
      // 失去下发结果时保留未知。已知预留随旧进程退出而中断，绝不自动下发。
      db.exec(`UPDATE operation SET receipt=json_set(receipt,'$.state',
        CASE json_extract(receipt,'$.state') WHEN 'dispatching' THEN 'unknown' ELSE 'interrupted' END)
        WHERE json_extract(receipt,'$.state') IN ('dispatching','running');
        UPDATE operation SET receipt=json_set(receipt,'$.cancel','unknown')
        WHERE json_extract(receipt,'$.cancel')='pending'`);
    });
    chmodSync(this.file, 0o600);
  }

  private use<T>(action: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(this.file);
    try {
      db.exec("PRAGMA busy_timeout=1000");
      return action(db);
    } finally { db.close(); }
  }

  /** 仅返回管理所需的摘要，不复制发送模板和构建内容。 */
  delegations({ nodeId, memberId }: Instance) {
    return this.use(db => db.prepare(`SELECT id, task AS taskId, expires AS expiresAt,
      remaining, revoked AS revokedAt FROM delegation WHERE node=? AND member=? ORDER BY created DESC, id LIMIT 100`)
      .all(nodeId, memberId));
  }

  /** 仅列指定任务的运行中采集，忽略过期和历史进程的操作。 */
  channels(ids: Instance, taskId: string, session: number) {
    return this.use(db => db.prepare(`SELECT id, json_extract(receipt,'$.resource') AS resource,
      json_extract(receipt,'$.baud') AS baud FROM operation WHERE node=? AND member=?
      AND json_extract(receipt,'$.taskId')=? AND json_extract(receipt,'$.session')=?
      AND json_extract(receipt,'$.state')='running' AND json_extract(receipt,'$.action')='uart.capture'
      AND json_extract(receipt,'$.cancel') IS NULL AND json_extract(receipt,'$.expiresAt')>?
      ORDER BY resource LIMIT 128`).all(ids.nodeId, ids.memberId, taskId, session, Date.now()));
  }

  begin(instance: Instance, request: Reservation): Receipt {
    const createdAt = Date.now();
    const receipt: Receipt = { ...instance, ...request, createdAt, expiresAt: createdAt + request.ttlMs, state: "dispatching" };
    this.use(db => db.prepare("INSERT INTO operation(node, member, id, receipt) VALUES (?,?,?,?)")
      .run(instance.nodeId, instance.memberId, request.id, JSON.stringify(receipt)));
    return receipt;
  }

  get(instance: Instance, id: string): Receipt | undefined {
    const row = this.use(db => db.prepare("SELECT receipt FROM operation WHERE node=? AND member=? AND id=?")
      .get(instance.nodeId, instance.memberId, id));
    if (typeof row?.receipt !== "string") return undefined;
    return JSON.parse(row.receipt);
  }

  save(receipt: Receipt) {
    this.use(db => db.prepare("UPDATE operation SET receipt=? WHERE node=? AND member=? AND id=?")
      .run(JSON.stringify(receipt), receipt.nodeId, receipt.memberId, receipt.id));
    return receipt;
  }
}
