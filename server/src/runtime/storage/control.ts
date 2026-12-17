// 按本机服务代次保存控制状态，迟到的停止回执不能覆盖新指令。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DatabaseSync } from "node:sqlite";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import type { ControlRecord } from "../control.js";
import { currentGeneration } from "./owner.js";

function ensure(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS runtime_control (scope TEXT PRIMARY KEY, token TEXT NOT NULL, payload TEXT NOT NULL)");
}

/** 旧进程无法再交回停止回执。查询保留原命令身份，归还前始终视作未知。 */
function decode(payload: unknown): ControlRecord {
  const record: ControlRecord = JSON.parse(String(payload));
  if (record.control.status !== "requesting" || record.generation === currentGeneration()) return record;
  return {
    ...record,
    control: { ...record.control, status: "unknown", summary: "服务在停止回执前退出，原动作请人工核对" },
    inFlight: record.inFlight.map(row => ({ ...row, status: "unknown" })),
  };
}

export function readControl(store: RuntimeCheckpoints, scope: string): ControlRecord | undefined {
  return store.transaction(db => {
    ensure(db);
    const row = db.prepare("SELECT payload FROM runtime_control WHERE scope=?").get(scope);
    return row ? decode(row.payload) : undefined;
  });
}

export function writeControl(store: RuntimeCheckpoints, scope: string, row: ControlRecord, previous?: string) {
  return store.transaction(db => {
    ensure(db);
    const id = row.control.id;
    const payload = JSON.stringify(row);
    if (previous) {
      return !!db.prepare("UPDATE runtime_control SET token=?, payload=? WHERE scope=? AND token=?")
        .run(id, payload, scope, previous).changes;
    }
    return !!db.prepare("INSERT OR IGNORE INTO runtime_control VALUES(?,?,?)").run(scope, id, payload).changes;
  });
}

export interface ControlledTask { id?: string; runtime?: { agentId: string } }

/** 一次短事务内按全局、主体及任务核对生效的控制。 */
export function holding(store: RuntimeCheckpoints, task: ControlledTask): ControlRecord | undefined {
  return store.transaction(db => {
    ensure(db);
    const query = db.prepare("SELECT payload FROM runtime_control WHERE scope=?");
    for (const scope of ["global", "agent:" + (task.runtime?.agentId ?? "local"), "task:" + task.id]) {
      const row = query.get(scope);
      if (!row) continue;
      const record = decode(row.payload);
      if (!record.control.endedAt) return record;
    }
  });
}

/** 对外只返回阻断原因，调用者不可用普通任务重试绕过控制。 */
export function controlBlock(store: RuntimeCheckpoints, task: ControlledTask): string | undefined {
  return holding(store, task)?.control.summary;
}
