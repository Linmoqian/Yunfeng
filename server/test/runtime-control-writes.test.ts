// 经实际开发任务 HTTP 入口验证全局控制无法被其他写入绕过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../scripts/personal-server.mjs";

test("本机紧停后开发任务不能借切换命令、审批、改名或 Git 入口继续写入", async t => {
  const root = await mkdtemp(join(tmpdir(), "yf-control-"));
  const server = await start(root);
  t.after(async () => {
    await server.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 6 });
  });
  const { task } = await server.api("tasks", { cwd: server.cwd, mode: "development" });
  const path = "tasks/" + task.id;
  await server.api("runtime/control", { action: "emergency", scope: "global" });
  const held = /409 .*control_held/;
  await assert.rejects(server.api(path, { title: "改名" }, "PATCH"), held);
  await assert.rejects(server.api(path + "/commands", { type: "reopen" }), held);
  await assert.rejects(server.api(path + "/git/commit", { message: "test: 只测阻断" }), held);
  await assert.rejects(server.api(path + "/git", {}), held);
  await assert.rejects(server.api(path + "/interventions/unknown", { decision: "approve" }), held);
  assert.equal((await server.api(path)).task.title, task.title);
});
