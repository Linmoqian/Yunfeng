// 登录移动网关的权限、任务恢复和游标通过真实隔离 Server 与 SDK 核验。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtimeLab } from "./runtime-lab.js";

test("通配代理也不开放本机运行时的管理、记忆、材料和委派入口", async t => {
  const flow = await runtimeLab(t, true);
  assert.equal((await fetch(flow.url + "/api/runtime/metrics")).status, 401);
  for (const path of ["metrics", "migration", "agents", "memory", "team", "signals"]) {
    const method = ["metrics", "migration"].includes(path) ? "GET" : "POST";
    const res = await flow.api("runtime/" + path, { method, body: method === "POST" ? "{}" : undefined });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, "not_found");
  }
});

test("默认任务权限不向移动端开放本机 Git、文件工具、会话删除及派工", async t => {
  const flow = await runtimeLab(t);
  const server = flow.desktop();
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, required: ["ack"], steps: [{ id: "ack", action: "notify", message: "收到" }],
  } });
  const read = await flow.api("tasks/" + task.id);
  assert.equal(read.status, 200);
  assert.equal((await read.json()).task.runtime.workflowId, task.runtime.workflowId);
  const denied = async (path: string, method: string, input?: object) => {
    const result = await flow.api(path, { method, body: JSON.stringify(input) });
    assert.equal(result.status, 404, path);
    assert.equal((await result.json()).error.code, "not_found");
  };
  await denied("tasks/" + task.id + "/git", "GET");
  await denied("tasks/" + task.id + "/git/diff", "GET");
  await denied("tasks/" + task.id + "/components/bio", "POST", {});
  await denied("tasks/" + task.id + "/commands", "POST", { type: "retry", jobReview: {} });
  await denied("tasks/" + task.id + "/commands", "POST", { type: "setTools", toolNames: [] });
  await denied("sessions/not-present", "DELETE");
  await denied("tasks", "POST", {
    cwd: server.cwd, message: "移动登记", assignment: {
      assignmentId: "unauthorized", memberId: crypto.randomUUID(), nodeId: crypto.randomUUID(),
    },
  });
  assert.equal((await server.api("tasks")).total, 1);
});

test("移动任务摘要不含工作流材料和本机配置，只保留可核对的身份、结果与回执", async t => {
  const flow = await runtimeLab(t);
  const desktop = flow.desktop();
  const { task } = await desktop.api("tasks", { cwd: desktop.cwd, workflow: {
    version: 1, required: ["verify"], steps: [{ id: "verify", action: "notify", message: "完成一次核验" }],
  } });
  const { task: entry } = await (await flow.api("tasks/" + task.id)).json();
  assert.equal(entry.workflow, undefined);
  assert.equal(entry.projectKey, undefined);
  assert.equal(entry.runtime.runId, task.runtime.runId);
  assert.equal(entry.summary.activities.at(-1).receipt, task.workflow.activities.at(-1).receipt);
  assert.equal(entry.summary.activities.at(-1).status, "succeeded");
  const list = await flow.client.loadTasks();
  assert.deepEqual(list.tasks[0].summary, entry.summary);
  const events = await flow.api("tasks/events");
  const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
  try {
    const first = (await reader.read()).value;
    assert.ok(first?.includes("task_snapshot"));
    assert.equal(first.includes('"workflow":'), false);
    assert.ok(first.includes(task.workflow.activities.at(-1).receipt));
  } finally {
    await reader.cancel();
  }
});

test("手机读取认证的最新服务代次和同一任务快照，重启后保留身份", async t => {
  const flow = await runtimeLab(t);
  const server = flow.desktop();
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["ready"],
    steps: [{ action: "notify", id: "ready", message: "已完成" }],
  } });
  const noAuth = await fetch(flow.url + "/api/health");
  assert.equal(noAuth.status, 401);
  const read = await flow.client.loadTaskSnapshot(task.id);
  assert.equal(read.task.id, task.id);
  assert.equal(read.generation, (await server.api("health")).runtimeGeneration);
  assert.equal(read.task.lastEventSeq, task.lastEventSeq);
  await server.crash();
  await flow.open();
  const next = await flow.client.loadTaskSnapshot(task.id);
  assert.ok(next.generation > read.generation);
  assert.equal(next.generation, (await flow.desktop().api("health")).runtimeGeneration);
  assert.equal(next.task.runtime.workflowId, read.task.runtime.workflowId);
  assert.equal(next.task.runtime.runId, read.task.runtime.runId);
});

