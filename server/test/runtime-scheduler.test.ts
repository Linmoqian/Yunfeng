// 从隔离 HTTP 服务、模型请求与真实作业验收科研调度。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const waiting = { ...wait, candidates: [] };

async function add(flow: Flow, message: string, cwd = flow.cwd) {
  const { task } = await flow.api("tasks", {
    mode: "research", cwd, message, model: { provider: "local", modelId: "lab" }, maxCycles: 2,
  });
  return task.id as string;
}

async function read(flow: Flow, id: string) {
  return (await flow.api("tasks/" + id)).task;
}

test("四个执行槽占满后第五项排队，停止先行并让出空位", async t => {
  const flow = await lab(t, (_, context) => (context as { goal: string }).goal === "第五项" ? waiting : undefined);
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i);
  await until(() => flow.calls.length === 4);
  const fifth = await add(flow, "第五项");
  assert.match((await read(flow, fifth)).currentAction, /排队/);
  assert.equal(flow.calls.length, 4);
  await flow.command("abort");
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  await until(async () => (await read(flow, fifth)).autonomy.phase === "WAITING");
  assert.equal(flow.calls.length, 5);
});

test("真实作业提交后仍占槽，收到终态回执再唤醒队首", async t => {
  const script = [
    "const fs = require('node:fs')",
    "const listener = fs.watch('.', () => { if (fs.existsSync('release.txt')) listener.close() })",
    "fs.writeFileSync('submitted.txt', 'x')",
    "setTimeout(() => process.exit(1), 45000).unref()",
  ].join(";");
  const command = { program: process.execPath, args: ["-e", script] };
  const flow = await lab(t, (phase, context) => {
    if (phase === "reflect") return { summary: "执行结束", knowledge_update: [], next_question: "" };
    const { goal } = context as { goal: string };
    if (goal === "队首") return waiting;
    if (phase === "decide") return goal === "真实作业" ? selection : undefined;
    return { decision: "act", reason: "执行命令", steps: [{ action: "run_command", ...command }],
      success_condition: { kind: "file_exists", path: "submitted.txt" } };
  }, { message: "真实作业", permissions: { commands: [command] } });
  const submitted = () => existsSync(join(flow.cwd, "submitted.txt"));
  await until(async () => {
    const { autonomy: state } = await flow.read();
    assert.ok(!["FAILED", "PAUSED"].includes(state.phase) && !state.approvalId, state.reason + JSON.stringify(state.lastResult));
    return submitted();
  });
  const cwd = join(flow.cwd, "other");
  mkdirSync(cwd);
  let fifth = "";
  try {
    for (let i = 2; i <= 4; i++) await add(flow, "占用" + i, cwd);
    await until(() => flow.calls.length === 5);
    fifth = await add(flow, "队首", cwd);
    assert.match((await read(flow, fifth)).currentAction, /排队/);
  } finally {
    writeFileSync(join(flow.cwd, "release.txt"), "结束");
  }
  await until(async () => (await read(flow, fifth)).autonomy.phase === "WAITING");
  await until(async () => (await flow.read()).autonomy.lastResult?.status === "succeeded");
  assert.deepEqual(flow.calls, ["decide", "plan", "decide", "decide", "decide", "decide", "reflect"]);
});

test("显式继续先于普通排队，等待与暂停均让出执行槽，已撤回任务不再推理", async t => {
  const goals: string[] = [];
  const flow = await lab(t, (_, context) => {
    const { goal } = context as { goal: string };
    goals.push(goal);
    return goal.startsWith("占用") ? undefined : waiting;
  }, { message: "优先继续" });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const idle = await add(flow, "空闲");
  await until(async () => (await read(flow, idle)).autonomy.phase === "WAITING");
  await flow.command("abort");
  const release = await add(flow, "占用1");
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i);
  await until(() => goals.length === 6);
  const cancelled = await add(flow, "已撤回");
  const regular = await add(flow, "普通");
  await flow.api("tasks/" + cancelled + "/commands", { type: "abort" });
  assert.equal((await read(flow, cancelled)).autonomy.phase, "PAUSED");
  await flow.command("retry");
  assert.match((await flow.read()).currentAction, /排队/);
  await flow.api("tasks/" + release + "/commands", { type: "abort" });
  await until(async () => (await read(flow, regular)).autonomy.phase === "WAITING"
    && (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(goals.slice(6), ["优先继续", "普通"]);
});

test("低优先级等待四次出队后提升一级，同级按入队顺序避免长期饥饿", async t => {
  const dispatched: string[] = [];
  const flow = await lab(t, (_, context) => {
    const { goal } = context as { goal: string };
    if (goal.startsWith("占用")) return;
    dispatched.push(goal);
    return waiting;
  }, { message: "占用1" });
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i);
  await until(() => flow.calls.length === 4);
  await add(flow, "最早的普通任务");
  for (let i = 1; i <= 5; i++) {
    const path = "tasks/" + await add(flow, "继续" + i) + "/commands";
    await flow.api(path, { type: "abort" });
    await flow.api(path, { type: "retry" });
  }
  assert.deepEqual(dispatched, []);
  await flow.command("abort");
  await until(() => dispatched.length === 6);
  assert.deepEqual(dispatched, ["继续1", "继续2", "继续3", "继续4", "最早的普通任务", "继续5"]);
});

