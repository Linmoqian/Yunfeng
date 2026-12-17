/* 记忆管理与检索，使用频率不作为可靠性证据。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */

import { createHash, randomUUID } from "node:crypto";
import { localAccess, type MemoryTask, type Note } from "../../runtime/memory.js";
import type { MemoryStore } from "./store.js";
import {
  type Memory,
  type MemoryConfidence,
  type MemoryKind,
  type MemoryScope,
  type MemorySource,
  type NewMemory,
} from "./types.js";

export interface AddMemoryOptions {
  source?: MemorySource;
  scope?: MemoryScope;
  projectKey?: string;
  topics?: string[];
  subject?: string;
  /** 来源引用（如 sessionId），用于去重与追溯 */
  refId?: string;
  /** 测试/导入用：固定 id */
  id?: string;
}

export interface RetrieveOptions {
  topics?: string[];
  projectKey?: string;
  limit?: number;
  kinds?: MemoryKind[];
}

export interface ListOptions {
  kind?: MemoryKind;
  confidence?: MemoryConfidence;
  q?: string;
  projectKey?: string;
}

export class MemoryService {
  constructor(private readonly store: MemoryStore) {}

  get enabled() { return process.env.YUNFENG_DISABLE_MEMORY_PLUGIN !== "1"; }

  /** 写入一条记忆；user_explicit 直接确认，其余落候选。 */
  add(input: NewMemory, options: AddMemoryOptions = {}): Memory {
    const now = new Date().toISOString();
    const source = options.source ?? "agent_inferred";
    const base = {
      id: options.id ?? randomUUID(),
      content: input.content.trim(),
      source,
      scope: options.scope ?? "global",
      confidence: (source === "user_explicit" ? "confirmed" : "candidate") as MemoryConfidence,
      topics: dedupe(options.topics ?? extractTopics(input.content)),
      explicitTopics: options.topics !== undefined,
      projectKey: options.projectKey,
      refId: options.refId,
      subject: options.subject,
      createdAt: now,
      lastUsedAt: now,
      useCount: 0,
      schemaVersion: 1 as const,
    };
    const memory: Memory =
      input.kind === "procedure"
        ? { ...base, kind: "procedure", steps: input.steps }
        : input.kind === "episode"
          ? { ...base, kind: "episode", lesson: input.lesson }
          : { ...base, kind: input.kind };
    this.store.append(memory);
    return memory;
  }

  /** 检索相关记忆：topics 为强过滤，projectKey 为范围过滤，按置信度/项目/新鲜度排序。 */
  retrieve(options: RetrieveOptions = {}): Memory[] {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const topics = options.topics ?? [];
    const projectKey = options.projectKey;

    let memories = this.store.findAll();
    if (options.kinds?.length) {
      const kinds = new Set(options.kinds);
      memories = memories.filter((m) => kinds.has(m.kind));
    }
    if (projectKey) {
      memories = memories.filter((m) => m.scope === "global" || m.projectKey === projectKey);
    }
    if (topics.length > 0) {
      const topicSet = new Set(topics);
      memories = memories.filter((m) => m.topics.some((t) => topicSet.has(t)));
    }

    memories.sort((a, b) => rank(b, topics, projectKey) - rank(a, topics, projectKey));
    return memories.slice(0, limit);
  }

  /** 按项目、可信来源、相关性和事项选择模型可用的知识。 */
  effective(project: string | undefined, prompt: string): Memory[] {
    const seen = new Set<string>();
    const input = prompt.toLowerCase();
    const matching = this.store.findAll().filter(m =>
      m.confidence === "confirmed" && (m.source === "user_explicit" || m.confirmedAt)
      && (m.scope === "global" || (project && m.scope === "project" && m.projectKey === project))
      && (m.kind === "preference" || m.topics.some(t => input.includes(t.toLowerCase())))
    );
    matching.sort((a,b) => Number(b.scope === "project") - Number(a.scope === "project")
      || (b.correctedAt ?? b.createdAt).localeCompare(a.correctedAt ?? a.createdAt));
    return matching.filter(m => {
      if (!m.subject) return true;
      const key = m.kind + ":" + m.subject;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0,8);
  }

  private modelSources(task: MemoryTask, goal: string) {
    if (!this.enabled || task.assignment || task.runtime?.business === "team") return [];
    const access = localAccess(task);
    const notes = access ? this.store.scoped.search(access, goal, "model") : [];
    const managed = notes.map(({ id, scope, source, version, kind, status, condition, content }) =>
      ({ id, scope, source, version, kind, confidence: status, content: condition ? "适用条件为" + condition + "。" + content : content }));
    const legacy = this.effective(task.projectKey, goal).map(({ id, scope, source, kind, confidence, content }) => ({
      id, scope, source, kind, confidence, content,
      version: createHash("sha256").update(JSON.stringify([id, scope, source, kind, content])).digest("hex"),
    }));
    return [...managed, ...legacy].slice(0, 8);
  }

  /** 检查点和历史只存引用。 */
  forTask(task: MemoryTask, goal: string) {
    return this.modelSources(task, goal).map(({ id, scope, source, version }) => ({ id, scope, source, version }));
  }

  /** 老快照可能包含整条记忆，历史引用只取可公开字段。 */
  references(items: unknown[]) {
    const refs: Array<{ id: string; scope: Note["scope"]; source: string; version?: number | string }> = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const { id, scope, source, version } = item as Record<string, unknown>;
      if (typeof id !== "string" || typeof source !== "string" || !validScope(scope)) continue;
      refs.push({ id, scope, source, version: typeof version === "number" || typeof version === "string" ? version : undefined });
    }
    return refs;
  }

