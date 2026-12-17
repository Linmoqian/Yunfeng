// 通过隔离 HTTP 服务、可控外部模型和强制终止验收科研阶段恢复。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { start } from "../scripts/personal-server.mjs";

export const selection = {
  decision: "select", reason: "在原始数据上建立基线", mission_condition: { kind: "file_exists", path: "completed.json" },
  candidates: [{
    key: "measure", parent: "mission", kind: "execute", objective: "验证基线", confidence: 1, cost: 0.3, expected_gain: 1,
  }],
};
export const wait = { decision: "wait", reason: "等待原始数据", steps: [], observe_paths: ["ready.txt"] };

export async function until(check: () => Promise<boolean> | boolean) {
  const limit = Date.now() + 18000;
  while (Date.now() < limit) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail("等待公开状态超时");
}

/** 从任务事件接口补读到当前快照，随后结束 SSE 订阅。 */
export async function replay(flow: Awaited<ReturnType<typeof lab>>, seq: number) {
  const response = await fetch(flow.origin() + "/api/" + flow.path + "/events?afterSeq=0", {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let body = "";
  try {
    while (!body.includes("id: " + seq + "\n") || !body.endsWith("\n\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      body += chunk.value;
    }
    return body.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
  } finally {
    await reader.cancel();
  }
}

export async function lab(
  t: TestContext, response: (phase: string, context: unknown, messages: { role: string; content: unknown }[]) => object | undefined | Promise<object | undefined>,
  options: Record<string, unknown> = {},
  prepare?: (cwd: string, api: Awaited<ReturnType<typeof start>>["api"]) => void | Promise<void>,
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
  limits = { contextWindow: 32000, maxTokens: 4000 },
) {
  const root = mkdtempSync(join(tmpdir(), "yf-inference-"));
  const calls: string[] = [];
  const endpoint = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    const content = messages.at(-1).content;
    const text = typeof content === "string" ? content : content.map((p: { text: string }) => p.text).join("");
    const { phase, context } = JSON.parse(text);
    calls.push(phase);
    const value = await response(phase, context, messages);
    if (!value) return;
    if (value instanceof Response) {
      res.writeHead(value.status, { "Content-Type": "application/json" });
      res.end(await value.text());
      return;
    }
    const frame = (delta: object, finish_reason: string | null) => "data: " + JSON.stringify({
      id: "sample", object: "chat.completion.chunk", created: 0, model: "lab",
      choices: [{ index: 0, delta, finish_reason }], usage: finish_reason ? usage : undefined,
    }) + "\n\n";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(frame({ role: "assistant", content: JSON.stringify(value) }, null) + frame({}, "stop") + "data: [DONE]\n\n");
  });
  endpoint.listen(0, "127.0.0.1");
  await once(endpoint, "listening");
  const address = endpoint.address();
  assert.ok(address && typeof address === "object");
  const provider = {
    api: "openai-completions", apiKey: "test-only", baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    models: [{ id: "lab", ...limits }],
  };
  const opened: Array<Awaited<ReturnType<typeof start>>> = [];
  const open = async () => {
    const next = await start(root, provider);
    opened.push(next);
    return next;
  };
  t.after(async () => {
    for (const owner of opened) await owner.stop();
    endpoint.closeAllConnections();
    endpoint.close();
    await rm(root, { recursive: true, force: true, maxRetries: 9 });
  });
  let server = await open();
  await prepare?.(server.cwd, server.api);
  const { task } = await server.api("tasks", {
    mode: "research", cwd: server.cwd, message: "建立基线并保留报告",
    model: { provider: "local", modelId: "lab" }, maxCycles: 1, ...options,
  });
  const path = "tasks/" + task.id;
  return {
    calls, task, path, cwd: server.cwd, origin: () => server.url,
    api: (url: string, body?: unknown, method?: string) => server.api(url, body, method),
    command: (type: string) => server.api(path + "/commands", { type }),
    read: async () => (await server.api(path)).task,
    restart: async (beforeOpen?: () => void) => {
      const before = server.pid;
      await server.crash();
      beforeOpen?.();
      server = await open();
      assert.notEqual(server.pid, before);
    },
  };
}