test("排队容量用完时显式暂停并落盘，换进程只接续未执行项", async t => {
  const seen: string[] = [];
  const flow = await lab(t, (_, context) => {
    const { goal } = context as { goal: string };
    seen.push(goal);
    return goal.startsWith("占用") ? undefined : waiting;
  }, { message: "占用1" });
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i);
  await until(() => seen.length === 4);
  const ids: string[] = [];
  for (let i = 0; i < 32; i++) ids.push(await add(flow, "排队" + i));
  assert.match((await read(flow, ids[31]!)).currentAction, /排队/);
  const rejected = await add(flow, "未入队");
  const overflow = await read(flow, rejected);
  assert.equal(overflow.autonomy.phase, "PAUSED");
  assert.match(overflow.autonomy.reason, /队列已满/);
  for (const id of ids.slice(1)) await flow.api("tasks/" + id + "/commands", { type: "abort" });
  assert.equal(seen.length, 4);
  await flow.restart();
  await until(async () => (await read(flow, ids[0]!)).autonomy.phase === "WAITING");
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.match((await read(flow, rejected)).autonomy.reason, /队列已满/);
  assert.deepEqual(seen.slice(4), ["排队0"]);
  await flow.api("tasks/" + rejected + "/commands", { type: "retry" });
  await until(async () => (await read(flow, rejected)).autonomy.phase === "WAITING");
  assert.deepEqual(seen.slice(4), ["排队0", "未入队"]);
});

test("关系图手动分析共享执行槽，满载时立即返回 GRAPH_BUSY", async t => {
  const flow = await lab(t, (phase, context) => {
    if (phase === "summarize") return { presentations: [{ node: "mission", title: "摘要", summary: "待数据" }] };
    return (context as { goal: string }).goal === "关系图" ? waiting : undefined;
  }, { message: "关系图" });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const first = await add(flow, "占用1");
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i);
  await until(() => flow.calls.length === 5);
  const revision = (await flow.read()).lastEventSeq;
  const summarize = () => flow.api(flow.path + "/components/research-graph", {
    action: "summarize", component: "research-graph", revision,
  });
  await assert.rejects(summarize(), /400 .*GRAPH_BUSY/);
  assert.equal(flow.calls.length, 5);
  await flow.api("tasks/" + first + "/commands", { type: "abort" });
  await summarize();
  assert.equal((await flow.read()).autonomy.decision.mission.presentation.title, "摘要");
  assert.equal(flow.calls.filter(phase => phase === "summarize").length, 1);
});

test("同目录另一个任务可先看到新事实，忙时变化延后一次处理且保留最新内容", async t => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const received: string[] = [];
  const flow = await lab(t, async (_, context) => {
    if ((context as { goal: string }).goal === "主任务") {
      received.push(JSON.stringify(context));
      if (received.length === 1) await gate;
    }
    return waiting;
  }, { message: "主任务", maxCycles: 3 }, cwd => {
    writeFileSync(join(cwd, "README.md"), "第一版原始证据");
  });
  try {
    await until(() => received.length === 1);
    const neighbor = await add(flow, "同目录任务");
    await until(async () => (await read(flow, neighbor)).autonomy.phase === "WAITING");
    writeFileSync(join(flow.cwd, "README.md"), "第二版原始证据");
    await until(async () => (await read(flow, neighbor)).autonomy.cycle === 2);
    writeFileSync(join(flow.cwd, "README.md"), "第三版最终证据");
    await until(async () => (await read(flow, neighbor)).autonomy.phase === "PAUSED");
    assert.equal(received.length, 1);
  } finally { release(); }
  await until(async () => (await flow.read()).autonomy.phase === "WAITING" && received.length === 2);
  assert.match(received[0]!, /第一版原始证据/);
  assert.match(received[1]!, /第三版最终证据/);
  assert.equal((await flow.read()).autonomy.cycle, 2);
});