  /** 决策与规划各自重新核验当前可见范围，过期的旧快照不能提供正文。 */
  forModel(task: MemoryTask & { autonomy?: { goal: string } }, references: unknown[]) {
    if (!references.length || !task.autonomy?.goal) return [];
    const revisions = new Map(this.references(references).map(ref => [ref.id, ref.version]));
    return this.modelSources(task, task.autonomy.goal).filter(note => revisions.get(note.id) === note.version);
  }

  /** 列出记忆（管理界面用），按更新时间倒序。 */
  list(options: ListOptions = {}): Memory[] {
    let memories = this.store.findAll();
    if (options.kind) memories = memories.filter((m) => m.kind === options.kind);
    if (options.confidence) memories = memories.filter((m) => m.confidence === options.confidence);
    if (options.projectKey) {
      memories = memories.filter((m) => m.scope === "global" || m.projectKey === options.projectKey);
    }
    if (options.q) {
      const needle = options.q.toLowerCase();
      memories = memories.filter((m) =>
        m.content.toLowerCase().includes(needle) ||
        m.topics.some((t) => t.toLowerCase().includes(needle)),
      );
    }
    memories.sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt));
    return memories;
  }

  /** 有明确反馈时按身份纠正，保留最初来源与证据引用。 */
  correct(id: string, content: string): Memory | undefined {
    return this.store.update(id, m => {
      m.originalSource ??= m.source;
      m.source = "user_explicit";
      m.confidence = "confirmed";
      m.content = content;
      m.correctedAt = new Date().toISOString();
      if (!m.explicitTopics) m.topics = extractTopics(content);
    });
  }

  /** 反馈只附加到已有的项目经历，不提升置信度或覆盖执行结果。 */
  feedback(projectKey: string, refId: string, message: string) {
    const record = this.store.findAll().find(m=>m.kind==="episode" && m.scope==="project" && m.projectKey===projectKey && m.refId===refId);
    return record && this.store.update(record.id, m=>{m.feedback=message;});
  }

  /** 显式确认记忆（candidate → confirmed）。 */
  confirm(id: string): Memory | undefined {
    const memory = this.store.get(id);
    if (!memory) return undefined;
    if (memory.confidence === "confirmed" && (memory.source === "user_explicit" || memory.confirmedAt)) return memory;
    return this.store.update(id, (m) => {
      m.confidence = "confirmed";
      m.confirmedAt = new Date().toISOString();
    });
  }

  /** 遗忘（永久删除）记忆。 */
  forget(id: string): boolean {
    return this.store.delete(id);
  }

  /** 记录使用频率和主题，保留原有确认状态。 */
  touch(id: string, extraTopics: string[] = []): Memory | undefined {
    const memory = this.store.get(id);
    if (!memory) return undefined;
    return this.store.update(id, (m) => {
      m.useCount += 1;
      if (extraTopics.length > 0) {
        m.topics = dedupe([...m.topics, ...extraTopics]);
      }
    });
  }

  get(id: string): Memory | undefined {
    return this.store.get(id);
  }

  findAll(): Memory[] {
    return this.store.findAll();
  }
}

function validScope(scope: unknown): scope is Note["scope"] {
  return scope === "project" || scope === "global" || scope === "team" || scope === "agent" || scope === "task";
}

/** 排序评分：置信度 > 项目匹配 > 主题匹配（均为加性权重）。 */
function rank(memory: Memory, topics: string[], projectKey?: string): number {
  let score = 0;
  if (memory.confidence === "confirmed") score += 1000;
  if (projectKey && memory.scope === "project" && memory.projectKey === projectKey) score += 500;
  if (topics.length > 0) {
    const topicSet = new Set(topics);
    score += memory.topics.filter((t) => topicSet.has(t)).length * 100;
  }
  return score;
}

/** 主题提取：中文/英文单词切分（第一版简单实现，不做 NLP）。 */
function extractTopics(content: string): string[] {
  const tokens = content
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && t.length <= 24);
  return dedupe(tokens.slice(0, 16));
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}
