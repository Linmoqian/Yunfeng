// 离线工具只检查明确指定的项目副本，报告不包含来源路径与正文。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { supportedRuntimeVersion } from "./migration-version.js";
import { legacyEntries, type LegacySnapshot } from "./legacy.js";

export class MigrationError extends Error {}

export function checksum(value: string | Buffer) {
  return "sha256:" + createHash("sha256").update(value).digest("hex");
}

function matchesTarget(dataDir: string, target: string | undefined) {
  const env = process.env.YUNFENG_DATA_DIR;
  if (!target || !env || !isAbsolute(target) || !isAbsolute(env)) return false;
  return !relative(target, env) && !relative(dataDir, env);
}

function verifyFiles(dataDir: string, database: string) {
  for (const suffix of ["", "-wal", "-journal", "-shm"]) {
    const file = lstatSync(join(dataDir, database + suffix), { throwIfNoEntry: false });
    if (!file) continue;
    if (!file.isFile() || file.nlink !== 1) throw new MigrationError("unsafe_source");
    if (database === "research.sqlite" && (suffix === "-wal" || suffix === "-journal") && file.size > 0) {
      throw new MigrationError("source_open");
    }
  }
}

export function verifyCopy(dataDir: string, target: string | undefined) {
  const unsafe = () => { throw new MigrationError("explicit_copy_required"); };
  if (!matchesTarget(dataDir, target)) return unsafe();
  const home = process.env.YUNFENG_RUNTIME_HOME ?? homedir();
  if (![homedir(), home].every(path => relative(join(path, ".lin"), dataDir))) return unsafe();
  if (!lstatSync(dataDir, { throwIfNoEntry: false })?.isDirectory() || relative(realpathSync.native(dataDir), dataDir)) return unsafe();
  for (const name of ["runtime-owner.sqlite", "runtime.sqlite", "research.sqlite"]) verifyFiles(dataDir, name);
}

function activeTasks(dataDir: string, rollback?: string) {
  const file = join(dataDir, "runtime.sqlite");
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return new Set<string>();
  if (!info.isFile() || info.nlink !== 1) throw new MigrationError("unsafe_source");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (!supportedRuntimeVersion(db)) throw new MigrationError("unsupported_version");
    if (db.prepare("PRAGMA user_version").get()?.user_version === 0) return new Set<string>();
    const active = new Set(db.prepare("SELECT id FROM runtime_task").all().map(row => String(row.id)));
    if (rollback && db.prepare("PRAGMA user_version").get()?.user_version === 2) {
      const members = db.prepare(`SELECT r.id FROM runtime_migration_rows r JOIN runtime_migration m ON r.digest=m.digest
        WHERE r.digest=? AND m.phase='switched'`).all(rollback);
      for (const row of members) active.delete(String(row.id));
    }
    return active;
  } finally { db.close(); }
}

interface SourceFile {
  name: string;
  hash: string;
}

interface SourceRecord {
  state: LegacySnapshot;
  events: string[];
}

export function original(dataDir: string, name: string) {
  let path = dataDir;
  const parts = name.split("/");
  for (const part of parts.slice(0, -1)) {
    path = join(path, part);
    const parent = lstatSync(path, { throwIfNoEntry: false });
    if (!parent) return;
    if (!parent.isDirectory()) throw new MigrationError("unsafe_source");
  }
  const file = join(dataDir, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) throw new MigrationError("unsafe_source");
  return readFileSync(file);
}

const legacyEvents = new Set([
  "bio_updated", "task_updated", "message_delta", "thinking_delta", "message_completed", "tool_started",
  "tool_updated", "tool_finished", "approval_requested", "approval_resolved", "queue_updated", "context_updated",
  "compaction_started", "compaction_finished", "git_changed", "artifact_changed", "run_failed", "run_settled",
]);

function knownEvent(event: Record<string, unknown>) {
  return typeof event.type === "string" && legacyEvents.has(event.type) && "data" in event;
}

function checkedEvent(line: string, taskId: string, seq: number) {
  const parsed: unknown = JSON.parse(line);
  if (!parsed || typeof parsed !== "object") return;
  const event = parsed as Record<string, unknown>;
  if (event.taskId !== taskId || event.seq !== seq || typeof event.id !== "string" || !event.id.trim()) return;
  if (typeof event.occurredAt !== "string" || !Number.isFinite(Date.parse(event.occurredAt))) return;
  if (knownEvent(event)) return event.id;
}

function eventLog(state: LegacySnapshot, bytes?: Buffer) {
  try {
    const text = bytes ? new TextDecoder("utf-8", { fatal: true }).decode(bytes) : "";
    const events = text.split(/\r?\n/).filter(line => line.trim());
    if (state.lastEventSeq !== undefined && state.lastEventSeq !== events.length) return;
    const ids = new Set<string>();
    for (const [index, line] of events.entries()) {
      const id = checkedEvent(line, state.id, index + 1);
      if (!id || ids.has(id)) return;
      ids.add(id);
    }
    return events;
  } catch { return; }
}

function activeCheckpoint(value: unknown) {
  if (!value || typeof value !== "object") return false;
  if ("armed" in value && value.armed) return true;
  if ("phase" in value && !["PAUSED", "COMPLETED", "FAILED"].includes(String(value.phase))) return true;
  return ["approval", "jobId", "approvalId", "authorizedPlan"].some(key => key in value);
}

function needsReview(state: LegacySnapshot) {
  if (state.status === "running" || state.status === "waiting_approval") return true;
  if (state.pendingApprovalIds.length || state.activeToolNames.length) return true;
  if ("workflow" in state && activeCheckpoint(state.workflow)) return true;
  return "autonomy" in state && activeCheckpoint(state.autonomy);
}

export function inspectCopy(dataDir: string, rollback?: string) {
  const active = activeTasks(dataDir, rollback);
  const files = new Map<string, SourceFile>();
  const records: SourceRecord[] = [];
  const items = legacyEntries(dataDir).map(entry => {
    if (entry.status === "isolated") return entry;
    const { source, state } = entry;
    const id = state.id;
    if (active.has(id)) return { id, source, status: "isolated", reason: "superseded" };
    if (needsReview(state)) return { id, source, status: "isolated", reason: "needs_review" };
    const log = "tasks/" + id + "/events.jsonl";
    const bytes = original(dataDir, log);
    const events = eventLog(state, bytes);
    if (!events) return { id, source, status: "isolated", reason: "invalid_events" };
    if (bytes) files.set(log, { name: log, hash: checksum(bytes) });
    const name = source === "research" ? "research.sqlite" : "tasks/" + id + "/state.json";
    if (!files.has(name)) {
      const raw = original(dataDir, name);
      if (!raw) throw new MigrationError("source_changed");
      files.set(name, { name, hash: checksum(raw) });
    }
    records.push({ state, events });
    return { id, source, status: "ready" };
  });
  const sources = [...files.values()];
  const digest = checksum(JSON.stringify({ version: 1, items, sources, records }));
  return { digest, items, sources, records };
}

export type Inspection = ReturnType<typeof inspectCopy>;
