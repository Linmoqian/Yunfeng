// 根据可信任务生成可读分区，按用途限定每次返回的记忆。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";

export interface MemoryTask {
  id: string;
  projectKey?: string;
  assignment?: object;
  runtime?: { agentId: string; business: string };
}

export interface MemoryAccess {
  taskId: string;
  keys: Partial<Record<Scope, string>>;
  writer: string;
}

const scopes = ["agent", "team", "global", "project", "task"] as const;
const claims = ["hypothesis", "preference", "rule", "method", "commitment"] as const;
const kinds = ["semantic", "working", "procedural", "episodic", "prospective"] as const;
type Scope = typeof scopes[number];
type Kind = typeof kinds[number];

export interface Note {
  id: string;
  scope: Scope;
  kind: Kind;
  subject: string;
  content: string;
  claim: typeof claims[number] | "experience";
  evidence?: { jobId: string; receipt: string; passed: boolean };
  status: "hypothesis" | "observation" | "human_confirmed" | "retired" | "disputed" | "supported" | "verified";
  condition?: string;
  expiresAt?: string;
  replaces?: string;
  relation?: {
    targetId: string; targetVersion: number; type: "correlates"; status: "hypothesis"; source: string; basis: "inferred";
  };
  via?: string;
  steps?: string[];
  workflow?: { taskId: string; at: string };
  version: number;
  source: string;
}

export class MemoryDenied extends Error {
  constructor(readonly status = 400) { super("请核对记忆范围、用途与版本"); }
}

export function localAccess(task: MemoryTask): MemoryAccess | undefined {
  if (!task.runtime || !task.projectKey || task.assignment || task.runtime.business === "team") return;
  const project = createHash("sha256").update(task.projectKey).digest("hex");
  const writer = "agent:" + project + ":" + task.runtime.agentId;
  const keys = { agent: writer, task: "task:" + task.id, project: "project:" + project, global: "global" };
  return { taskId: task.id, keys, writer };
}

export function field(value: unknown, length = 128) {
  if (typeof value !== "string" || !value.trim() || value.length > length) throw new MemoryDenied();
  return value.trim();
}

export function checkFields(input: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(input).some(key => key !== "taskId" && key !== "action" && !allowed.includes(key))) throw new MemoryDenied();
}

export function future(value: unknown) {
  const date = field(value, 64);
  const ms = Date.parse(date);
  if (!/(Z|[+-]\d\d:\d\d)$/.test(date) || !Number.isFinite(ms) || ms <= Date.now()) throw new MemoryDenied();
  return new Date(ms).toISOString();
}

const operations = new Map([
  ["baseline", "基线"], ["measure", "测量"], ["compare", "对比"], ["verify", "验证"], ["report", "报告"],
]);

function approvedSteps(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > operations.size) throw new MemoryDenied();
  const steps = value.map(step => field(step));
  if (!steps.every(step => operations.has(step)) || new Set(steps).size !== steps.length) throw new MemoryDenied();
  return steps;
}

function methodSteps(claim: string, kind: string, input: unknown) {
  if (claim === "method" && kind === "procedural") return approvedSteps(input);
  if (claim === "method" || input !== undefined) throw new MemoryDenied();
}

/** 只从白名单生成方法摘要，拒绝夹带原文、主题或项目条件。 */
export function sharedMethod(id: string, version: number, expiresAt: string, input: unknown): Note {
  const steps = approvedSteps(input);
  const content = steps.map(step => operations.get(step)).join("、");
  return {
    id, source: "shared_method", version, expiresAt, kind: "procedural", claim: "method",
    scope: "project", status: "human_confirmed", subject: "已获准方法 " + content, content, steps,
  };
}

function verifyClaim(claim: string, kind: string, scope: string) {
  if (scope === "global" && claim !== "preference") throw new MemoryDenied();
  if (claim === "commitment" && kind !== "prospective") throw new MemoryDenied();
}

export function record(access: MemoryAccess, input: Record<string, unknown>): Note {
  checkFields(input, ["scope", "kind", "subject", "content", "claim", "condition", "expiresAt", "steps", "workflowTaskId"]);
  const scope = scopes.find(value => value === input.scope);
  const kind = kinds.find(value => value === input.kind);
  const claim = claims.find(value => value === input.claim);
  if (!scope || !access.keys[scope] || !kind || !claim) throw new MemoryDenied();
  verifyClaim(claim, kind, scope);
  return {
    id: randomUUID(), source: access.taskId, version: 1, scope, kind, claim,
    steps: methodSteps(claim, kind, input.steps),
    condition: input.condition === undefined ? undefined : field(input.condition),
    expiresAt: input.expiresAt === undefined ? undefined : future(input.expiresAt),
    status: claim === "hypothesis" ? "hypothesis" : "observation",
    subject: field(input.subject), content: field(input.content, 2048),
  };
}

