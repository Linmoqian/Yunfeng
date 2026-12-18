// 读取旧任务快照，预览只返回兼容性与身份，不回写来源。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateRelations } from "../relations.js";

const taskSources = ["task", "legacy", "history"] as const;
const phases = ["understanding", "planning", "implementing", "verifying", "committing", "done", "unknown"] as const;
const statuses = ["running", "waiting_input", "waiting_approval", "failed", "completed", "archived"] as const;

// 保留旧格式的完整快照，仅在此处声明恢复所需的版本化公共字段。
export interface LegacySnapshot {
  schemaVersion: 1;
  id: string;
  sessionId: string;
  cwd: string;
  title: string;
  currentAction: string;
  createdAt: string;
  updatedAt: string;
  source: typeof taskSources[number];
  phase: typeof phases[number];
  status: typeof statuses[number];
  pendingApprovalIds: string[];
  activeToolNames: string[];
  lastEventSeq?: number;
}

type Problem = "invalid_record" | "unsupported_version" | "identity_mismatch" | "superseded" | "source_blocked"
  | "reserved_identity" | "unsafe_id" | "unreadable_source" | "unsafe_source";
type Source = "json" | "research";
type Entry = { id: string | null; source: Source } & (
  | { status: "ready"; state: LegacySnapshot }
  | { status: "isolated"; reason: Problem }
);

function object(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}

function strings(input: unknown): input is string[] {
  return Array.isArray(input) && input.every(item => typeof item === "string");
}

function objects(input: unknown): input is Record<string, unknown>[] {
  return Array.isArray(input) && input.every(object);
}

function snapshot(input: Record<string, unknown>): input is Record<string, unknown> & LegacySnapshot {
  const text = ["id", "sessionId", "title", "cwd", "currentAction", "createdAt", "updatedAt"];
  return text.every(key => typeof input[key] === "string")
    && taskSources.some(value => value === input.source)
    && phases.some(value => value === input.phase)
    && statuses.some(value => value === input.status)
    && strings(input.activeToolNames) && strings(input.pendingApprovalIds)
    && (input.lastEventSeq === undefined || Number.isSafeInteger(input.lastEventSeq));
}

const researchPhases = ["OBSERVING", "PLANNING", "EXECUTING", "WAITING", "REFLECTING", "PAUSED", "COMPLETED", "FAILED"];
const activityStates = ["running", "succeeded", "failed", "unknown", "cancelled"];

function nonempty(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

function activity(row: Record<string, unknown>) {
  return [row.key, row.activityId, row.attemptId, row.startedAt].every(nonempty)
    && typeof row.attempt === "number" && Number.isSafeInteger(row.attempt) && row.attempt >= 1
    && activityStates.some(status => row.status === status);
}

function modelIssue(rows: unknown): Problem | undefined {
  if (rows === undefined) return;
  if (!objects(rows)) return "invalid_record";
  if (rows.some(row => row.version !== 1)) return "unsupported_version";
  if (!rows.every(row => activity(row) && row.kind === "model" && object(row.model)
    && nonempty(row.model.provider) && nonempty(row.model.modelId))) return "invalid_record";
}

function activityIssue(checkpoint: Record<string, unknown>): Problem | undefined {
  const { modelActivities, jobActivities } = checkpoint;
  if (jobActivities !== undefined && (!objects(jobActivities)
    || !jobActivities.every(job => activity(job) && nonempty(job.jobId) && nonempty(job.kind)))) {
    return "invalid_record";
  }
  return modelIssue(modelActivities);
}

function report(input: unknown) {
  return input === undefined || (object(input) && object(input.state) && nonempty(input.state.jobId));
}

function reportsValid({ component, decision }: Record<string, unknown>) {
  if (!report(component)) return false;
  if (decision === undefined) return true;
  if (!object(decision) || !object(decision.mission) || !objects(decision.nodes)) return false;
  validateRelations({ nodes: decision.nodes });
  return decision.nodes.every(node => report(node.report));
}

function subscriptionsValid({ observation, plan }: Record<string, unknown>) {
  if (plan !== undefined && (!object(plan) || (plan.observe_paths !== undefined && !strings(plan.observe_paths)))) return false;
  return observation === undefined || (object(observation) && objects(observation.facts)
    && observation.facts.every(fact => nonempty(fact.key)));
}

function permissionsValid(input: unknown) {
  return object(input) && strings(input.writeRoots) && Array.isArray(input.commands);
}

function researchIssue(checkpoint: unknown): Problem | undefined {
  if (!object(checkpoint)) return "invalid_record";
  if (checkpoint.schemaVersion !== 1) return "unsupported_version";
  if (!researchPhases.some(phase => phase === checkpoint.phase)) return "invalid_record";
  if (typeof checkpoint.goal !== "string" || !Number.isInteger(checkpoint.cycle)) return "invalid_record";
  if (!permissionsValid(checkpoint.permissions) || !reportsValid(checkpoint) || !subscriptionsValid(checkpoint)) return "invalid_record";
  return activityIssue(checkpoint);
}

function workflowIssue(flow: unknown): Problem | undefined {
  if (!object(flow)) return "invalid_record";
  if (flow.version !== 1) return "unsupported_version";
  if (!Array.isArray(flow.steps) || !strings(flow.required) || !Array.isArray(flow.results)) return "invalid_record";
  if (!Number.isInteger(flow.cursor) || typeof flow.cursor !== "number"
    || flow.cursor < 0 || flow.cursor > flow.steps.length) return "invalid_record";
}

function stateIssue(id: string, state: Record<string, unknown>): Problem | undefined {
  if (state.id !== id) return "identity_mismatch";
  if ("runtime" in state || "assignment" in state) return "reserved_identity";
  if (state.mode === "research") return researchIssue(state.autonomy);
  if (state.mode !== undefined && state.mode !== "development") return "unsupported_version";
  if ("autonomy" in state) return "invalid_record";
  if ("workflow" in state) return workflowIssue(state.workflow);
}

const safeId = /^[a-zA-Z0-9_-]{1,128}$/;

function parseEntry(id: string, source: Source, load: () => unknown, blocked = false): Entry {
  if (!safeId.test(id)) return { id: null, source, status: "isolated", reason: "unsafe_id" };
  const isolate = (reason: Problem): Entry => ({ id, source, status: "isolated", reason });
  try {
    const state = load();
    if (!object(state)) return isolate("invalid_record");
    if (state.schemaVersion !== 1) return isolate("unsupported_version");
    const issue = stateIssue(id, state);
    if (issue) return isolate(issue);
    if (blocked && state.mode === "research") return isolate("source_blocked");
    if (!snapshot(state)) return isolate("invalid_record");
    return { id, source, status: "ready", state };
  } catch {
    return isolate("invalid_record");
  }
}

function researchSnapshot(db: DatabaseSync, id: string, raw: string): unknown {
  const state: unknown = JSON.parse(raw);
  if (!object(state) || !object(state.autonomy)) throw Error("invalid_record");
  const decision = state.autonomy.decision;
  if (object(decision)) {
    const query = "SELECT id,parent,payload FROM research_node WHERE task_id=? AND id!='mission' ORDER BY ordinal";
    decision.nodes = db.prepare(query).all(id).map(node => {
      const payload: unknown = JSON.parse(String(node.payload));
      if (!object(payload)) throw Error("invalid_record");
      return { ...payload, id: node.id, parent: node.parent };
    });
  }
  return state;
}

function researchEntries(dataDir: string): Entry[] {
  const file = join(dataDir, "research.sqlite");
  let connection: DatabaseSync | undefined;
  try {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) return [];
    if (!info.isFile()) return [{ id: null, source: "research", status: "isolated", reason: "unsafe_source" }];
    const db = new DatabaseSync(file, { readOnly: true });
    connection = db;
    db.exec("BEGIN");
    if (db.prepare("PRAGMA user_version").get()?.user_version !== 1) {
      return [{ id: null, source: "research", status: "isolated", reason: "unsupported_version" }];
    }
    const tasks = db.prepare("SELECT id,checkpoint FROM research_task ORDER BY id").all();
    const entries = tasks.map(row => parseEntry(String(row.id), "research",
      () => researchSnapshot(db, String(row.id), String(row.checkpoint))));
    db.exec("COMMIT");
    return entries;
  } catch {
    return [{ id: null, source: "research", status: "isolated", reason: "unreadable_source" }];
  } finally { connection?.close(); }
}