test("移动写入固定任务、请求和服务代次，重复不改写，旧代审批与命令被拒绝", async t => {
  const flow = await runtimeLab(t);
  const server = flow.desktop();
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["ok"], steps: [{ action: "notify", id: "ok", message: "收到" }],
  } });
  const snapshot = await flow.client.loadTaskSnapshot(task.id);
  const write = { taskId: task.id, expectedGeneration: snapshot.generation, idempotencyKey: crypto.randomUUID() };
  const first = await flow.client.renameTask(task.id, "核验一", write);
  const second = await flow.client.renameTask(task.id, "核验一", write);
  assert.equal(first.runtime.version, second.runtime.version);
  assert.equal(second.title, "核验一");
  await assert.rejects(flow.client.renameTask(task.id, "被篡改", write), /请求标识/);
  await assert.rejects(flow.client.renameTask(task.id, "错配", { ...write, taskId: "another" }), /任务身份/);
  await server.crash();
  await flow.open();
  const stale = { ...write, idempotencyKey: crypto.randomUUID() };
  await assert.rejects(flow.client.sendTaskCommand(task.id, { type: "abort" }, stale), /换代/);
  await assert.rejects(flow.client.resolveIntervention(task.id, "unknown", "approve", undefined, stale), /换代/);
  await assert.rejects(flow.client.renameTask(task.id, "旧状态", stale), /换代/);
  const next = await flow.client.loadTaskSnapshot(task.id);
  assert.equal(next.task.title, "核验一");
  const updated = await flow.client.renameTask(task.id, "核验二", { ...stale, expectedGeneration: next.generation });
  assert.equal(updated.title, "核验二");
});

async function until(ready: () => boolean, description: string) {
  const deadline = Date.now() + 35_000;
  while (!ready()) {
    if (Date.now() > deadline) assert.fail(description);
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}

test("移动端重连先读同一任务快照，恢复游标后的变更，离线写入不会自动重投", async t => {
  const flow = await runtimeLab(t);
  const server = flow.desktop();
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["ok"], steps: [{ action: "notify", id: "ok", message: "待运行" }],
  } });
  const observations: string[] = [];
  const generations: number[] = [];
  const stop = flow.client.watchTask(task.id, {
    async snapshot(info) {
      observations.push("snapshot:" + info.task.id);
      generations.push(info.generation);
      await flow.desktop().api("tasks/" + task.id, { name: "同步 " + generations.length }, "PATCH");
    },
    event(event) {
      if (event.type === "runtime_checkpoint") observations.push("event:" + event.taskId);
    },
    connected(online) { if (!online) observations.push("offline"); },
  });
  try {
    await until(() => observations.includes("event:" + task.id), "首个快照之后的变更丢失");
    await server.crash();
    await until(() => observations.includes("offline"), "未报告断线");
    await assert.rejects(flow.client.renameTask(task.id, "离线改名", {
      taskId: task.id, expectedGeneration: generations[0], idempotencyKey: crypto.randomUUID(),
    }));
    await flow.open();
    await until(() => observations.filter(item => item.startsWith("event:")).length >= 2, "重连未恢复");
    assert.deepEqual(observations.filter(item => item !== "offline"), [
      "snapshot:" + task.id, "event:" + task.id, "snapshot:" + task.id, "event:" + task.id,
    ]);
    assert.ok(generations[1] > generations[0]);
    const fresh = await flow.client.loadTaskSnapshot(task.id);
    assert.equal(fresh.task.title, "同步 2");
    assert.equal(fresh.task.runtime.version, task.runtime.version + 2);
  } finally { stop(); }
});

test("模型目录遵守项目权限，供应商原始配置和电脑管理入口不进入移动代理", async t => {
  const flow = await runtimeLab(t, true);
  const direct = await fetch(flow.desktop().url + "/api/models");
  assert.equal((await flow.api("models")).status, direct.status);
  for (const path of ["models-config", "project-trust", "skills", "home", "cwd/browse", "default-cwd"]) {
    const result = await flow.api(path);
    assert.equal(result.status, 404, path);
    assert.equal((await result.json()).error.code, "not_found");
  }
});
