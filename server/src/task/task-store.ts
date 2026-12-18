// TaskStore：任务领域状态的持久化与事件日志。
// 新工作流使用 runtime.sqlite，保留原任务的 JSON 和科研图存储读取能力。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

import { ResearchGraphStore } from "../research/decision/store.js";
import { createProgress, type RuntimeProgress } from "../runtime/progress.js";
import { readLegacyTasks } from "../runtime/storage/legacy.js";
import { RuntimeCheckpoints } from "../runtime/storage/checkpoints.js";
import { validateRelations } from "../research/decision/relations.js";
import type { ResearchEvent } from "../research/hooks/types.js";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TaskEvent, TaskEventName, TaskIntervention, TaskSource, TaskState } from "./types.js";
import { InternalOperationStore, type SubmissionReservation, type WakeClaim, type WakeIntent } from "./internal-operation-store.js";

const YUNFENG_DIR = ".lin";
const TASKS_DIR = "tasks";

export function getYunfengDataDir(): string {
  const override = process.env.YUNFENG_DATA_DIR;
  if (override) return path.resolve(override);
  return path.join(process.env.YUNFENG_RUNTIME_HOME?.trim() || homedir(), YUNFENG_DIR);
}

export function getTasksDir(dataDir = getYunfengDataDir()): string {
  return path.join(dataDir, TASKS_DIR);
}

function taskDirPath(dataDir: string, taskId: string): string {
  return path.join(getTasksDir(dataDir), taskId);
}

export function statePath(dataDir: string, taskId: string): string {
  return path.join(taskDirPath(dataDir, taskId), "state.json");
}

export function eventsPath(dataDir: string, taskId: string): string {
  return path.join(taskDirPath(dataDir, taskId), "events.jsonl");
}

/** 回读事件日志的最后一个 seq，用于重启后恢复 lastEventSeq。 */
export function readLastEventSeq(dataDir: string, taskId: string): number {
  const file = eventsPath(dataDir, taskId);
  if (!existsSync(file)) return 0;
  let lastSeq = 0;
  let buffer = "";
  try {
    const fd = openSync(file, "r");
    const chunks: Buffer[] = [];
    const maxBytes = 64 * 1024;
    let position = 0;
    while (position < maxBytes) {
      const chunk = Buffer.allocUnsafe(4096);
      const bytesRead = readSync(fd, chunk, 0, chunk.length, position);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      position += bytesRead;
    }
    closeSync(fd);
    buffer = Buffer.concat(chunks).toString("utf8");
  } catch {
    return lastSeq;
  }
  const lines = buffer.split("\n").filter(Boolean);
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as { seq?: number };
      if (typeof parsed.seq === "number" && parsed.seq > lastSeq) lastSeq = parsed.seq;
    } catch {
      // 忽略损坏行
    }
  }
  return lastSeq;
}



export interface TaskStoreOptions {
  dataDir?: string;
  now?: () => string;
}

export type TaskStateVisitor = (task: TaskState) => void;

/**
 * TaskStore 按任务选择权威存储，保留旧入口并隔离持久化执行与历史读取。
 * 实例共享底层同步文件操作；事件日志追加由 TaskEventHub 调用。
 */
export class TaskStore {
  private readonly dataDir: string;
  private readonly now: () => string;
  private readonly research: ResearchGraphStore;
  readonly checkpoints: RuntimeCheckpoints;
  onCheckpoint?: (event: TaskEvent) => void;
  private operationStore?: InternalOperationStore;
  private readonly states = new Map<string, TaskState>();
  private readonly seqByTask = new Map<string, number>();

  private get operations(): InternalOperationStore {
    return this.operationStore ??= new InternalOperationStore(this.dataDir, this.now);
  }

  /** 同一调用范围和请求标识的 pending 记录需要核对，不具备重新执行资格。 */
  reserveSubmission(scope: string, requestId: string, fingerprint: string): SubmissionReservation {
    return this.operations.reserveSubmission(scope, requestId, fingerprint);
  }

  completeSubmission(scope: string, requestId: string, taskId: string): void {
    if (!this.get(taskId)) throw new Error("交办回执的任务尚未保存");
    this.operations.completeSubmission(scope, requestId, taskId);
  }

  registerWakeIntent(taskId: string, key: string, event: ResearchEvent, availableAt?: string): boolean {
    if (!this.get(taskId)) throw new Error("唤起意图的任务不存在");
    return this.operations.registerWakeIntent(taskId, key, event, availableAt);
  }

  listWakeIntents(taskId?: string): WakeIntent[] {
    return this.operations.listWakeIntents(taskId);
  }

