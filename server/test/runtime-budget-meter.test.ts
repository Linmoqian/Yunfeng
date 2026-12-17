// 通过真实请求、作业和实际产物核验用时与写入量，不把未知费用当作零。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const usage = { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 };
const budget = (flow: Flow) => flow.api("runtime/" + flow.path + "/budget");

test("推理用时按实际调用结算，等待期间不增加，余额不足整次超时上界时拒绝下一调用", async t => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const flow = await lab(t, async () => {
    await gate;
    return { ...wait, candidates: [] };
  }, { budget: { activeMs: 120000 }, maxCycles: 4 }, undefined, usage);
  await until(() => flow.calls.length > 0);
  assert.equal((await budget(flow)).activeMs.reserved, 120000);
  release();
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const activity = (await flow.read()).autonomy.modelActivities[0];
  const elapsed = Date.parse(activity.completedAt) - Date.parse(activity.startedAt);
  assert.ok(elapsed > 0);
  const actual = await budget(flow);
  assert.equal(actual.activeMs.used, elapsed);
  assert.equal(actual.activeMs.remaining, 120000 - elapsed);
  assert.equal(actual.activeMs.reserved, 0);
  await delay(120);
  assert.deepEqual((await budget(flow)).activeMs, actual.activeMs);
  writeFileSync(join(flow.cwd, "ready.txt"), "new");
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  assert.match((await flow.read()).autonomy.reason, /活跃.*预算/);
  assert.deepEqual(flow.calls, ["decide"]);
});

const first = ".lin/experiments/bytes.txt";
const second = ".lin/experiments/extra.txt";
const outputs = [
  { action: "write_file", path: first, content: "证据" },
  { action: "write_file", path: second, content: "a" },
];

function writePlan(steps = outputs) {
  return (phase: string) => {
    if (phase === "decide") return selection;
    if (phase === "reflect") return { summary: "核实产物", knowledge_update: [], next_question: "" };
    return { decision: "act", reason: "保存实测产物", steps, success_condition: { kind: "file_exists", path: first } };
  };
}

