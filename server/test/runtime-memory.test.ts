// 从隔离 HTTP 接口核对记忆用途、范围和送入模型的实际片段。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start } from "../scripts/personal-server.mjs";

const root = mkdtempSync(join(tmpdir(), "yf-memory-"));
let server: Awaited<ReturnType<typeof start>>;
const path = "runtime/memory";
before(async () => { server = await start(root); });
after(async () => {
  await server?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

async function agent(name: string, cwd = server.cwd) {
  return (await server.api("runtime/agents", { name, cwd })).agent.id;
}

async function workflow(agentId: string, cwd = server.cwd) {
  const { task } = await server.api("tasks", {
    agentId, cwd,
    workflow: {
      version: 1, trigger: { kind: "manual" }, required: ["note"],
      steps: [{ action: "notify", id: "note", message: "已收到" }],
    },
  });
  return task.id;
}

function memory(taskId: string, action: string, extra = {}) {
  return server.api(path, { taskId, action, ...extra });
}

function search(taskId: string, query: string, purpose = "review") {
  return memory(taskId, "search", { query, purpose });
}

test("私有记忆仅对同项目同主体复用，其他主体的检索和原入口不能泄露命中", async () => {
  const a = await agent("独立分析");
  const task = await workflow(a);
  const other = await workflow(await agent("复核"));
  const created = await memory(task, "record", {
    kind: "semantic", scope: "agent", subject: "对照组", content: "密封编号 AB123", claim: "hypothesis",
  });
  assert.equal(created.item.status, "hypothesis");
  assert.equal(created.item.version, 1);
  assert.equal((await search(await workflow(a), "对照组")).items[0].id, created.item.id);
  const miss = await search(other, "对照组");
  assert.deepEqual(miss.items, []);
  assert.ok(!JSON.stringify(miss).includes(created.item.id));
  assert.deepEqual(await search(other, "AB123"), await search(other, "不存在的词"));
  assert.deepEqual((await server.api("memory?q=AB123")).memories, []);
  assert.deepEqual((await search(task, "对照组", "model")).items, []);
});

test("项目记忆同项目可读，任务仅供原任务，全局仅存经明示确认的通用偏好", async () => {
  const a = await agent("分区");
  const task = await workflow(a);
  const second = await workflow(await agent("同项目"));
  const other = await workflow("local", join(root, "B"));
  const candidate = { kind: "semantic", claim: "hypothesis", subject: "分区检索", content: "仅限项目" };
  const project = await memory(task, "record", { ...candidate, scope: "project" });
  await memory(task, "record", { ...candidate, scope: "task", kind: "working", content: "仅限任务" });
  assert.equal((await search(task, "分区检索")).items.length, 2);
  assert.deepEqual((await search(second, "分区检索")).items.map((m: { id: string }) => m.id), [project.item.id]);
  assert.deepEqual((await search(other, "分区检索")).items, []);
  await assert.rejects(memory(task, "record", { ...candidate, scope: "global" }), /400/);
  await assert.rejects(memory(task, "search", { ...candidate, agentId: a, query: "分区检索", purpose: "review" }), /400/);
  const pref = await memory(task, "record", {
    scope: "global", kind: "semantic", subject: "通用偏好", content: "用简洁中文", claim: "preference",
  });
  assert.deepEqual((await search(other, "通用偏好")).items, []);
  await assert.rejects(memory(second, "confirm", { id: pref.item.id, expectedVersion: 1 }), /403/);
  await memory(task, "confirm", { id: pref.item.id, expectedVersion: 1 });
  assert.equal((await search(other, "通用偏好", "model")).items[0].status, "human_confirmed");
});

test("归档与删除保留无正文引用，跨重启禁止重复提取并且不泄漏给另一主体", async () => {
  const a = await agent("归档");
  const task = await workflow(a);
  const other = await workflow(await agent("无关"));
  const record = { scope: "agent", kind: "semantic", subject: "校准", content: "本批温度阈值", claim: "rule" };
  const { item } = await memory(task, "record", record);
  const { id } = item;
  await memory(task, "confirm", { id, expectedVersion: 1 });
  assert.equal((await search(task, "校准", "model")).items.length, 1);
  await assert.rejects(memory(other, "archive", { id, expectedVersion: 2 }), /403/);
  await assert.rejects(memory(task, "archive", { id, expectedVersion: 1 }), /409/);
  const archived = await memory(task, "archive", { id, expectedVersion: 2 });
  assert.equal(archived.item.status, "retired");
  assert.deepEqual((await search(task, "校准", "model")).items, []);
  assert.deepEqual((await search(task, "校准")).items, []);
  await assert.rejects(memory(task, "record", record), /409/);
  const deleted = await memory(task, "forget", { id, expectedVersion: 3 });
  assert.deepEqual(deleted.item, { id, version: 4, status: "deleted", source: task });
  await server.crash();
  server = await start(root);
  assert.deepEqual((await search(task, "校准")).items, []);
  await assert.rejects(memory(task, "record", { ...record, subject: "别名", content: " 本批温度阈值 " }), /409/);
  const independent = await memory(other, "record", record);
  assert.notEqual(independent.item.id, id);
});

test("冲突的确认规则保留条件、期限和来源，明确替代后才恢复采信", async () => {
  const task = await workflow(await agent("处理冲突"));
  const base = {
    scope: "project", kind: "semantic", subject: "排序方向", claim: "rule",
    condition: "复核日期", expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const create = async (content: string) => {
    const { item } = await memory(task, "record", { ...base, content });
    return (await memory(task, "confirm", { id: item.id, expectedVersion: 1 })).item.id;
  };
  const old = await create("由早到晚");
  const current = await create("由晚到早");
  const conflict = (await search(task, "排序方向")).items;
  assert.equal(conflict.length, 2);
  for (const item of conflict) {
    assert.equal(item.status, "disputed");
    assert.equal(item.source, task);
    assert.equal(item.condition, base.condition);
    assert.equal(item.expiresAt, base.expiresAt);
  }
  assert.deepEqual((await search(task, "排序方向", "model")).items, []);
  const choice = { id: current, expectedVersion: 2, replaces: old, replacedVersion: 2 };
  await assert.rejects(memory(task, "resolve", { ...choice, replacedVersion: 1 }), /409/);
  const reply = await memory(task, "resolve", choice);
  assert.equal(reply.item.replaces, old);
  assert.equal(reply.item.version, 3);
  assert.deepEqual((await search(task, "排序方向", "model")).items.map((n: { id: string }) => n.id), [current]);
  await assert.rejects(memory(task, "record", { ...base, content: "过期", expiresAt: "2020-01-01T00:00:00Z" }), /400/);
});

test("跨项目只能发送获准的标准方法，源主题、样本和凭据不出项目，撤回同步失效", async () => {
  const source = await workflow(await agent("共享方法"));
  const target = await workflow("local", join(root, "B"));
  const candidate = {
    scope: "project", kind: "procedural", claim: "method",
    subject: "保密试验", content: "样品 S18，/private/data，密钥 placeholder",
    steps: ["baseline", "measure", "compare", "verify"],
  };
  const { item } = await memory(source, "record", candidate);
  const params = {
    id: item.id, destinationTaskId: target, purpose: "method",
    expiresAt: new Date(Date.now() + 60_000).toISOString(), expectedVersion: 1,
  };
  await assert.rejects(memory(source, "share", params), /409/);
  await memory(source, "confirm", { id: item.id, expectedVersion: 1 });
  params.expectedVersion = 2;
  assert.deepEqual((await search(target, "基线")).items, []);
  await assert.rejects(memory(source, "share", { ...params, expiresAt: undefined }), /400/);
  await assert.rejects(memory(source, "share", { ...params, purpose: "any" }), /400/);
  await assert.rejects(memory(source, "record", { ...candidate, steps: ["S18"] }), /400/);
  const reply = await memory(source, "share", params);
  const shared = (await search(target, "基线", "model")).items[0];
  assert.equal(shared.id, reply.grant.id);
  assert.equal(shared.content, "基线、测量、对比、验证");
  assert.doesNotMatch(JSON.stringify(shared), /保密|S18|private|密钥|placeholder/);
  assert.deepEqual((await search(target, "S18")).items, []);
  await memory(source, "forget", { id: item.id, expectedVersion: 2 });
  assert.deepEqual((await search(target, "基线")).items, []);
  const personal = (await memory(source, "record", { ...candidate, scope: "agent" })).item;
  await memory(source, "confirm", { id: personal.id, expectedVersion: 1 });
  await assert.rejects(memory(source, "share", { ...params, id: personal.id }), /409/);
});

test("本地关联检索按精确、全文、关系排序，只保留可见的假设和依据", async () => {
  const task = await workflow(await agent("实体关系"));
  const data = { kind: "semantic", claim: "hypothesis", scope: "project" };
  const create = async (subject: string, content: string, scope = "project") =>
    (await memory(task, "record", { ...data, scope, subject, content })).item.id;
  const source = await create("设备甲", "线圈装置");
  const target = await create("温升", "升高");
  const privateTarget = await create("未公开", "隔离材料", "agent");
  const text = await create("线索", "设备甲的周边");
  const input = { id: source, expectedVersion: 1, targetId: target, relation: "correlates" };
  await assert.rejects(memory(task, "link", { ...input, targetId: privateTarget }), /403/);
  await assert.rejects(memory(task, "link", { ...input, confidence: 1 }), /400/);
  const linked = (await memory(task, "link", input)).item;
  assert.equal(linked.relation.status, "hypothesis");
  assert.equal(linked.relation.source, task);
  const { items } = await search(task, "设备甲");
  assert.deepEqual(items.map((n: { id: string }) => n.id), [source, text, target]);
  assert.equal(items[2].via, source);
  assert.deepEqual((await search(task, "设备甲", "model")).items, []);
  await memory(task, "forget", { id: target, expectedVersion: 1 });
  assert.ok(!JSON.stringify(await search(task, "设备甲")).includes(target));
  assert.equal((await server.api(path)).retrieval, "local");
});

test("前瞻承诺只能引用同项目同主体已登记的定时工作流，记忆自身不会执行", async () => {
  const a = await agent("前瞻");
  const task = await workflow(a);
  const base = { kind: "prospective", scope: "agent", subject: "复核计划", content: "提醒查看结果", claim: "commitment" };
  const reminder = (await memory(task, "record", base)).item;
  assert.equal(reminder.workflow, undefined);
  await assert.rejects(memory(task, "record", { ...base, dueAt: new Date().toISOString() }), /400/);
  await assert.rejects(memory(task, "record", { ...base, workflowTaskId: task }), /409/);
  const at = new Date(Date.now() + 2500).toISOString();
  const startAt = async (agentId: string) => (await server.api("tasks", {
    agentId, cwd: server.cwd,
    workflow: {
      version: 1, trigger: { kind: "time", at }, required: ["once"],
      steps: [{ action: "notify", id: "once", message: "已到复核时间" }],
    },
  })).task;
  const other = await startAt(await agent("不同主体"));
  await assert.rejects(memory(task, "record", { ...base, workflowTaskId: other.id }), /409/);
  const run = await startAt(a);
  const bound = (await memory(task, "record", { ...base, content: "查看报告", workflowTaskId: run.id })).item;
  assert.deepEqual(bound.workflow, { taskId: run.id, at });
  const deadline = Date.now() + 8000;
  let state = run;
  while (Date.now() < deadline && state.status !== "completed") {
    await new Promise(resolve => setTimeout(resolve, 100));
    state = (await server.api("tasks/" + run.id)).task;
  }
  assert.equal(state.status, "completed");
  assert.equal(state.workflow.activities.length, 1);
  assert.equal((await server.api("tasks/" + task)).task.workflow.activities, undefined);
  await assert.rejects(memory(task, "record", { ...base, workflowTaskId: run.id }), /409/);
});