  claimWakeIntent(taskId: string, key: string): WakeClaim | undefined {
    return this.operations.claimWakeIntent(taskId, key);
  }

  settleWakeIntent(taskId: string, key: string, claimToken: string, outcome: "complete" | "retry"): boolean {
    return this.operations.settleWakeIntent(taskId, key, claimToken, outcome);
  }

  recoverWakeIntents(): number {
    return this.operations.recoverWakeIntents();
  }

  constructor(options: TaskStoreOptions = {}) {
    this.dataDir = options.dataDir ?? getYunfengDataDir();
    this.now = options.now ?? (() => new Date().toISOString());
    const tasksDir = getTasksDir(this.dataDir);
    if (!existsSync(tasksDir)) mkdirSync(tasksDir, { recursive: true });
    this.research = new ResearchGraphStore(this.dataDir);
    this.checkpoints = new RuntimeCheckpoints(this.dataDir);
    for (const row of this.checkpoints.load()) {
      const state: TaskState = JSON.parse(String(row.snapshot));
      if (state.id !== row.id || state.runtime?.schemaVersion !== 1) throw Error("任务检查点版本或身份不匹配");
      state.lastEventSeq = Number(row.seq);
      this.states.set(state.id, state);
      this.seqByTask.set(state.id, state.lastEventSeq);
    }
    for (const old of readLegacyTasks(this.dataDir)) {
      if (this.states.has(old.id)) continue;
      const state: TaskState = { ...old, lastEventSeq: old.lastEventSeq ?? readLastEventSeq(this.dataDir, old.id) };
      this.states.set(state.id, state);
      this.seqByTask.set(state.id, state.lastEventSeq);
    }
  }