export function experience(
  access: MemoryAccess, scope: unknown, goal: string, evidence: NonNullable<Note["evidence"]>,
): Note {
  if (scope !== "agent" && scope !== "task" && scope !== "project") throw new MemoryDenied();
  const outcome = evidence.passed ? "验收通过" : "未通过验收";
  return {
    id: randomUUID(), source: access.taskId, scope, kind: "episodic", claim: "experience",
    evidence, status: "supported", subject: goal.slice(0, 128), version: 1, content: "实验作业" + outcome,
  };
}

export function revise(note: Note, action: "confirm" | "archive" | "forget") {
  const { id, source, version } = note;
  if (action === "forget") return { id, source, status: "deleted", version: version + 1 };
  if (note.status === "retired") throw new MemoryDenied(409);
  if (action === "confirm" && note.status !== "observation") throw new MemoryDenied(409);
  return { ...note, status: action === "archive" ? "retired" : "human_confirmed", version: version + 1 };
}

export function fingerprint(access: MemoryAccess, note: Note) {
  const scope = note.scope === "global" ? access.writer : access.keys[note.scope];
  const text = note.content.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
  return createHash("sha256").update(JSON.stringify([scope, text, note.evidence?.jobId])).digest("hex");
}

function topic(note: Note) {
  return JSON.stringify([note.scope, note.claim, note.subject.toLowerCase(), note.condition]);
}

export function topicHash(note: Note) {
  return createHash("sha256").update(topic(note)).digest("hex");
}

function current(note: Note) {
  return (!note.expiresAt || Date.parse(note.expiresAt) > Date.now()) && note.status !== "retired";
}

function reliable(note: Note) {
  return note.status === "human_confirmed" || note.status === "verified";
}

export function permitMethod(note: Note, expiresAt: string) {
  if (note.scope !== "project" || note.claim !== "method" || !note.steps || !current(note)) throw new MemoryDenied(409);
  if (!reliable(note) || note.condition || (note.expiresAt && expiresAt > note.expiresAt)) throw new MemoryDenied(409);
}

export function replacement(choice: Note, prior: Note) {
  if (choice.id === prior.id || topic(choice) !== topic(prior)) throw new MemoryDenied(409);
  if (![choice, prior].every(n => reliable(n) && current(n))) throw new MemoryDenied(409);
  return { ...choice, replaces: prior.id, version: choice.version + 1 };
}

function activeVersions(notes: Note[]) {
  const active = notes.filter(current);
  const counts = new Map<string, number>();
  for (const note of active.filter(reliable)) {
    const key = topic(note);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const note of active) {
    if (reliable(note) && (counts.get(topic(note)) ?? 0) > 1) note.status = "disputed";
  }
  return active;
}

export function related(source: Note, target: Note, taskId: string) {
  if (source.scope !== target.scope || source.scope === "global") throw new MemoryDenied(403);
  if (source.id === target.id || !current(source) || !current(target)) throw new MemoryDenied(409);
  source.version++;
  source.relation = {
    targetId: target.id, targetVersion: target.version, type: "correlates",
    status: "hypothesis", source: taskId, basis: "inferred",
  };
  return source;
}

function score(note: Note, query: string, model: boolean) {
  const subject = note.subject.toLowerCase();
  const content = note.content.toLowerCase();
  if (subject === query || content === query) return 3;
  if (subject.includes(query) || content.includes(query)) return 2;
  if (model && query.includes(subject)) return 2;
  if (note.source === "shared_method" && content.split("、").some(term => query.includes(term))) return 1;
  return 0;
}

function withRelations(matches: Note[], active: Note[]) {
  const visible = new Map(active.map(note => [note.id, note]));
  const result = new Map(matches.map(note => [note.id, note]));
  for (const note of matches) {
    if (!note.relation) continue;
    const target = visible.get(note.relation.targetId);
    if (target?.version !== note.relation.targetVersion) delete note.relation;
    else if (!result.has(target.id)) {
      const { relation: _prior, ...visibleTarget } = target;
      result.set(target.id, { ...visibleTarget, via: note.id });
    }
  }
  return [...result.values()].slice(0, 10);
}

export function selectNotes(notes: Note[], query: string, purpose: unknown) {
  if (purpose !== "review" && purpose !== "model") throw new MemoryDenied();
  const model = purpose === "model";
  const active = activeVersions(notes);
  const candidates = model ? active.filter(reliable) : active;
  const needle = query.toLowerCase();
  const matches = candidates.map(note => ({ note, rank: score(note, needle, model) }))
    .filter(hit => hit.rank > 0).sort((a, b) => b.rank - a.rank)
    .slice(0, model ? 3 : 10).map(hit => hit.note);
  if (!model) return withRelations(matches, active);
  for (const note of matches) delete note.relation;
  return matches;
}
