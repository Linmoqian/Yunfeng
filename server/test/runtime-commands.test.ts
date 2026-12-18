// 通过任务命令检查并发、换进程重投和幂等身份冲突。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { start } from "../scripts/personal-server.mjs";

async function flow(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "yf-runtime-command-"));
  let server = await start(root);
  t.after(async () => {
    await server.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["notify"],
    steps: [{ action: "notify", id: "notify", message: "已处理" }],
  } });
  const path = "tasks/" + task.id;
  return {
    api: server.api, cwd: server.cwd, url: server.url, path,
    command: (body: object) => server.api(path + "/commands", body),
    read: async () => (await server.api(path)).task,
    restart: async () => { await server.crash(); server = await start(root); },
  };
}

test("启动指令并发提交及换进程重送均返回同一逻辑身份，只产生一次通知", async t => {
  const { command, read, restart } = await flow(t);
  const startOnce = () => command({ type: "startWorkflow", idempotencyKey: "input-1" });
  const responses = await Promise.all([startOnce(), startOnce()]);
  assert.ok(responses[0].activityId);
  assert.equal(responses[1].activityId, responses[0].activityId);
  const done = await read();
  await restart();
  const duplicate = await startOnce();
  assert.equal(duplicate.activityId, responses[0].activityId);
  assert.equal(duplicate.duplicate, true);
  const restored = await read();
  assert.equal(restored.workflow.results.length, 1);
  assert.equal(restored.runtime.version, done.runtime.version);
});

test("同一请求标识换用其他动作时明确冲突，不能假报成功", async t => {
  const { command, read } = await flow(t);
  const idempotencyKey = "user-command";
  await command({ type: "startWorkflow", idempotencyKey });
  await assert.rejects(command({ type: "disableWorkflow", idempotencyKey }), /409.*idempotency_conflict/);
  assert.equal((await read()).status, "completed");
});

test("重复审批返回同一活动，仅一次读取与交付，旧请求不能套用到其他审批", async t => {
  const { api, cwd } = await flow(t);
  writeFileSync(join(cwd, "result.txt"), "confirmed");
  const { task } = await api("tasks", { cwd, workflow: {
    version: 1, required: ["review"], steps: [
      { action: "select", id: "review", items: [{ id: "a", path: "result.txt", contains: "confirmed" }] },
    ],
  } });
  const path = "tasks/" + task.id;
  const approval = path + "/interventions/" + task.pendingApprovalIds[0];
  const body = { idempotencyKey: "agree-01", decision: "approve", value: ["a"] };
  const first = await api(approval, body);
  const replay = await api(approval, body);
  assert.ok(first.activityId);
  assert.equal(replay.activityId, first.activityId);
  assert.equal(replay.duplicate, true);
  await assert.rejects(api(approval + "-other", body), /409.*idempotency_conflict/);
  assert.equal((await api(path)).task.workflow.results.length, 1);
});

test("跨站请求不能提交有风险的作业核对决定", async t => {
  const { url, path } = await flow(t);
  const result = await fetch(url + "/api/" + path + "/commands", {
    method: "POST", headers: { "content-type": "application/json", origin: "https://untrusted.example" },
    body: JSON.stringify({ type: "retry", jobReview: { decision: "replan", acceptRisk: true } }),
  });
  assert.equal(result.status, 403);
});