  private persist(state: TaskState): void {
    if (state.runtime) {
      if (state.autonomy?.decision) validateRelations(state.autonomy.decision);
      if (!state.runtime.version) mkdirSync(taskDirPath(this.dataDir, state.id), { recursive: true });
      const event = this.checkpoints.save(state, state.runtime);
      state.runtime = event.data;
      state.lastEventSeq = event.seq;
      this.seqByTask.set(state.id, event.seq);
      this.onCheckpoint?.(event);
      return;
    }
    if (state.mode === "research") { this.research.save(state); return; }
    const dir = taskDirPath(this.dataDir, state.id);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const target = statePath(this.dataDir, state.id);
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(state, null, 2), "utf8");
      renameSync(temp, target);
    } catch (error) {
      try {
        if (existsSync(temp)) unlinkSync(temp);
      } catch { /* ignore */ }
      throw error;
    }
  }

  create(seed: {
    sessionId: string;
    cwd: string;
    title: string;
    source: TaskSource;
    business?: RuntimeProgress["business"];
    agentId?: string;
    assignment?: TaskState["assignment"];
  }, initialize?: (state: TaskState) => void): TaskState {
    const now = this.now();
    const state: TaskState = {
      schemaVersion: 1,
      id: randomUUID(),
      sessionId: seed.sessionId,
      cwd: seed.cwd,
      title: seed.title.trim() || "未命名任务",
      source: seed.source,
      ...(seed.business ? { runtime: createProgress(seed.business, seed.agentId) } : {}),
      ...(seed.assignment ? { assignment: seed.assignment } : {}),
      status: seed.source === "history" ? "completed" : "waiting_input",
      phase: "unknown",
      currentAction: seed.assignment ? "等待成员接受指派" : "",
      activeToolNames: [],
      pendingApprovalIds: [],
      createdAt: now,
      updatedAt: now,
      lastEventSeq: 0,
    };
    initialize?.(state);
    this.seqByTask.set(state.id, 0);
    this.persist(state);
    this.states.set(state.id, state);
    return state;
  }

  /** 仅已登记任务可取得独立的工作空间目录。 */
  bioDirectory(taskId: string) {
    if (!this.get(taskId) || !/^[a-zA-Z0-9_-]+$/.test(taskId)) throw Error("任务不存在");
    return path.join(taskDirPath(this.dataDir, taskId), "bio");
  }

  get(taskId: string): TaskState | undefined {
    return this.states.get(taskId);
  }

  findBySession(sessionId: string): TaskState | undefined {
    for (const state of this.states.values()) {
      if (state.sessionId === sessionId) return state;
    }
    return undefined;
  }

  /** 原子更新任务状态；仅当快照仍是当前版本时写入。 */
  update(taskId: string, mutate: (state: TaskState) => void): TaskState | undefined {
    const state = this.states.get(taskId);
    if (!state) return undefined;
    const previous = structuredClone(state);
    try {
      mutate(state);
      state.updatedAt = this.now();
      this.persist(state);
    } catch (error) {
      for (const key of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[key];
      Object.assign(state, previous);
      throw error;
    }
    return state;
  }

  /** 本轮变更独立保存，文件正文基线不会进入公开任务快照或 SSE。 */
  readRoundChanges(taskId: string): import("./round-changes.js").RoundChanges | null {
    if (!this.get(taskId)) return null;
    const file = path.join(taskDirPath(this.dataDir, taskId), "round-changes.json");
    if (!existsSync(file)) return null;
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (value === null) return null;
    if (value.schemaVersion !== 1) throw new Error("不支持的单轮变更记录版本");
    return value;
  }

  writeRoundChanges(taskId: string, round: import("./round-changes.js").RoundChanges | null): void {
    if (!this.get(taskId)) throw new Error("任务不存在");
    const target = path.join(taskDirPath(this.dataDir, taskId), "round-changes.json");
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(round), { encoding: "utf8", mode: 0o600 });
      renameSync(temp, target);
    } finally { if (existsSync(temp)) unlinkSync(temp); }
  }

  /** 返回下一事件 seq（任务内递增，序列读取时自增）。 */
  reserveSeq(taskId: string): number {
    const current = this.seqByTask.get(taskId) ?? 0;
    const next = current + 1;
    this.seqByTask.set(taskId, next);
    return next;
  }

  /** 事件落盘后的游标提交；科研路径不复制整棵目标树，持久化失败不改内存。 */
  saveEventSequence(taskId: string, seq: number): void {
    const state = this.states.get(taskId);
    if (!state) return;
    if (state.runtime) { state.lastEventSeq = seq; return; }
    if (state.mode !== "research") { this.update(taskId, (task) => { task.lastEventSeq = seq; }); return; }
    const updatedAt = this.now();
    this.research.saveEventSequence(taskId, seq, updatedAt);
    state.lastEventSeq = seq; state.updatedAt = updatedAt;
  }

  appendEvent(event: TaskEvent): void {
    if (this.get(event.taskId)?.runtime) {
      try { this.checkpoints.append(event); }
      catch (error) { this.seqByTask.set(event.taskId, event.seq - 1); throw error; }
      return;
    }
    const file = eventsPath(this.dataDir, event.taskId);
    const dir = path.dirname(file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const fd = openSync(file, "a");
    try {
      writeSync(fd, `${JSON.stringify(event)}\n`, null, "utf8");
    } finally {
      closeSync(fd);
    }
  }

  readEvents(taskId: string, afterSeq = 0): TaskEvent[] {
    if (this.get(taskId)?.runtime) return this.checkpoints.events(taskId, afterSeq).map(raw => JSON.parse(raw));
    const file = eventsPath(this.dataDir, taskId);
    if (!existsSync(file)) return [];
    const events: TaskEvent[] = [];
    let content: string;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      return events;
    }
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as TaskEvent;
        if (typeof event.seq === "number" && event.seq > afterSeq) events.push(event);
      } catch {
        // 忽略损坏行
      }
    }
    return events;
  }

  findAll(): TaskState[] {
    return [...this.states.values()];
  }

  // ---------------------------------------------------------------------------
  // 介入请求持久化（审批待处理项在刷新后保持，重启后由 runtime 标失效）
  // ---------------------------------------------------------------------------

  private interventionsPath(taskId: string): string {
    return path.join(getTasksDir(this.dataDir), taskId, "interventions.jsonl");
  }

  listInterventions(taskId: string): TaskIntervention[] {
    const file = this.interventionsPath(taskId);
    if (!existsSync(file)) return [];
    const result: TaskIntervention[] = [];
    try {
      const content = readFileSync(file, "utf8");
      for (const line of content.split("\n")) {
        if (!line.trim()) continue;
        try {
          result.push(JSON.parse(line) as TaskIntervention);
        } catch { /* 忽略损坏行 */ }
      }
    } catch {
      return [];
    }
    return result;
  }

  appendIntervention(intervention: TaskIntervention): void {
    const file = this.interventionsPath(intervention.taskId);
    const dir = path.dirname(file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const fd = openSync(file, "a");
    try {
      writeSync(fd, `${JSON.stringify(intervention)}\n`, null, "utf8");
    } finally {
      closeSync(fd);
    }
  }

  updateIntervention(intervention: TaskIntervention): void {
    // 重写整个文件以更新状态
    const file = this.interventionsPath(intervention.taskId);
    const all = this.listInterventions(intervention.taskId).map((item) =>
      item.id === intervention.id ? intervention : item,
    );
    const dir = path.dirname(file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const temp = `${file}.tmp`;
    writeFileSync(temp, all.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf8");
    renameSync(temp, file);
  }
}

