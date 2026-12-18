// 在隔离 Server 验证定时触发的漏执行策略、恢复与核对。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { start } from "../scripts/personal-server.mjs";

const root = mkdtempSync(join(tmpdir(), "yf-due-"));
let server: Awaited<ReturnType<typeof start>>;
before(async () => { server = await start(root); });
after(async () => {
  await server?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

async function scheduled(at: string, missed?: object) {
  const { task } = await server.api("tasks", {
    cwd: server.cwd, workflow: {
      version: 1, required: ["note"], trigger: { kind: "time", at, missed },
      steps: [{ action: "notify", id: "note", message: "计划已到" }],
    },
  });
  const path = "tasks/" + task.id;
  const read = async () => (await server.api(path)).task;
  return {
    read, resume: () => server.api(path + "/commands", { type: "resumeWorkflow" }),
    async check(status: string) {
      const until = Date.now() + 2000;
      while ((await read()).status !== status && Date.now() < until) await delay(30);
      const actual = await read();
      assert.equal(actual.status, status);
      return actual.workflow;
    },
  };
}

test("关机期间错过一次到期，旧任务跳过，按声明只合并一次或限时补跑", async () => {
  const at = new Date(Date.now() + 2000).toISOString();
  const legacy = await scheduled(at);
  const once = await scheduled(at, { kind: "coalesce" });
  const allowed = await scheduled(at, { kind: "catchup", maxDelayMs: 120000 });
  const stale = await scheduled(at, { kind: "catchup", maxDelayMs: 50 });
  await server.crash();
  await delay(Math.max(0, Date.parse(at) - Date.now() + 120));
  server = await start(root);
  assert.equal((await legacy.check("archived")).results.length, 0);
  assert.equal((await once.check("completed")).results.length, 1);
  assert.equal((await allowed.check("completed")).results.length, 1);
  assert.equal((await stale.check("archived")).results.length, 0);
  await server.crash();
  server = await start(root);
  assert.equal((await once.check("completed")).results.length, 1);
  assert.equal((await allowed.check("completed")).results.length, 1);
  await assert.rejects(scheduled(at, { kind: "catchup", maxDelayMs: -1 }), /400/);
});

test("人工复核的到期任务跨重启保持暂停，只允许显式继续一次", async () => {
  const flow = await scheduled(new Date(0).toISOString(), { kind: "review" });
  assert.equal((await flow.check("waiting_input")).paused, true);
  await server.crash();
  server = await start(root);
  assert.equal((await flow.check("waiting_input")).results.length, 0);
  await flow.resume();
  assert.equal((await flow.check("completed")).results.length, 1);
  await assert.rejects(flow.resume(), /409/);
});

test("补跑前按项目内实物摘要核对，缺失或变化转人工，越界配置被拒绝", async () => {
  const at = new Date(0).toISOString();
  const path = "proof.txt";
  const expected = createHash("sha256").update("完成").digest("hex");
  const policy = { kind: "verify", path, sha256: expected };
  const missing = await scheduled(at, policy);
  await delay(300);
  assert.equal((await missing.check("waiting_input")).paused, true);
  writeFileSync(join(server.cwd, path), "完成");
  const current = await scheduled(at, policy);
  assert.equal((await current.check("completed")).results.length, 1);
  writeFileSync(join(server.cwd, path), "变化");
  const changed = await scheduled(at, policy);
  await delay(300);
  assert.equal((await changed.check("waiting_input")).paused, true);
  await assert.rejects(scheduled(at, { ...policy, path: "../other" }), /400/);
  await assert.rejects(scheduled(at, { ...policy, path: ".env" }), /400/);
});
