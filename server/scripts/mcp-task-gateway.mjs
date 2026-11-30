// 通过 stdio 提供单项目任务摘要和经本机授权的待确认交办。
// Created on 2026-11-30
// @author: https://github.com/Linmoqian

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_FRAME_BYTES = 16 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_EVENTS = 50;
const REQUEST_TIMEOUT_MS = 2000;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,128}$/;
const SUBMISSION_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const STATUS = new Set(["running", "waiting_input", "waiting_approval", "failed", "completed", "archived"]);
const PHASE = new Set(["understanding", "planning", "implementing", "verifying", "committing", "done", "unknown"]);
const RESEARCH_PHASE = new Set(["OBSERVING", "PLANNING", "EXECUTING", "WAITING", "REFLECTING", "PAUSED", "COMPLETED", "FAILED"]);
const VISIBLE_EVENT = new Set(["task_updated", "approval_requested", "approval_resolved", "run_failed", "run_settled"]);

const taskIdProperty = { type: "string", pattern: IDENTIFIER.source };
const TOOLS = [
  {
    name: "task_read",
    description: "读取已授权项目的单个任务状态摘要及事件游标。",
    inputSchema: { type: "object", properties: { taskId: taskIdProperty }, required: ["taskId"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "task_events",
    description: "从 task_read 或上一次 task_events 的游标有界续读单任务状态事件摘要。",
    inputSchema: {
      type: "object",
      properties: { taskId: taskIdProperty, cursor: { type: "string", maxLength: 128 }, limit: { type: "integer", minimum: 1, maximum: MAX_EVENTS } },
      required: ["taskId", "cursor"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];
const SUBMIT_TOOL = {
  name: "task_submit",
  description: "在固定授权项目保存待工程师确认并开始的任务。用同一个请求标识重试相同内容。",
  inputSchema: {
    type: "object",
    properties: {
      projectId: taskIdProperty, requestId: taskIdProperty,
      goal: { type: "string", minLength: 1, maxLength: 4000 },
      mode: { type: "string", enum: ["development", "research"] },
    },
    required: ["projectId", "requestId", "goal", "mode"], additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const ERRORS = {
  INVALID_INPUT: "参数无效。",
  ACCESS_DENIED: "任务不存在或不在当前授予的项目范围内。",
  RESYNC_REQUIRED: "事件游标无法续读，请重新读取任务快照。",
  RETRY_LATER: "本机任务服务暂时无法提供状态摘要。",
  REQUEST_CONFLICT: "同一个请求标识已绑定不同的内容。",
  OUTCOME_UNKNOWN: "暂时无法确认交办结果。使用同一请求标识和相同参数查询，避免另建任务。",
};

class TaskGatewayError extends Error {
  constructor(code, requestId) {
    super(ERRORS[code]);
    this.code = code;
    this.requestId = requestId;
  }
}

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const numericSequence = (value) => Number.isSafeInteger(value) && value >= 0;
const isoTime = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ? value : null;
const known = (values, value) => values.has(value) ? value : null;

function snapshot(projectId, task) {
  return {
    projectId, taskId: task.id,
    mode: task.mode === "development" || task.mode === "research" ? task.mode : null,
    status: known(STATUS, task.status),
    phase: known(PHASE, task.phase),
    researchPhase: known(RESEARCH_PHASE, task.autonomy?.phase),
    pendingApprovalCount: Array.isArray(task.pendingApprovalIds) ? task.pendingApprovalIds.length : null,
    updatedAt: isoTime(task.updatedAt), completedAt: isoTime(task.completedAt), archivedAt: isoTime(task.archivedAt),
  };
}

async function* boundedBody(response, errorCode) {
  const reader = response.body?.getReader();
  if (!reader) throw new TaskGatewayError(errorCode);
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new TaskGatewayError(errorCode);
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readJson(response) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  for await (const chunk of boundedBody(response, "RETRY_LATER")) text += decoder.decode(chunk, { stream: true });
  return JSON.parse(text + decoder.decode());
}

function cursorCodec(projectId, root) {
  const secret = randomBytes(32);
  function signature(taskId, sequence) {
    return createHmac("sha256", secret).update(JSON.stringify([projectId, root, taskId, sequence])).digest("base64url");
  }
  return {
    encode: (taskId, sequence) => `${sequence}.${signature(taskId, sequence)}`,
    decode(taskId, cursor) {
      const match = /^(0|[1-9][0-9]{0,15})\.([A-Za-z0-9_-]{43})$/.exec(cursor);
      if (!match) throw new TaskGatewayError("RESYNC_REQUIRED");
      const sequence = Number(match[1]);
      if (!numericSequence(sequence) || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(taskId, sequence)))) {
        throw new TaskGatewayError("RESYNC_REQUIRED");
      }
      return sequence;
    },
  };
}

async function readEventBatch(response, taskId, previous, head, limit) {
  const events = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let remaining = "";
  let scanned = previous;
  for await (const chunk of boundedBody(response, "RESYNC_REQUIRED")) {
    const frames = (remaining + decoder.decode(chunk, { stream: true })).split(/\r?\n\r?\n/);
    remaining = frames.pop();
    for (const frame of frames) {
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
      if (!data) continue;
      const event = JSON.parse(data);
      if (!record(event) || event.taskId !== taskId || !numericSequence(event.seq)) throw new TaskGatewayError("RESYNC_REQUIRED");
      if (event.seq <= scanned) continue;
      if (event.seq > head) throw new TaskGatewayError("RESYNC_REQUIRED");
      scanned = event.seq;
      if (VISIBLE_EVENT.has(event.type)) {
        events.push({
          id: `${taskId}:${scanned}`, sequence: scanned, kind: event.type, occurredAt: isoTime(event.occurredAt),
          status: known(STATUS, event.data?.status),
        });
      }
      if (scanned === head || events.length === limit) return { events, scanned };
    }
  }
  throw new TaskGatewayError("RESYNC_REQUIRED");
}

export async function createTaskGateway({ projectId, projectRoot, upstreamPort = 8000, submitToken }) {
  if (typeof projectId !== "string" || !IDENTIFIER.test(projectId)
      || typeof projectRoot !== "string" || !isAbsolute(projectRoot)
      || !Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535
      || (submitToken !== undefined && (typeof submitToken !== "string" || !SUBMISSION_TOKEN.test(submitToken)))) {
    throw new Error("无效的项目或本机端口配置。");
  }
  const configuredPath = resolve(projectRoot);
  const root = await realpath(configuredPath);
  if (!(await stat(root)).isDirectory()) throw new Error("授权项目必须为目录。");
  const permittedPaths = new Set([configuredPath, root]);
  const cursors = cursorCodec(projectId, root);
  const origin = `http://127.0.0.1:${upstreamPort}`;
  const binding = createHash("sha256").update(JSON.stringify(["task_submit", projectId, root])).digest("hex");

  async function get(tail, accept) {
    return fetch(`${origin}/api/tasks/${tail}`, { headers: { Accept: accept }, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  }

  async function authorizedTask(taskId) {
    const response = await get(taskId, "application/json");
    if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new TaskGatewayError(response.status === 404 ? "ACCESS_DENIED" : "RETRY_LATER");
    }
    const task = (await readJson(response))?.task;
    if (!record(task) || task.id !== taskId || typeof task.cwd !== "string" || !isAbsolute(task.cwd)) {
      throw new TaskGatewayError("ACCESS_DENIED");
    }
    const cwd = resolve(task.cwd);
    // 先做字面精确检查，避免尝试解析其他任务提供的路径。
    if (!permittedPaths.has(cwd) || task.cwd.split(/[\\/]/).includes("..")
        || await realpath(task.cwd).catch(() => null) !== root) throw new TaskGatewayError("ACCESS_DENIED");
    if (!numericSequence(task.lastEventSeq)) throw new TaskGatewayError("RETRY_LATER");
    return task;
  }

  async function submit(args) {
    if (!submitToken) throw new TaskGatewayError("ACCESS_DENIED");
    if (!record(args) || Object.keys(args).some((key) => !["projectId", "requestId", "mode", "goal"].includes(key))
        || typeof args.requestId !== "string" || !IDENTIFIER.test(args.requestId)
        || typeof args.projectId !== "string" || !IDENTIFIER.test(args.projectId)
        || (args.mode !== "development" && args.mode !== "research")
        || typeof args.goal !== "string" || args.goal.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(args.goal)
        || !args.goal.trim()) throw new TaskGatewayError("INVALID_INPUT");
    const { requestId, mode } = args;
    if (args.projectId !== projectId) throw new TaskGatewayError("ACCESS_DENIED", requestId);
    try {
      const response = await fetch(`${origin}/internal/mcp/task-submit`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Accept: "application/json", "Content-Type": "application/json",
          Authorization: `Bearer ${submitToken}`, "X-Yunfeng-Project-Binding": binding,
        },
        body: JSON.stringify({ projectId, requestId, mode, goal: args.goal.trim() }),
      });
      if (response.status === 403 || response.status === 404 || response.status === 400) {
        await response.body?.cancel();
        throw new TaskGatewayError(response.status === 400 ? "INVALID_INPUT" : "ACCESS_DENIED", requestId);
      }
      const data = await readJson(response);
      if (response.status === 409 && data?.code === "REQUEST_CONFLICT") throw new TaskGatewayError("REQUEST_CONFLICT", requestId);
      if (!response.ok || !record(data) || data.state !== "accepted" || typeof data.taskId !== "string" || !IDENTIFIER.test(data.taskId)
          || data.projectId !== projectId || data.requestId !== requestId || data.mode !== mode || typeof data.replayed !== "boolean") {
        throw new TaskGatewayError("OUTCOME_UNKNOWN", requestId);
      }
      return { projectId, requestId, taskId: data.taskId, mode, state: "accepted", replayed: data.replayed };
    } catch (error) {
      if (error instanceof TaskGatewayError && error.requestId === requestId) throw error;
      throw new TaskGatewayError("OUTCOME_UNKNOWN", requestId);
    }
  }

  async function call(name, args) {
    if (name === "task_submit") return submit(args);
    if (name !== "task_read" && name !== "task_events") throw new TaskGatewayError("INVALID_INPUT");
    if (!record(args) || typeof args.taskId !== "string" || !IDENTIFIER.test(args.taskId)) throw new TaskGatewayError("INVALID_INPUT");
    const allowed = name === "task_read" ? ["taskId"] : ["taskId", "cursor", "limit"];
    if (Object.keys(args).some((key) => !allowed.includes(key))) throw new TaskGatewayError("INVALID_INPUT");
    const taskId = args.taskId;
    if (name === "task_read") {
      const task = await authorizedTask(taskId);
      return { task: snapshot(projectId, task), cursor: cursors.encode(taskId, task.lastEventSeq) };
    }
    const limit = args.limit === undefined ? MAX_EVENTS : args.limit;
    if (typeof args.cursor !== "string" || args.cursor.length > 128 || !Number.isInteger(limit) || limit < 1 || limit > MAX_EVENTS) {
      throw new TaskGatewayError("INVALID_INPUT");
    }
    const previous = cursors.decode(taskId, args.cursor);
    const task = await authorizedTask(taskId);
    const head = task.lastEventSeq;
    if (previous > head) throw new TaskGatewayError("RESYNC_REQUIRED");
    if (previous === head) return { taskId, events: [], cursor: args.cursor, hasMore: false };
    const response = await get(`${taskId}/events?afterSeq=${previous}`, "text/event-stream");
    if (!response.ok || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new TaskGatewayError(response.status === 404 ? "ACCESS_DENIED" : "RETRY_LATER");
    }
    const batch = await readEventBatch(response, taskId, previous, head, limit);
    return { taskId, events: batch.events, cursor: cursors.encode(taskId, batch.scanned), hasMore: batch.scanned < head };
  }
  return { call, tools: submitToken ? [...TOOLS, SUBMIT_TOOL] : TOOLS };
}

export function createMcpSession(gateway) {
  let version;
  let ready = false;
  function rpcError(id, code, message) { return { jsonrpc: "2.0", id, error: { code, message } }; }
  return async (message) => {
    const id = message?.id;
    const isRequest = typeof id === "string" || Number.isSafeInteger(id);
    if (!record(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" || ("id" in message && !isRequest)) {
      return rpcError(null, -32600, "Invalid Request");
    }
    const { method, params } = message;
    if (method === "notifications/initialized" && !isRequest && version) ready = true;
    if (!isRequest) return undefined;
    const result = (value) => ({ jsonrpc: "2.0", id, result: value });
    if (method === "ping") return result({});
    if (method === "initialize") {
      if (version || typeof params?.protocolVersion !== "string" || !record(params?.capabilities) || !record(params?.clientInfo)) {
        return rpcError(id, -32602, "Invalid initialize parameters");
      }
      version = PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
      return result({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: "yunfeng-task-gateway", version: "0.1.0" } });
    }
    if (!ready) return rpcError(id, -32002, "Server is not initialized");
    if (method === "tools/list") return result({ tools: gateway.tools });
    if (method !== "tools/call") return rpcError(id, -32601, "Method not found");
    if (!gateway.tools.some(({ name }) => name === params?.name)) return rpcError(id, -32602, "Unknown tool");
    function toolResult(data, isError = false) {
      return result({
        content: [{ type: "text", text: JSON.stringify(data) }],
        ...(version === "2025-03-26" ? {} : { structuredContent: data }),
        isError,
      });
    }
    try { return toolResult(await gateway.call(params.name, params.arguments)); }
    catch (error) {
      const code = error instanceof TaskGatewayError ? error.code : "RETRY_LATER";
      return toolResult({ code, message: ERRORS[code], ...(error?.requestId ? { requestId: error.requestId } : {}) }, true);
    }
  };
}

async function* frames(input) {
  let buffered = Buffer.alloc(0);
  let oversized = false;
  for await (const chunk of input) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      oversized ||= buffered.length + end - start > MAX_FRAME_BYTES;
      if (!oversized) buffered = Buffer.concat([buffered, chunk.subarray(start, end)]);
      if (newline === -1) break;
      yield oversized ? null : buffered;
      buffered = Buffer.alloc(0);
      oversized = false;
      start = end + 1;
    }
  }
}

async function main() {
  const submitToken = process.env.YUNFENG_MCP_SUBMIT_TOKEN;
  delete process.env.YUNFENG_MCP_SUBMIT_TOKEN;
  const gateway = await createTaskGateway({
    projectId: process.env.YUNFENG_MCP_PROJECT_ID,
    projectRoot: process.env.YUNFENG_MCP_PROJECT_ROOT,
    upstreamPort: Number(process.env.YUNFENG_MCP_TASK_PORT ?? 8000),
    submitToken,
  });
  const receive = createMcpSession(gateway);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const frame of frames(process.stdin)) {
    let message;
    let response;
    try { message = JSON.parse(frame ? decoder.decode(frame) : ""); }
    catch { response = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }; }
    if (!response) response = await receive(message);
    if (response) await new Promise((done, failed) => {
      process.stdout.write(JSON.stringify(response) + "\n", (error) => error ? failed(error) : done());
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write("Yunfeng MCP 任务适配器无法启动，检查固定项目、任务服务端口与 stdio。\n");
    process.exitCode = 1;
  });
}
