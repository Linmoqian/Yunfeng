// 用真实 Server 的启动、健康检查和退出验证数据目录所有权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { start } from "../scripts/personal-server.mjs";
import { start as startHardware } from "../../tests/hardware-server.mjs";

test("同一数据目录只能有一个 Server，竞争失败不影响原服务", { timeout: 60000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-owner-"));
  const first = await start(root);
  try {
    await assert.rejects(async () => {
      const second = await start(root);
      await second.stop();
    }, /数据目录已由其他服务接管/);
    assert.equal((await first.api("health")).ok, true);
  } finally {
    await first.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("强制终止后新进程接管目录，代次递增且保留原任务", { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-takeover-"));
  let server = await start(root);
  try {
    const original = await server.api("health");
    const pid = server.pid;
    const { task } = await server.api("tasks", {
      cwd: server.cwd,
      workflow: {
        version: 1,
        required: ["note"],
        steps: [{ action: "notify", id: "note", message: "接管前已完成" }],
      },
    });
    await server.crash();
    server = await start(root);
    assert.notEqual(server.pid, pid);
    const recovered = await server.api("health");
    assert.equal(original.runtimeGeneration, 1);
    assert.equal(recovered.runtimeGeneration, 2);
    const { task: restored } = await server.api("tasks/" + task.id);
    assert.equal(restored.id, task.id);
    assert.equal(restored.status, "completed");
  } finally {
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("独立设备站不竞争普通任务目录的写权", { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "yf-station-owner-"));
  const server = await start(root);
  try {
    const station = await startHardware(t, undefined, true, undefined, undefined, root);
    const health = await station({}, "/health");
    assert.equal((await health.json()).runtimeGeneration, 0);
    assert.equal((await station({}, "/tasks")).status, 404);
    assert.equal((await server.api("health")).runtimeGeneration, 1);
  } finally {
    await server.stop();
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  }
});
