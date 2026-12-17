/* 移动端任务与模型请求、事件流和工作区数据接口
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
// 网关 API 客户端：移动端只通过 yunfeng-gateway 访问电脑侧 Agent。
// REST 使用 Bearer token；SSE 因 EventSource 无法设置请求头，token 走 query。

import type {
  GatewayHealth,
  ModelsData,
  SessionMessage,
  TaskCommand,
  TaskIntervention,
  TaskListResponse,
  TaskState,
  TaskSnapshot,
  TaskModelRef,
  TaskStreamEvent,
} from "./types";

export interface NewTaskOptions { cwd?: string; model?: TaskModelRef }
export interface TaskQuery {
  q?: string;
  cursor?: string;
  status?: string;
  archived?: "true" | "false";
  limit?: number;
}

export type WorkspaceClient = Pick<GatewayClient,
  "loadTasks" | "createTask" | "renameTask" | "loadTaskConversation" | "sendTaskCommand" |
  "loadTaskInterventions" | "resolveIntervention" | "loadModels" | "subscribeTaskEvents" | "subscribeTaskSummary"
> & Partial<Pick<GatewayClient, "watchTask" | "loadTaskSnapshot">>;

export interface GatewaySettings {
  baseUrl: string;
  token: string;
}

export interface TaskWrite { taskId: string; expectedGeneration: number; idempotencyKey: string }

export function taskWrite(task: TaskState): TaskWrite | undefined {
  if (!task.runtime) return;
  const idempotencyKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
  return { taskId: task.id, expectedGeneration: task.serviceGeneration ?? task.runtime.generation, idempotencyKey };
}

interface TaskObserver {
  snapshot(info: TaskSnapshot): void | Promise<void>;
  event(event: TaskStreamEvent): void;
  connected(online: boolean): void;
}

function taskFrame(frame: string, taskId: string) {
  const lines = frame.split(/\r?\n/);
  const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n");
  if (!data) return;
  const event = JSON.parse(data) as TaskStreamEvent;
  const id = lines.find(line => line.startsWith("id:"))?.slice(3).trim();
  if (event.taskId !== taskId || !Number.isSafeInteger(event.seq) || String(event.seq) !== id) {
    throw Error("事件与任务身份不匹配");
  }
  return event;
}

function eventSink(info: TaskSnapshot, observer: TaskObserver) {
  let cursor = info.task.lastEventSeq;
  return (frame: string) => {
    const event = taskFrame(frame, info.task.id);
    if (!event || event.seq === undefined || event.seq <= cursor) return;
    if (event.seq !== cursor + 1) throw Error("任务事件需要补齐");
    if (event.type === "runtime_checkpoint") {
      const progress = event.data as TaskState["runtime"];
      if (progress?.generation !== info.generation || progress.workflowId !== info.task.runtime?.workflowId) {
        throw Error("任务已换代");
      }
    }
    cursor = event.seq;
    observer.event(event);
  };
}

async function readEvents(response: Response, info: TaskSnapshot, observer: TaskObserver) {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    throw Error("任务事件暂时不可用");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const accept = eventSink(info, observer);
  let buffer = "";
  try {
    observer.connected(true);
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      buffer += part.value;
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      frames.forEach(accept);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function writeBody(taskId: string, data: object, guard?: TaskWrite) {
  if (!guard) return JSON.stringify(data);
  if (guard.taskId !== taskId) throw Error("任务身份已变化，请重新核对");
  const { expectedGeneration, idempotencyKey } = guard;
  if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1 || !idempotencyKey) throw Error("请先同步任务");
  return JSON.stringify({ ...data, expectedGeneration, idempotencyKey });
}

const BASE_URL_KEY = "yf-gateway-base-url";
const TOKEN_KEY = "yf-gateway-token";

export function loadGatewaySettings(storage: Storage = localStorage): GatewaySettings {
  return {
    baseUrl: (storage.getItem(BASE_URL_KEY) ?? "").trim().replace(/\/+$/, ""),
    token: (storage.getItem(TOKEN_KEY) ?? "").trim(),
  };
}

export function saveGatewaySettings(settings: GatewaySettings, storage: Storage = localStorage): void {
  storage.setItem(BASE_URL_KEY, settings.baseUrl.trim().replace(/\/+$/, ""));
  storage.setItem(TOKEN_KEY, settings.token.trim());
}

export function isGatewayConfigured(settings: GatewaySettings): boolean {
  return settings.baseUrl.length > 0 && settings.token.length > 0;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof body.error === "string") return body.error;
    if (typeof body.error === "object" && body.error && typeof body.error.message === "string") {
      return body.error.message;
    }
    if (typeof body.message === "string") return body.message;
  } catch {
    // ignore malformed body
  }
  return `HTTP ${response.status}`;
}

export class GatewayClient {
  constructor(
    public readonly baseUrl: string,
    public readonly token: string,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      throw new Error(await readError(response));
    }
    if (response.status === 202) throw Error("请求仍在处理中，请稍后核对任务");
    return (await response.json()) as T;
  }

  checkHealth(): Promise<GatewayHealth> {
    return fetch(`${this.baseUrl}/health`).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as GatewayHealth;
    });
  }

  /** 公开网关存活与通过当前凭据访问电脑是两件事。 */
  async loadServerStatus(signal?: AbortSignal) {
    const info = await this.request<{ ok: boolean; runtimeGeneration: number }>("/api/health", { signal });
    if (!info.ok || !Number.isSafeInteger(info.runtimeGeneration) || info.runtimeGeneration < 1) {
      throw Error("电脑尚未提供可核对的服务代次");
    }
    return info.runtimeGeneration;
  }

  async loadTaskSnapshot(taskId: string, signal?: AbortSignal): Promise<TaskSnapshot> {
    const generation = await this.loadServerStatus(signal);
    const { task } = await this.request<{ task: TaskState }>(`/api/tasks/${encodeURIComponent(taskId)}`, { signal });
    if (task?.id !== taskId || !Number.isSafeInteger(task.lastEventSeq) || task.lastEventSeq < 0) {
      throw Error("任务身份或事件编号无效，请重新同步");
    }
    return { task, generation };
  }

  loadTasks(query: TaskQuery = {}): Promise<TaskListResponse> {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.status) params.set("status", query.status);
    if (query.archived) params.set("archived", query.archived);
    if (query.cursor) params.set("cursor", query.cursor);
    if (query.limit) params.set("limit", String(query.limit));
    const qs = params.toString();
    return this.request<TaskListResponse>(`/api/tasks${qs ? `?${qs}` : ""}`);
  }

  /** 创建任务；未给消息时创建空白对话，首条消息可随后发送。 */
  createTask(message = "", options: NewTaskOptions = {}): Promise<{ task: TaskState; sessionId: string }> {
    return this.request<{ task: TaskState; sessionId: string }>("/api/tasks", {
      method: "POST",
      body: JSON.stringify({ ...options, message: message || undefined }),
    });
  }

  async loadTaskConversation(taskId: string): Promise<SessionMessage[]> {
    const data = await this.request<{ context?: { messages?: SessionMessage[]; entryIds?: string[] } }>(
      `/api/tasks/${encodeURIComponent(taskId)}/conversation?deferMedia`,
    );
    const messages = Array.isArray(data.context?.messages) ? data.context.messages : [];
    const entryIds = Array.isArray(data.context?.entryIds) ? data.context.entryIds : [];
    return messages.map((message, index) => ({
      ...(message && typeof message === "object" ? message : { role: "assistant", content: message }),
      id: message.id ?? entryIds[index] ?? `message-${index}`,
    }));
  }

  async sendTaskCommand(taskId: string, command: TaskCommand, guard?: TaskWrite): Promise<unknown> {
    return this.request(`/api/tasks/${encodeURIComponent(taskId)}/commands`, {
      method: "POST",
      body: writeBody(taskId, command, guard),
    });
  }

  async renameTask(taskId: string, name: string, guard?: TaskWrite): Promise<TaskState> {
    const data = await this.request<{ task?: TaskState; duplicate?: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: writeBody(taskId, { name }, guard),
    });
    if (data.duplicate) return (await this.loadTaskSnapshot(taskId)).task;
    if (data.task?.id !== taskId) throw Error("重命名回执与任务身份不一致");
    return data.task;
  }

  loadTaskInterventions(taskId: string): Promise<TaskIntervention[]> {
    return this.request<{ interventions: TaskIntervention[] }>(
      `/api/tasks/${encodeURIComponent(taskId)}/interventions`,
    ).then((data) => data.interventions ?? []);
  }

  async resolveIntervention(
    taskId: string,
    requestId: string,
    decision: "approve" | "reject",
    value?: string,
    guard?: TaskWrite,
  ): Promise<void> {
    return this.request(
      `/api/tasks/${encodeURIComponent(taskId)}/interventions/${encodeURIComponent(requestId)}`,
      {
        method: "POST",
        body: writeBody(taskId, { decision, ...(value ? { value } : {}) }, guard),
      },
    ).then(() => undefined);
  }

  loadModels(): Promise<ModelsData> {
    return this.request<ModelsData>("/api/models");
  }

  /** 断线只重读快照和增量，订阅生命周期不保留任何写入请求。 */
  watchTask(taskId: string, observer: TaskObserver): () => void {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 500;
    const follow = async () => {
      try {
        const info = await this.loadTaskSnapshot(taskId, signal);
        if (signal.aborted) return;
        await observer.snapshot(info);
        if (signal.aborted) return;
        const path = `/api/tasks/${encodeURIComponent(taskId)}/events?afterSeq=${info.task.lastEventSeq}`;
        const response = await fetch(this.baseUrl + path, {
          headers: { Authorization: "Bearer " + this.token, Accept: "text/event-stream" },
          redirect: "error", signal,
        });
        if (response.ok) delay = 500;
        await readEvents(response, info, observer);
      } catch {
        // 断流、游标异常和代次变化均先重新读取权威快照。
      }
      if (signal.aborted) return;
      observer.connected(false);
      timer = setTimeout(follow, delay);
      delay = Math.min(8000, delay * 2);
    };
    void follow();
    return () => { controller.abort(); clearTimeout(timer); };
  }

  /**
   * 订阅任务事件流。返回取消函数。
   * EventSource 会自动按 Last-Event-ID 重连，断线事件通过 onConnectionChange(false) 通知。
   */
  subscribeTaskEvents(
    taskId: string,
    onEvent: (event: TaskStreamEvent) => void,
    onConnectionChange?: (connected: boolean) => void,
  ): () => void {
    const url = `${this.baseUrl}/api/tasks/${encodeURIComponent(taskId)}/events?token=${encodeURIComponent(this.token)}`;
    const source = new EventSource(url);
    source.onopen = () => onConnectionChange?.(true);
    source.onmessage = (message) => {
      try {
        onEvent(JSON.parse(message.data) as TaskStreamEvent);
      } catch {
        onConnectionChange?.(false);
      }
    };
    source.onerror = () => onConnectionChange?.(false);
    return () => source.close();
  }

  /** 订阅全局任务摘要事件流，用于任务列表轻量刷新。 */
  subscribeTaskSummary(
    onEvent: (event: TaskStreamEvent) => void,
    onConnectionChange?: (connected: boolean) => void,
  ): () => void {
    const url = `${this.baseUrl}/api/tasks/events?token=${encodeURIComponent(this.token)}`;
    const source = new EventSource(url);
    source.onopen = () => onConnectionChange?.(true);
    source.onmessage = (message) => {
      try {
        onEvent(JSON.parse(message.data) as TaskStreamEvent);
      } catch {
        onConnectionChange?.(false);
      }
    };
    source.onerror = () => onConnectionChange?.(false);
    return () => source.close();
  }
}
