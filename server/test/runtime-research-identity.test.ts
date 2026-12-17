// 核验直接科研命令与 HTTP 创建共享同一主体作用域。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";

test("直接调用科研服务也不能使用未登记的主体启动任务", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "yf-identity-"));
  const dir = join(cwd, "data");
  const context = createTaskContextForDataDir(dir);
  let calls = 0;
  const service = new ResearchService(context, createMemoryContextForDataDir(dir).service,
    () => async () => { calls++; return { decision: "wait", reason: "等待数据", steps: [] }; });
  t.after(async () => {
    await service.close();
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  let created = false;
  context.hub.subscribeGlobal(() => { created = true; });
  await assert.rejects(service.create(cwd, "核实输入", undefined, { agentId: "unregistered" }), /主体/);
  assert.equal(created, false);
  assert.equal(calls, 0);
});
