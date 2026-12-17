// 从隔离服务的原始任务入口核对持续工作流的身份和重启行为。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { start } from "../scripts/personal-server.mjs";

async function isolated(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "yf-runtime-"));
  const servers: Array<Awaited<ReturnType<typeof start>>> = [];
  t.after(async () => {
    for (const server of servers) await server.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  async function open() {
    const server = await start(root);
    servers.push(server);
    return server;
  }
  return { server: await open(), open };
}

test("开发任务从原入口返回可跨进程查询的持久身份，空会话不会自动执行", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { mode: "development", cwd: server.cwd });
  assert.equal(task.runtime?.business, "development");
  const { agentId, goalId, workflowId, runId } = task.runtime;
  const ids = [agentId, goalId, workflowId, runId, task.id, task.sessionId];
  assert.ok(ids.every(id => typeof id === "string" && id.length > 0));
  assert.equal(new Set(ids).size, 6);
  await server.stop();
  const next = await open();
  const saved = (await next.api("tasks/" + task.id)).task;
  assert.equal(saved.sessionId, task.sessionId);
  assert.equal(saved.runtime.workflowId, workflowId);
  assert.equal(saved.runtime.runId, runId);
  assert.equal(saved.status, "waiting_input");
});

test("个人固定自动化按手动触发等待，重启不遗失运行身份", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", {
    cwd: server.cwd,
    workflow: {
      version: 1, trigger: { kind: "manual" }, required: ["ready"],
      steps: [{ action: "notify", id: "ready", message: "已就绪" }],
    },
  });
  assert.equal(task.runtime?.business, "personal");
  await server.stop();
  const next = await open();
  const { task: restored } = await next.api("tasks/" + task.id);
  assert.equal(restored.workflow.cursor, 0);
  assert.equal(restored.runtime.runId, task.runtime.runId);
  assert.equal(restored.runtime.workflowId, task.runtime.workflowId);
});

test("科研任务在首次观察前就具备工作流与目标身份，模型不可用也能查询", async t => {
  const { server } = await isolated(t);
  const { task } = await server.api("tasks", {
    mode: "research", cwd: server.cwd, message: "等待数据文件就绪后汇总结果",
    model: { provider: "unavailable", modelId: "offline" }, maxCycles: 1,
  });
  assert.equal(task.runtime?.business, "research");
  const queried = (await server.api("tasks/" + task.id)).task;
  assert.equal(queried.runtime.workflowId, task.runtime.workflowId);
  assert.equal(queried.runtime.goalId, task.runtime.goalId);
  assert.equal(queried.autonomy.goal, "等待数据文件就绪后汇总结果");
});

test("跨站请求不能冒充本机成员建立派工", async t => {
  const { server } = await isolated(t);
  const response = await fetch(server.url + "/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://untrusted.invalid" },
    body: JSON.stringify({
      cwd: server.cwd, message: "请复核项目",
      assignment: {
        assignmentId: "assignment-sample", memberId: "24f4a2b3-82b1-4243-8aca-8abd1cc49d93",
        nodeId: "1d26faa9-7756-47fd-a23d-2eda211da21b",
      },
    }),
  });
  assert.equal(response.status, 403);
  assert.equal((await server.api("tasks")).total, 0);
});

async function replay(origin: string, id: string, after: number, until: number) {
  const response = await fetch(origin + "/api/tasks/" + id + "/events?afterSeq=" + after, {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 200);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  try {
    while (!text.includes("id: " + until + "\n") || !text.endsWith("\n\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += chunk.value;
    }
    return text.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
  } finally {
    await reader.cancel();
  }
}

test("硬中断后已确认的检查点与对应版本事件可从原游标补齐", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["ok"],
    steps: [{ action: "notify", id: "ok", message: "收到" }],
  } });
  const { task: renamed } = await server.api("tasks/" + task.id, { name: "样本 17" }, "PATCH");
  assert.ok(renamed.runtime.version > task.runtime.version);
  assert.equal(renamed.runtime.generation, 1);
  await server.crash();
  const next = await open();
  const { task: saved } = await next.api("tasks/" + task.id);
  assert.equal(saved.title, "样本 17");
  const events = await replay(next.url, task.id, task.lastEventSeq, renamed.lastEventSeq);
  const record = events.filter(e => e.type === "runtime_checkpoint" && e.data.version === renamed.runtime.version);
  assert.equal(record.length, 1);
  assert.equal(record[0].data.workflowId, task.runtime.workflowId);
  assert.equal(record[0].data.generation, 1);
  assert.equal(record[0].data.actual, "waiting");
  assert.equal(record[0].data.desired, "active");
});