test("已审批计划排队期间证据变化，提交作业前撤销旧授权并暂停", async t => {
  const output = "approved-result.txt";
  const flow = await lab(t, (phase, context) => {
    if (phase === "decide") return (context as { goal: string }).goal === "核对证据" ? selection : undefined;
    if (phase === "reflect") return { summary: "反思", knowledge_update: [], next_question: "" };
    return { decision: "act", reason: "按现有证据写入", steps: [{ action: "write_file", path: output, content: "旧证据" }],
      success_condition: { kind: "file_exists", path: output } };
  }, { message: "核对证据" }, cwd => {
    writeFileSync(join(cwd, "README.md"), "旧证据");
    mkdirSync(join(cwd, "other"));
  });
  await until(async () => !!(await flow.read()).autonomy.approvalId);
  const first = await add(flow, "占用1", join(flow.cwd, "other"));
  for (let i = 2; i <= 4; i++) await add(flow, "占用" + i, join(flow.cwd, "other"));
  await until(() => flow.calls.length === 6);
  const state = (await flow.read()).autonomy;
  await flow.api(flow.path + "/interventions/" + state.approvalId, { decision: "approve" });
  assert.match((await flow.read()).currentAction, /排队/);
  writeFileSync(join(flow.cwd, "README.md"), "新证据");
  await flow.api("tasks/" + first + "/commands", { type: "abort" });
  await until(async () => ["FAILED", "PAUSED"].includes((await flow.read()).autonomy.phase));
  assert.equal(existsSync(join(flow.cwd, output)), false);
  const saved = (await flow.read()).autonomy;
  assert.equal(saved.phase, "PAUSED");
  assert.match(saved.reason, /事实已变化/);
  assert.equal(saved.authorizedPlan, undefined);
  assert.equal(saved.jobActivities, undefined);
  assert.equal(saved.decision.budget.spent, state.decision.budget.spent);
});

test("排队中的文件通知在硬重启后从现场接续，同一版本不重复推理", async t => {
  const evidence: string[] = [];
  const flow = await lab(t, (_, context) => {
    if ((context as { goal: string }).goal !== "观察文件") return;
    evidence.push(JSON.stringify(context));
    return waiting;
  }, { message: "观察文件", maxCycles: 3 }, cwd => { mkdirSync(join(cwd, "other")); });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  for (let i = 1; i <= 4; i++) await add(flow, "占用" + i, join(flow.cwd, "other"));
  await until(() => flow.calls.length === 5);
  writeFileSync(join(flow.cwd, "ready.txt"), "可靠的新事实");
  await until(async () => /排队/.test((await flow.read()).currentAction));
  assert.equal(evidence.length, 1);
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "WAITING" && evidence.length === 2);
  const resumed = await flow.read();
  assert.equal(resumed.id, flow.task.id);
  assert.match(evidence[1]!, /可靠的新事实/);
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.reason.includes("已观察过"));
  assert.equal((await flow.read()).autonomy.cycle, 2);
  assert.equal(evidence.length, 2);
});

test("停止会中断关系图请求并让出槽，迟到结果不能写入原任务", async t => {
  const flow = await lab(t, (phase, context) => {
    if (phase === "summarize") return;
    return (context as { goal: string }).goal.startsWith("占用") ? undefined : waiting;
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const revision = (await flow.read()).lastEventSeq;
  const analysis = assert.rejects(flow.api(flow.path + "/components/research-graph", {
    action: "summarize", component: "research-graph", revision,
  }), /400 /);
  await until(() => flow.calls.includes("summarize"));
  for (let i = 1; i <= 3; i++) await add(flow, "占用" + i);
  await until(() => flow.calls.length === 5);
  const next = await add(flow, "下一个");
  assert.match((await read(flow, next)).currentAction, /排队/);
  await flow.command("abort");
  await analysis;
  await until(async () => (await read(flow, next)).autonomy.phase === "WAITING");
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "PAUSED");
  assert.equal(state.decision.mission.presentation, undefined);
});
