// 通过隔离科研任务的供应商请求核对记忆引用和材料上限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const path = "runtime/memory";
const workflow = {
  version: 1, trigger: { kind: "manual" }, required: ["note"],
  steps: [{ action: "notify", id: "note", message: "已收到" }],
};

test("决策与规划只收有关的已确认片段，任务快照只保留编号、来源和版本", async t => {
  const requests: string[] = [];
  let id = "";
  let source = "";
  const flow = await lab(t, (phase, context) => {
    requests.push(JSON.stringify(context));
    return phase === "decide" ? selection : wait;
  }, {}, async (cwd, api) => {
    const { task } = await api("tasks", { cwd, workflow });
    source = task.id;
    const base = { action: "record", taskId: source, scope: "project", kind: "semantic", subject: "基线", claim: "rule" };
    const { item } = await api(path, { ...base, content: "基线必须分组复核。\n" + "无关长段".repeat(240) });
    id = item.id;
    await api(path, { action: "confirm", taskId: source, id, expectedVersion: item.version });
    await api(path, { ...base, subject: "报告", content: "未经确认的猜测" });
    const other = await api(path, { ...base, subject: "其他场景", content: "不相干的规定" });
    await api(path, { action: "confirm", taskId: source, id: other.item.id, expectedVersion: 1 });
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  for (const request of requests) {
    assert.match(request, /基线必须分组复核/);
    assert.ok(request.includes(id) && request.includes(source) && request.includes("sha256:"));
    assert.doesNotMatch(request, /未经确认的猜测|不相干的规定|无关长段/);
  }
  const { memoryUse: memory } = await flow.read();
  assert.equal(memory[0].id, id);
  assert.equal(memory[0].version, 2);
  assert.doesNotMatch(JSON.stringify(memory), /分组复核|无关长段/);
});

test("科研事实仅由原任务真实作业回执支持，验收通过再核验，模型假设不能升级", async t => {
  const output = ".lin/experiments/baseline.txt";
  const flow = await lab(t, phase => {
    if (phase === "decide") return selection;
    if (phase === "plan") return {
      decision: "act", reason: "建立基线", steps: [{ action: "write_file", path: output, content: "保密原始资料" }],
      success_condition: { kind: "file_exists", path: output },
    };
    return { summary: "不可信模型断言", knowledge_update: [], next_question: "继续核对" };
  });
  await until(async () => Boolean((await flow.read()).autonomy.learning));
  const { id: taskId, autonomy } = await flow.read();
  const jobId = autonomy.lastResult.job_id;
  const capture = { taskId, action: "capture", scope: "project", jobId };
  await assert.rejects(flow.api(path, { ...capture, content: "自报完成" }), /400/);
  await assert.rejects(flow.api(path, { ...capture, jobId: "not-real" }), /409/);
  const { item } = await flow.api(path, capture);
  assert.equal(item.status, "supported");
  assert.equal(item.kind, "episodic");
  assert.equal(item.evidence.jobId, jobId);
  assert.match(item.evidence.receipt, /^sha256:[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(item), /保密原始资料|不可信模型断言/);
  const search = { taskId, action: "search", purpose: "model", query: "基线" };
  assert.deepEqual((await flow.api(path, search)).items, []);
  const check = { taskId, action: "verify", id: item.id, jobId, expectedVersion: 1 };
  await assert.rejects(flow.api(path, { ...check, jobId: "fake" }), /409/);
  await flow.api(path, check);
  assert.equal((await flow.api(path, search)).items[0].status, "verified");
  const guess = await flow.api(path, {
    taskId, action: "record", scope: "project", claim: "hypothesis",
    kind: "semantic", subject: "基线", content: "假设明天通过",
  });
  await assert.rejects(flow.api(path, { ...check, id: guess.item.id }), /409/);
  await assert.rejects(flow.api(path, { taskId, action: "confirm", id: guess.item.id, expectedVersion: 1 }), /409/);
});

test("增量整理忙时让出，空闲每次只处理八项，不改任务也不重复推理", async t => {
  const flow = await lab(t, () => undefined);
  await until(() => flow.calls.includes("decide"));
  const taskId = flow.task.id;
  const expires = Date.now() + 2200;
  const entries = await Promise.all(Array.from({ length: 9 }, (_, i) => flow.api(path, {
    taskId, action: "record", scope: "task", kind: "working", claim: "hypothesis",
    subject: "过期草稿", content: "草稿 " + i, expiresAt: new Date(expires).toISOString(),
  })));
  const compact = () => flow.api(path, { taskId, action: "compact" });
  await until(() => Date.now() > expires);
  assert.deepEqual(await compact(), { processed: 0, deferred: true });
  await flow.command("abort");
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const version = (await flow.read()).runtime.version;
  assert.deepEqual(await compact(), { processed: 8, deferred: false, more: true });
  assert.deepEqual(await compact(), { processed: 1, deferred: false, more: false });
  assert.deepEqual(await compact(), { processed: 0, deferred: false, more: false });
  await assert.rejects(flow.api(path, {
    taskId, action: "forget", id: entries[0].item.id, expectedVersion: 1,
  }), /409/);
  assert.equal((await flow.read()).runtime.version, version);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("关闭记忆插件时不暴露分区入口，科研反思也不能向旧库写入候选", async t => {
  const env = "YUNFENG_DISABLE_MEMORY_PLUGIN";
  const previous = process.env[env];
  process.env[env] = "1";
  let flow: Awaited<ReturnType<typeof lab>>;
  const output = ".lin/experiments/check.txt";
  try {
    flow = await lab(t, phase => {
      if (phase === "decide") return selection;
      if (phase === "plan") return {
        decision: "act", reason: "检验材料", steps: [{ action: "write_file", path: output, content: "ok" }],
        success_condition: { kind: "file_exists", path: output },
      };
      return { summary: "不得落盘的反思", knowledge_update: [], next_question: "继续" };
    });
  } finally {
    if (previous === undefined) delete process.env[env];
    else process.env[env] = previous;
  }
  await until(async () => Boolean((await flow.read()).autonomy.learning));
  await assert.rejects(flow.api(path), /404/);
  await assert.rejects(flow.api("memory"), /404/);
  try { await flow.restart(() => { delete process.env[env]; }); }
  finally { if (previous !== undefined) process.env[env] = previous; }
  assert.deepEqual((await flow.api("memory?q=" + encodeURIComponent("不得落盘的反思"))).memories, []);
});

test("截取长记忆时，决策和规划保留完整适用条件且本地原文不变", async t => {
  const condition = "仅适用于低温试验。升温后不适用。";
  const rule = "基线必须分组复核。";
  const content = rule + "\n" + "未选择的长段".repeat(120);
  const requests: string[] = [];
  let source = "";
  const flow = await lab(t, (phase, context) => {
    requests.push(JSON.stringify(context));
    return phase === "decide" ? selection : wait;
  }, {}, async (cwd, api) => {
    const { task } = await api("tasks", { cwd, workflow });
    source = task.id;
    const { item } = await api(path, {
      action: "record", taskId: source, scope: "project", kind: "semantic", claim: "rule",
      subject: "基线", content, condition,
    });
    await api(path, { action: "confirm", taskId: source, id: item.id, expectedVersion: item.version });
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  for (const raw of requests) {
    const [note] = JSON.parse(raw).state.memory;
    assert.equal(note.condition, condition);
    assert.equal(note.content, rule);
    assert.equal(raw.split(condition).length, 2);
    assert.doesNotMatch(raw, /未选择的长段/);
  }
  const { items } = await flow.api(path, { action: "search", taskId: source, query: "基线", purpose: "review" });
  assert.equal(items[0].condition, condition);
  assert.equal(items[0].content, content);
  assert.doesNotMatch(JSON.stringify((await flow.read()).memoryUse), /低温试验|分组复核/);
});

test("没有正文片段时不单独发送记忆的适用条件", async t => {
  const condition = "基线只在密闭环境中有效";
  const requests: string[] = [];
  let id = "";
  const flow = await lab(t, (phase, context) => {
    requests.push(JSON.stringify(context));
    return phase === "decide" ? selection : wait;
  }, {}, async (cwd, api) => {
    const { task } = await api("tasks", { cwd, workflow });
    const { item } = await api(path, {
      action: "record", taskId: task.id, scope: "project", kind: "semantic", claim: "rule",
      subject: "基线", content: "与当前步骤无关的长文。".repeat(60), condition,
    });
    id = item.id;
    await api(path, { action: "confirm", taskId: task.id, id: item.id, expectedVersion: item.version });
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  for (const raw of requests) {
    const [note] = JSON.parse(raw).state.memory;
    assert.equal(note.id, id);
    assert.match(note.version, /^sha256:[a-f0-9]{64}$/);
    assert.equal(note.content, undefined);
    assert.equal(note.condition, undefined);
    assert.doesNotMatch(raw, /密闭环境|与当前步骤无关的长文/);
  }
});
