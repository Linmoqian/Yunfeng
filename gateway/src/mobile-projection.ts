// 网关统一裁剪新旧 Server 的移动投影，移除内部推理和签名。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { mobileTask } from "./mobile-task.js";
type Payload = Record<string, unknown>;
const hidden = new Set(["thinking", "thinkingSignature", "reasoning", "reasoning_content", "redactedThinking"]);
const privateTypes = new Set(["thinking", "redacted_thinking", "reasoning"]);

function record(value: unknown): value is Payload {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function internal(value: unknown) {
  return record(value) && typeof value.type === "string" && privateTypes.has(value.type);
}

function mobileValue(key: string, value: unknown) {
  if (hidden.has(key) || internal(value)) return undefined;
  if (Array.isArray(value)) return value.filter(item => !internal(item));
  if (record(value) && typeof value.id === "string" && typeof value.sessionId === "string" && "lastEventSeq" in value) {
    return mobileTask(value);
  }
  if (record(value) && value.type === "thinking_delta") {
    return { type: "runtime_cursor", taskId: value.taskId, seq: value.seq };
  }
  return value;
}

function projectedFrame(frame: string) {
  const lines = frame.split(/\r?\n/);
  const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5));
  if (!data.length) return ":\n\n";
  const id = lines.find(line => /^id:\s*\d+$/.test(line));
  try {
    const value = JSON.stringify(JSON.parse(data.join("\n")), mobileValue);
    return value ? (id ? id + "\n" : "") + "data: " + value + "\n\n" : ":\n\n";
  } catch {
    throw new Error("网关无法核对上游事件");
  }
}

/** 仅输出完整的公开事件。破损或截断的帧交由客户端按快照重新同步。 */
function mobileStream() {
  let buffer = "";
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      buffer += decoder.decode(bytes, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) controller.enqueue(encoder.encode(projectedFrame(frame)));
    },
  });
}

export async function mobileProjection(path: string, response: Response) {
  if (!/^\/api\/(?:tasks|sessions)(?:\/|$)/.test(path) || !response.body) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  const type = headers.get("content-type")?.toLowerCase();
  if (type?.includes("text/event-stream")) {
    return new Response(response.body.pipeThrough(mobileStream()), { status: response.status, headers });
  }
  if (!type?.includes("application/json")) return response;
  const value = await response.json().catch(() => { throw new Error("网关无法核对上游数据"); });
  const body = JSON.stringify(value, mobileValue);
  return new Response(body, { status: response.status, headers });
}