test("整批写入须先预留实际 UTF-8 字节，超限时不创建作业、不计决策成本也不写首件", async t => {
  const flow = await lab(t, writePlan(), { budget: { writeBytes: 6 } }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const { autonomy } = await flow.read();
  assert.match(autonomy.reason, /写入.*预算/);
  assert.equal(autonomy.jobActivities, undefined);
  assert.equal(existsSync(join(flow.cwd, first)), false);
  assert.equal(existsSync(join(flow.cwd, second)), false);
  const summary = await budget(flow);
  assert.equal(summary.writeBytes.remaining, 6);
  assert.equal(summary.writeBytes.reserved, 0);
  assert.equal(summary.experiments.used, 0);
  assert.equal(summary.decision.spent, 0);
  assert.equal(summary.tokens.used, 34);
});

test("按逐件回读凭据结算写入量，换代保留原字节和作业用时，不重复记账", async t => {
  const flow = await lab(t, writePlan(), { budget: { writeBytes: 7, activeMs: 2400000 } }, undefined, usage);
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const task = await flow.read();
  const bytes = statSync(join(flow.cwd, first)).size + statSync(join(flow.cwd, second)).size;
  assert.equal(bytes, 7);
  const before = await budget(flow);
  assert.equal(before.writeBytes.used, bytes);
  assert.equal(before.writeBytes.remaining, 0);
  assert.equal(before.writeBytes.reserved, 0);
  assert.equal(before.writeBytes.unknown, 0);
  const job = task.autonomy.jobActivities[0];
  const entry = before.entries.find((row: { kind: string }) => row.kind === "job");
  assert.equal(entry.activeMs.used, Date.parse(job.completedAt) - Date.parse(job.startedAt));
  assert.equal(entry.writeBytes.used, bytes);
  await flow.restart();
  assert.deepEqual((await budget(flow)).writeBytes, before.writeBytes);
  assert.equal((await budget(flow)).experiments.used, 1);
});

test("第二件失败只结算已核验首件，释放本机失败项和未执行项的预留", async t => {
  const third = ".lin/experiments/later.txt";
  const files = [...outputs, { action: "write_file", path: third, content: "abc" }];
  const flow = await lab(t, writePlan(files), { budget: { writeBytes: 10 } }, cwd => {
    mkdirSync(join(cwd, second), { recursive: true });
  }, usage);
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  assert.equal((await flow.read()).autonomy.lastResult.status, "failed");
  assert.equal(statSync(join(flow.cwd, first)).size, 6);
  assert.equal(existsSync(join(flow.cwd, third)), false);
  const { writeBytes } = await budget(flow);
  assert.equal(writeBytes.used, 6);
  assert.equal(writeBytes.reserved, 0);
  assert.equal(writeBytes.unknown, 0);
  assert.equal(writeBytes.remaining, 4);
});

const program = process.execPath;
const args = ["-e", "require('node:fs').writeFileSync('outside.txt','12345')"];
const rights = { commands: [{ program, args }] };

function external(phase: string) {
  if (phase === "decide") return selection;
  if (phase === "reflect") return { summary: "外部命令已返回", knowledge_update: [], next_question: "" };
  return { decision: "act", reason: "受控外部写入", steps: [{ action: "run_command", program, args }],
    success_condition: { kind: "file_exists", path: "outside.txt" } };
}

test("无法核实的外部写入不能按零字节计量，新设共享限额后不可借假余额继续", async t => {
  const flow = await lab(t, external, { permissions: rights }, undefined, usage);
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  assert.equal(statSync(join(flow.cwd, "outside.txt")).size, 5);
  const shared = await flow.api("runtime/budget", {
    action: "limit", scope: "global", expectedVersion: 0, limits: { writeBytes: 40 },
  });
  assert.equal(shared.writeBytes.unboundedAttempts, 1);
  assert.equal(shared.writeBytes.remaining, 0);
  const { task } = await flow.api("tasks", {
    mode: "research", cwd: flow.cwd, model: flow.task.model, message: "先核对写入额度",
  });
  const read = async () => (await flow.api("tasks/" + task.id)).task;
  await until(async () => (await read()).autonomy.phase === "PAUSED");
  assert.match((await read()).autonomy.reason, /写入.*上界/);
  assert.deepEqual(flow.calls, ["decide", "plan", "reflect"]);
});

test("跨过真实分钟后已核实请求归零，无法核实的写入仍须保留", async t => {
  const flow = await lab(t, external, { permissions: rights }, undefined, usage);
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  await flow.api("runtime/budget", {
    action: "limit", scope: "global", expectedVersion: 0,
    limits: { requests: 10, writeBytes: 40, period: { unit: "minute", timeZone: "UTC" } },
  });
  const query = async () => (await flow.api("runtime/budget")).scopes[0];
  const before = await query();
  if (before.requests.used > 0) {
    await delay(60000 - Date.now() % 60000 + 150);
    assert.notEqual((await query()).window.key, before.window.key);
  }
  const after = await query();
  assert.equal(after.requests.used, 0);
  assert.equal(after.writeBytes.unboundedAttempts, 1);
  assert.equal(after.writeBytes.remaining, 0);
});

test("外部命令没有可信写前上界，即使已有命令白名单也不能绕过文件限额", async t => {
  const flow = await lab(t, external, { permissions: rights, budget: { writeBytes: 100000 } }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const { autonomy } = await flow.read();
  assert.match(autonomy.reason, /写入.*上界/);
  assert.equal(autonomy.jobId, undefined);
  assert.equal(autonomy.jobActivities, undefined);
  assert.equal(existsSync(join(flow.cwd, "outside.txt")), false);
  assert.equal((await budget(flow)).decision.spent, 0);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});