test("过期代次无法覆盖新进程的任务标题，原客户端仍能刷新后提交", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { cwd: server.cwd });
  const { runtimeGeneration } = await server.api("health");
  await server.crash();
  const next = await open();
  const path = "tasks/" + task.id;
  const stale = { name: "已过期的修改", expectedGeneration: runtimeGeneration };
  await assert.rejects(next.api(path, stale, "PATCH"), /409.*stale_generation/);
  assert.equal((await next.api(path)).task.title, task.title);
  const fresh = await next.api("health");
  const { task: updated } = await next.api(path, { name: "新进程确认", expectedGeneration: fresh.runtimeGeneration }, "PATCH");
  assert.equal(updated.title, "新进程确认");
  assert.equal(updated.runtime.generation, fresh.runtimeGeneration);
});

test("固定步骤用持久活动身份区分逻辑执行、单次尝试和交付凭据", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, required: ["first", "second"],
    steps: [
      { action: "notify", id: "first", message: "开始" },
      { action: "notify", id: "second", message: "结束" },
    ],
  } });
  assert.equal(task.status, "completed");
  const activities = task.workflow.activities;
  assert.equal(activities?.length, 2);
  assert.equal(activities[0].kind, "notification");
  assert.equal(activities[0].attempt, 1);
  assert.equal(activities[0].status, "succeeded");
  assert.notEqual(activities[0].activityId, activities[0].attemptId);
  assert.notEqual(activities[0].activityId, activities[1].activityId);
  const { context } = await server.api("tasks/" + task.id + "/conversation");
  assert.equal(activities[0].receipt, context.messages[0].id);
  await server.crash();
  const next = await open();
  const saved = await next.api("tasks/" + task.id);
  assert.deepEqual(saved.task.workflow.activities, activities);
  assert.equal(saved.task.runtime.actual, "completed");
});

test("旧控制请求在重连后不能停用新代次的自动化", async t => {
  const { server } = await isolated(t);
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, trigger: { kind: "manual" }, required: ["ok"],
    steps: [{ action: "notify", id: "ok", message: "收到" }],
  } });
  const path = "tasks/" + task.id;
  const request = { type: "disableWorkflow", expectedGeneration: 0 };
  await assert.rejects(server.api(path + "/commands", request), /409.*stale_generation/);
  assert.equal((await server.api(path)).task.workflow.armed, true);
  await server.api(path + "/commands", { ...request, expectedGeneration: task.runtime.generation });
  assert.equal((await server.api(path)).task.runtime.actual, "archived");
});

test("人工结束开发任务与运行进度一起提交，重启后不会恢复到旧状态", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { mode: "development", cwd: server.cwd });
  const path = "tasks/" + task.id;
  await server.api(path + "/commands", { type: "complete" });
  const ended = (await server.api(path)).task;
  assert.equal(ended.runtime.actual, "completed");
  assert.equal(ended.runtime.desired, "stopped");
  assert.equal(ended.phase, "done");
  await server.crash();
  const next = await open();
  const saved = (await next.api(path)).task;
  assert.equal(saved.status, "completed");
  assert.equal(saved.phase, "done");
  assert.equal(saved.runtime.runId, task.runtime.runId);
  assert.equal(saved.runtime.version, ended.runtime.version);
});

test("开发配置变更在命令回执前落盘，重启保留工具选择与思考级别", async t => {
  const { server, open } = await isolated(t);
  const { task } = await server.api("tasks", { cwd: server.cwd, mode: "development" });
  const path = "tasks/" + task.id;
  await server.api(path + "/commands", { type: "setThinkingLevel", level: "off" });
  await server.api(path + "/commands", { type: "setTools", toolNames: ["read"] });
  const saved = (await server.api(path)).task;
  assert.equal(saved.thinkingLevel, "off");
  assert.deepEqual(saved.activeToolNames, ["read"]);
  await server.crash();
  const restored = (await (await open()).api(path)).task;
  assert.equal(restored.thinkingLevel, "off");
  assert.deepEqual(restored.activeToolNames, ["read"]);
});
