// 对真实隔离 Server 进行开发会话故障注入，外部模型仅记录调用。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { start } from "../scripts/personal-server.mjs";

test("开发推理被硬中断时保留原会话并等待人工恢复，不能自行重发", { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-dev-stop-"));
  let calls = 0;
  const endpoint = createServer(req => { calls++; req.resume(); });
  endpoint.listen(0, "127.0.0.1");
  await once(endpoint, "listening");
  const address = endpoint.address();
  assert.ok(address && typeof address === "object");
  const provider = {
    api: "openai-completions", apiKey: "fixture", baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    models: [{ id: "lab", contextWindow: 32000, maxTokens: 4000 }],
  };
  let server = await start(root, provider);
  try {
    const { task } = await server.api("tasks", {
      cwd: server.cwd, mode: "development", model: { provider: "local", modelId: "lab" },
    });
    const path = "tasks/" + task.id;
    const command = server.api(path + "/commands", { type: "prompt", message: "列出项目模块" }).catch(() => null);
    for (let i = 0; i < 160 && calls === 0; i++) await delay(80);
    assert.equal(calls, 1);
    assert.equal((await server.api(path)).task.status, "running");
    await server.crash();
    await command;
    server = await start(root, provider);
    const { task: saved } = await server.api(path);
    assert.equal(saved.status, "waiting_input");
    assert.equal(saved.runtime.actual, "waiting");
    assert.equal(saved.runtime.runId, task.runtime.runId);
    assert.equal(saved.sessionId, task.sessionId);
    assert.match(saved.currentAction, /中断.*手动/);
    await delay(400);
    assert.equal(calls, 1);
  } finally {
    await server.stop();
    endpoint.closeAllConnections();
    endpoint.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
