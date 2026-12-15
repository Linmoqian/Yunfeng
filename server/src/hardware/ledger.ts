// 按设备站、程序和任务隔离本机委托记录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Delegation } from "./delegations.js";

const projection = "id, task AS taskId, created AS createdAt, expires AS expiresAt, remaining, revoked AS revokedAt, scope";
function decode(row: Record<string,unknown>): Delegation {
  if (typeof row.scope !== "string") throw Error("INVALID_DELEGATION");
  return {...row,scope:JSON.parse(row.scope)} as Delegation;
}

export type Instance = { nodeId: string; memberId: string };
export type Reservation = { id: string; taskId: string; resource: string; ttlMs: number } & (
  { action: "resource.reserve"; baud?: never } | { action: "uart.capture"; baud: number } | { action: "can.capture"; baud: number }
);
export type Upload = {action:"artifact.receive"|"firmware.receive";manifest?:import("./firmware.js").Firmware;
  id:string;taskId:string;resource:string;ttlMs:number;baud?:never;
  bytes:number;digest:string;missing:number[]};
type Sequence = {action:"sequence"; id:string;taskId:string;resource:string;ttlMs:number;baud?:never;
  sequenceDigest:string; steps:string[]; current?:string};
export type Write = {action:"firmware.flash";id:string;taskId:string;resource:string;ttlMs:number;baud?:never;
  buildId:string;digest:string;board:string;stage:string;verified?:boolean;boot?:import("./boot.js").Boot;
  gap?:{from:string;at:number;resumeId?:string;resumedAt?:number}};
type Send={action:"uart.send"|"can.send";id:string;taskId:string;resource:string;ttlMs:number;baud?:never;
  templateDigest:string;reception:"unverified";driverAccepted?:boolean;listeningRestored?:boolean};
export type Receipt = (Reservation | Upload | Sequence | Write | Send) & Instance & {
  delegationId?: string; callerNodeId?: string; callerMemberId?: string; project?: string;
  state: "dispatching" | "running" | "unknown" | "interrupted" | "failed" | "succeeded" | "cancelled" | "receiving";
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

  issue({nodeId,memberId}: Instance, row: Delegation) {
    this.use(db => db.prepare("INSERT INTO delegation(id,node,member,task,scope,expires,remaining,created) VALUES (?,?,?,?,?,?,?,?)")
      .run(row.id,nodeId,memberId,row.taskId,JSON.stringify(row.scope),row.expiresAt,row.remaining,row.createdAt));
  }

  revoke({nodeId,memberId}: Instance, id: string) {
    const row = this.use(db => db.prepare(`UPDATE delegation SET revoked=COALESCE(revoked,?)
      WHERE id=? AND node=? AND member=? RETURNING ${projection}`).get(Date.now(),id,nodeId,memberId));
    return row && decode(row);
  }

  delegations({ nodeId, memberId }: Instance) {
    return this.use(db => db.prepare(`SELECT ${projection} FROM delegation
      WHERE node=? AND member=? ORDER BY created DESC, id LIMIT 100`).all(nodeId,memberId).map(decode));
  }

  delegation({nodeId,memberId}: Instance, id: string) {
    const row = this.use(db => db.prepare(`SELECT ${projection} FROM delegation WHERE node=? AND member=? AND id=?`)
      .get(nodeId,memberId,id));
    return row && decode(row);
  }

  /** 写入首次下发意图与扣次共用一个事务。禁止跨异步调用保留事务。 */
  admit({nodeId,memberId}: Instance, request: Reservation | Upload | Write | Send, grant: Delegation): Receipt | undefined {
    const {project,callerNodeId,callerMemberId} = grant.scope;
    return this.use(db => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const createdAt = Date.now();
        const expiresAt = createdAt + request.ttlMs;
        const changed = db.prepare(`UPDATE delegation SET remaining=remaining-1
          WHERE node=? AND member=? AND id=? AND task=? AND revoked IS NULL
          AND created<=? AND expires>=? AND remaining>0 AND scope=?`)
          .run(nodeId,memberId,grant.id,request.taskId,createdAt,expiresAt,JSON.stringify(grant.scope));
        if (!changed.changes) { db.exec("ROLLBACK"); return; }
        const receipt: Receipt = {nodeId,memberId,...request,delegationId:grant.id,project,callerNodeId,callerMemberId,
          createdAt,expiresAt,state:request.action === "artifact.receive" || request.action==="firmware.receive" ? "receiving" : "dispatching"};
        db.prepare("INSERT INTO operation(node,member,id,receipt) VALUES (?,?,?,?)")
          .run(nodeId,memberId,request.id,JSON.stringify(receipt));
        db.exec("COMMIT");
        return receipt;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  /** 仅列指定任务的运行中采集，忽略过期和历史进程的操作。 */
  channels(ids: Instance, taskId: string, session: number) {
    return this.use(db => db.prepare(`SELECT id, json_extract(receipt,'$.resource') AS resource,
      json_extract(receipt,'$.baud') AS baud, json_extract(receipt,'$.action') AS action FROM operation WHERE node=? AND member=?
      AND json_extract(receipt,'$.taskId')=? AND json_extract(receipt,'$.session')=?
      AND json_extract(receipt,'$.state')='running' AND json_extract(receipt,'$.action') IN ('uart.capture','can.capture')
      AND json_extract(receipt,'$.cancel') IS NULL AND json_extract(receipt,'$.expiresAt')>?
      ORDER BY resource LIMIT 128`).all(ids.nodeId, ids.memberId, taskId, session, Date.now()).map(({action,...row})=>action==="can.capture"?{...row,kind:"can"}:row));
  }

  active({nodeId,memberId}:Instance, grantId:string) {
    return this.use(db=>db.prepare(`SELECT receipt FROM operation WHERE node=? AND member=?
      AND json_extract(receipt,'$.delegationId')=? AND json_extract(receipt,'$.state')='running'
      AND json_extract(receipt,'$.cancel') IS NULL LIMIT 128`).all(nodeId,memberId,grantId)
      .map(row=>JSON.parse(String(row.receipt)) as Receipt));
  }

  begin(instance: Instance, request: (Reservation | Sequence) & Pick<Receipt,"delegationId"|"callerNodeId"|"callerMemberId"|"project">): Receipt {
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