function jsonEntry(directory: string, id: string, known: ReadonlySet<string | null>, blocked: boolean): Entry[] {
  const isolate = (reason: Problem): Entry[] => [{ id: safeId.test(id) ? id : null, source: "json", status: "isolated", reason }];
  const folder = join(directory, id);
  try {
    const dir = lstatSync(folder);
    if (dir.isSymbolicLink()) return isolate("unsafe_source");
    if (!dir.isDirectory()) return [];
    const file = join(folder, "state.json");
    const item = lstatSync(file, { throwIfNoEntry: false });
    if (!item) return [];
    if (!item.isFile()) return isolate("unsafe_source");
    if (known.has(id)) return isolate("superseded");
    return [parseEntry(id, "json", () => JSON.parse(readFileSync(file, "utf8")), blocked)];
  } catch { return isolate("unreadable_source"); }
}

export function legacyEntries(dataDir: string): Entry[] {
  const records = researchEntries(dataDir);
  const known = new Set(records.map(row => row.id));
  // 仅整库不可读时禁止使用科研副本，单个非法身份不会污染其他记录。
  const blocked = records.some(row => row.status === "isolated" && row.id === null && row.reason !== "unsafe_id");
  const directory = join(dataDir, "tasks");
  try {
    const info = lstatSync(directory, { throwIfNoEntry: false });
    if (!info) return records;
    if (!info.isDirectory()) return [...records, { id: null, source: "json", status: "isolated", reason: "unsafe_source" }];
    const files = readdirSync(directory).sort().flatMap(id => jsonEntry(directory, id, known, blocked));
    return records.concat(files);
  } catch {
    return [...records, { id: null, source: "json", status: "isolated", reason: "unreadable_source" }];
  }
}

/** 仅恢复与预览中可导入项一致的旧任务，沿用原业务身份。 */
export function readLegacyTasks(dataDir: string): LegacySnapshot[] {
  return legacyEntries(dataDir).flatMap(entry => entry.status === "ready" ? [entry.state] : []);
}

/** 返回旧快照的兼容性摘要，不传播标题、目录或项目材料。 */
export function previewMigration(dataDir: string, activeIds: ReadonlySet<string> = new Set()) {
  const items = legacyEntries(dataDir).map(entry => {
    if (entry.status === "isolated") return entry;
    const { id, source, status } = entry;
    if (id && activeIds.has(id)) return { id, source, status: "isolated", reason: "superseded" };
    return { id, source, status };
  });
  return { version: 1, items };
}
