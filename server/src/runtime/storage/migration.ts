// 在当前单写进程内暂存旧任务，未经核验不得进入正式任务与事件。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { createProgress, nextProgress } from "../progress.js";
import { currentGeneration } from "./owner.js";
import type { DatabaseSync } from "node:sqlite";
import { verifyBackup } from "./backup.js";
import { RuntimeCheckpoints } from "./checkpoints.js";
import { supportedRuntimeVersion } from "./migration-version.js";
import { checksum, type Inspection, MigrationError } from "./migration-scan.js";

function schema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_migration(
      digest TEXT PRIMARY KEY, phase TEXT NOT NULL, expected_count INTEGER NOT NULL CHECK(expected_count>0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS runtime_migration_rows(
      digest TEXT REFERENCES runtime_migration(digest), id TEXT NOT NULL, payload TEXT, applied_hash TEXT,
      PRIMARY KEY(digest,id)
    ) STRICT;`);
}

function stage(db: DatabaseSync, scan: Inspection) {
  const digest = scan.digest;
  const saved = db.prepare("INSERT INTO runtime_migration VALUES(?,'imported',?) ON CONFLICT DO NOTHING")
    .run(digest, scan.records.length);
  if (!saved.changes) throw new MigrationError("invalid_phase");
  const insert = db.prepare("INSERT INTO runtime_migration_rows(digest,id,payload) VALUES(?,?,?)");
  for (const record of scan.records) insert.run(digest, record.state.id, JSON.stringify(record));
  return { phase: "imported", digest, count: scan.records.length };
}

function compare(db: DatabaseSync, scan: Inspection) {
  const digest = scan.digest;
  const rows = db.prepare("SELECT id,payload FROM runtime_migration_rows WHERE digest=?").all(digest);
  const staged = new Map(rows.map(row => [row.id, row.payload]));
  if (staged.size !== scan.records.length) throw new MigrationError("comparison_failed");
  let events = 0;
  for (const record of scan.records) {
    if (staged.get(record.state.id) !== JSON.stringify(record)) throw new MigrationError("comparison_failed");
    events += record.events.length;
  }
  const saved = db.prepare("UPDATE runtime_migration SET phase='compared' WHERE digest=? AND phase IN ('imported','compared')").run(digest);
  if (!saved.changes) throw new MigrationError("invalid_phase");
  return { phase: "compared", digest, count: staged.size, events };
}

function phase(db: DatabaseSync, digest: string, expected: string) {
  const state = db.prepare("SELECT phase,expected_count FROM runtime_migration WHERE digest=?").get(digest);
  if (!state || state.phase !== expected) throw new MigrationError("invalid_phase");
  return state;
}

function appliedHash(db: DatabaseSync, id: string) {
  const task = db.prepare("SELECT id,version,generation,seq,snapshot FROM runtime_task WHERE id=?").get(id);
  const events = db.prepare("SELECT seq,payload FROM runtime_event WHERE task_id=? ORDER BY seq").all(id);
  return checksum(JSON.stringify({ task, events }));
}

function publish(db: DatabaseSync, digest: string, record: Inspection["records"][number]) {
  const { state, events } = record;
  const business = "autonomy" in state ? "research" : "workflow" in state ? "personal" : "development";
  const runtime = nextProgress(state, createProgress(business), currentGeneration());
  const seq = events.length + 1;
  const snapshot = JSON.stringify({ ...state, lastEventSeq: seq, runtime });
  db.prepare("INSERT INTO runtime_task(id,version,generation,seq,snapshot) VALUES(?,?,?,?,?)")
    .run(state.id, runtime.version, runtime.generation, seq, snapshot);
  const insert = db.prepare("INSERT INTO runtime_event(task_id,seq,payload) VALUES(?,?,?)");
  events.forEach((raw, index) => insert.run(state.id, index + 1, raw));
  insert.run(state.id, seq, JSON.stringify({
    id: randomUUID(), taskId: state.id, seq, occurredAt: new Date().toISOString(), type: "runtime_checkpoint", data: runtime,
  }));
  db.prepare("UPDATE runtime_migration_rows SET payload=NULL,applied_hash=? WHERE digest=? AND id=?")
    .run(appliedHash(db, state.id), digest, state.id);
}

function activate(db: DatabaseSync, scan: Inspection) {
  phase(db, scan.digest, "compared");
  compare(db, scan);
  for (const record of scan.records) publish(db, scan.digest, record);
  db.prepare("UPDATE runtime_migration SET phase='switched' WHERE digest=?").run(scan.digest);
  db.exec("PRAGMA user_version=2");
  if (!supportedRuntimeVersion(db)) throw new MigrationError("comparison_failed");
  return { phase: "switched", digest: scan.digest, count: scan.records.length };
}

function revert(db: DatabaseSync, scan: Inspection) {
  const { digest, records } = scan;
  phase(db, digest, "switched");
  const rows = db.prepare("SELECT id,applied_hash FROM runtime_migration_rows WHERE digest=?").all(digest);
  const hashes = new Map(rows.map(row => [row.id, row.applied_hash]));
  if (hashes.size !== records.length) throw new MigrationError("rollback_conflict");
  for (const { state } of records) {
    if (hashes.get(state.id) !== appliedHash(db, state.id)) throw new MigrationError("rollback_conflict");
  }
  // 外键保留切换后的指派、投递等新业务证据，任一依赖阻断整组回退。
  try {
    for (const { state } of records) {
      db.prepare("DELETE FROM runtime_event WHERE task_id=?").run(state.id);
      db.prepare("DELETE FROM runtime_task WHERE id=?").run(state.id);
    }
  } catch { throw new MigrationError("rollback_conflict"); }
  db.prepare("UPDATE runtime_migration SET phase='rolled_back' WHERE digest=?").run(digest);
  const other = db.prepare("SELECT 1 FROM runtime_migration WHERE phase='switched' LIMIT 1").get();
  if (!other) db.exec("PRAGMA user_version=1");
  return { phase: "rolled_back", digest, count: records.length };
}

export function applyMigration(dataDir: string, scan: Inspection, action: string) {
  verifyBackup(dataDir, scan);
  return new RuntimeCheckpoints(dataDir).transaction(db => {
    schema(db);
    if (action === "import") return stage(db, scan);
    if (action === "compare") return compare(db, scan);
    if (action === "switch") return activate(db, scan);
    if (action === "rollback") return revert(db, scan);
    throw new MigrationError("invalid_action");
  });
}
