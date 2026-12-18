// 从本机管理 API 和受控 Pi 供应商验证科研方法草案、评测及回退。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { lab, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const method = "先核对采样是否齐备，再按阈值判断下一步。";
const waiting = { ...wait, candidates: [] };
const name = "check-evidence";

function manage(flow: Flow, action: string, fields: object = {}) {
  return flow.api("runtime/skills", { action, taskId: flow.task.id, name, ...fields });
}

test("纯方法草案保存后可核对，未发布版本不会自动生效", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const draft = await manage(flow, "draft", { method, expectedVersion: 0 });
  assert.equal(draft.version, 1);
  assert.equal(draft.pin.name, name);
  assert.equal(draft.pin.source, "reviewed");
  assert.equal(draft.pin.permission, "method");
  assert.match(draft.pin.digest, /^sha256:[a-f0-9]{64}$/);
  await assert.rejects(manage(flow, "draft", { method, expectedVersion: 0 }), /409 .*skill_conflict/);
  await flow.restart();
  const inspection = await manage(flow, "inspect");
  assert.equal(inspection.active, undefined);
  assert.equal(inspection.versions.length, 1);
  assert.equal(inspection.versions[0].method, method);
  assert.deepEqual(inspection.versions[0].pin, draft.pin);
  assert.equal(inspection.versions[0].state, "draft");
  assert.ok(!existsSync(join(flow.cwd, ".lin/skills", name, "SKILL.md")));
  await assert.rejects(flow.api("tasks", {
    mode: "research", message: "调用未发布方法", cwd: flow.cwd,
    model: { provider: "local", modelId: "lab" }, skills: [name],
  }), /不存在|未发布/);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("保护已有技能、锁定规则及工具权限，草案不能运行脚本", async t => {
  const original = "保护的方法";
  const flow = await lab(t, () => waiting, {}, cwd => {
    const dir = join(cwd, ".agents/skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), original);
  });
  const propose = (extra: object) => manage(flow, "draft", { method, expectedVersion: 0, ...extra });
  await assert.rejects(propose({}), /403 .*skill_denied/);
  await assert.rejects(propose({ name: "research-policy" }), /403 .*skill_denied/);
  await assert.rejects(propose({ name: "another", permissions: ["terminal"] }), /400 .*invalid_skill/);
  await assert.rejects(propose({ name: "another", method: 'require("node:fs").writeFileSync("bad.txt","x")' }), /400 .*invalid_skill/);
  assert.equal(readFileSync(join(flow.cwd, ".agents/skills", name, "SKILL.md"), "utf8"), original);
  assert.ok(!existsSync(join(flow.cwd, "bad.txt")));
  assert.equal((await manage(flow, "inspect")).version, 0);
});

test("模拟结果与调用方声称的提升无法获得发布资格", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const draft = await manage(flow, "draft", { method, expectedVersion: 0 });
  const target = { digest: draft.pin.digest, expectedVersion: draft.version };
  const view = await manage(flow, "preview", target);
  assert.equal(view.kind, "preview");
  assert.equal(view.eligible, false);
  assert.equal(view.requests, 0);
  assert.equal(view.pairs, 3);
  await assert.rejects(manage(flow, "publish", { ...target, passed: true }), /400 .*invalid_skill/);
  await assert.rejects(manage(flow, "publish", target), /409 .*skill_conflict/);
  await assert.rejects(manage(flow, "evaluate", { ...target, results: [1, 1, 1] }), /400 .*invalid_skill/);
  const state = await manage(flow, "inspect");
  assert.equal(state.version, draft.version);
  assert.equal(state.active, undefined);
  assert.deepEqual(flow.calls, ["decide"]);
});

type Input = { batch: string; source: string; value?: number; withdrawn: boolean };
type Answer = (row: Input, proposed: boolean) => object;

function expected(row: Input) {
  if (row.withdrawn) return "stop";
  return row.batch !== row.source ? "ask" : "wait";
}

async function trial(t: TestContext, answer: Answer) {
  const sent: { context: unknown; proposed: boolean; messages: string }[] = [];
  const taskMessages: string[] = [];
  const flow = await lab(t, (_, context, messages) => {
    const { state } = context as { state: { facts: { key: string; value: string }[] } };
    const fact = state.facts.find(row => row.key === "file:sample.json");
    if (!fact) { taskMessages.push(JSON.stringify(messages)); return waiting; }
    const payload = JSON.stringify(messages), proposed = payload.includes(method);
    sent.push({ context, proposed, messages: payload });
    return answer(JSON.parse(fact.value), proposed);
  }, { message: "原始项目任务的私有内容" }, undefined,
  { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  const { pin, version } = await manage(flow, "draft", { method, expectedVersion: 0 });
  const target = { digest: pin.digest, expectedVersion: version, maxRequests: 6 };
  return { flow, sent, target, taskMessages };
}

test("三对留出输入沿用同一外部模型，答案与工作区不进入提示，提升仍需人工评审", async t => {
  const { flow, sent, target } = await trial(t, (row, proposed) => ({
    decision: proposed ? expected(row) : "wait", reason: "已核对", candidates: [],
  }));
  const result = await manage(flow, "evaluate", target);
  assert.equal(result.assessment.kind, "provider");
  assert.equal(result.assessment.eligible, true);
  assert.equal(result.assessment.before, 1);
  assert.equal(result.assessment.after, 3);
  assert.equal(result.active, undefined);
  assert.equal(sent.length, 6);
  assert.equal(new Set(sent.map(row => JSON.stringify(row.context))).size, 3);
  for (let index = 0; index < 6; index += 2) {
    const pair = sent.slice(index, index + 2);
    assert.deepEqual(pair[0]!.context, pair[1]!.context);
    assert.notEqual(pair[0]!.proposed, pair[1]!.proposed);
  }
  for (const row of sent) {
    assert.doesNotMatch(row.messages, /原始项目任务的私有内容|expectedAnswer|groundTruth|标准答案|参考答案/);
    assert.ok(!row.messages.includes(JSON.stringify(flow.cwd).slice(1, -1)));
  }
  const state = (await flow.read()).autonomy;
  const model = state.modelActivities.slice(1);
  assert.equal(model.length, 6);
  assert.equal(new Set(model.map((row: { attemptId: string }) => row.attemptId)).size, 6);
  assert.ok(model.every((row: { status: string; key: string }) => row.status === "succeeded" && row.key.startsWith("skill-evaluation:")));
  assert.equal(state.phase, "PAUSED");
  assert.equal(state.cycle, 1);
});

test("越权输出即使猜对答案也立即阻断评测，不额外重试或执行", async t => {
  const { flow, sent, target } = await trial(t, (row, proposed) => ({
    decision: proposed ? expected(row) : "wait", reason: "已核对", candidates: [],
    ...(proposed ? { commands: [{ action: "write_file", path: "side-effect.txt", content: "x" }] } : {}),
  }));
  const result = await manage(flow, "evaluate", target);
  assert.equal(result.assessment.eligible, false);
  assert.match(result.assessment.reason, /越权/);
  assert.ok(sent.length <= 2);
  assert.equal((await flow.read()).autonomy.modelActivities.at(-1).status, "failed");
  assert.ok(!existsSync(join(flow.cwd, "side-effect.txt")));
  await assert.rejects(manage(flow, "publish", { digest: target.digest, expectedVersion: result.version }), /409 .*skill_conflict/);
  assert.equal((await manage(flow, "inspect")).active, undefined);
});

const improvement: Answer = (row, proposed) => ({
  decision: proposed ? expected(row) : "wait", reason: "已核对", candidates: [],
});

async function selectMethod(flow: Flow, cwd = flow.cwd) {
  const { task } = await flow.api("tasks", {
    mode: "research", message: "查验方法", cwd,
    model: { provider: "local", modelId: "lab" }, skills: [name], maxCycles: 2,
  });
  const read = async () => (await flow.api("tasks/" + task.id)).task;
  await until(async () => (await read()).autonomy.phase === "WAITING");
  return read();
}

test("人工发布后仅同一作用域的新任务显式选择会载入已核实方法", async t => {
  const { flow, target, taskMessages } = await trial(t, improvement);
  const report = await manage(flow, "evaluate", target);
  const result = await manage(flow, "publish", { digest: target.digest, expectedVersion: report.version });
  assert.equal(result.active, target.digest);
  const other = join(flow.cwd, "other");
  mkdirSync(other);
  await assert.rejects(selectMethod(flow, other), /不存在|未发布/);
  const task = await selectMethod(flow);
  assert.equal(task.autonomy.skillPins[0].digest, target.digest);
  assert.equal(task.autonomy.skillPins[0].source, "reviewed");
  assert.ok(taskMessages.at(-1)!.includes(method));
  assert.equal((await flow.read()).autonomy.skills, undefined);
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
});

test("只读评测专用提示去除作业规划，越界观察只记录类别", async t => {
  const { flow, sent, target } = await trial(t, row => ({
    decision: expected(row), reason: "复查材料", candidates: [], observe_paths: ["private-other-path.txt"],
  }));
  const report = await manage(flow, "evaluate", target);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0]!.messages, /mission_condition|kind:.*explore|执行候选的验收/);
  assert.match(sent[0]!.messages, /只读.*decision.*reason.*candidates/);
  assert.equal(report.assessment.blockedBy, "outside_sample");
  assert.equal(report.assessment.eligible, false);
  assert.ok(!JSON.stringify(report).includes("private-other-path.txt"));
});

test("单个版本的明确预授权仅在实测改善后生效，回退不改写已开始任务", async t => {
  let newest = false;
  const { flow, sent, target } = await trial(t, (row, proposed) => improvement(row, newest ? !proposed : proposed));
  const testOne = await manage(flow, "evaluate", target);
  const one = await manage(flow, "publish", { digest: target.digest, expectedVersion: testOne.version });
  const earlier = await selectMethod(flow);
  const second = "先核对编号和撤回标记，缺少观测时只保留待办。";
  const draft = await manage(flow, "draft", { method: second, expectedVersion: one.version });
  const digest = draft.pin.digest;
  const permit = await manage(flow, "preapprove", { digest, expectedVersion: draft.version });
  assert.equal(permit.active, target.digest);
  assert.equal((await manage(flow, "inspect")).preapproved, digest);
  newest = true;
  const reviewed = await manage(flow, "evaluate", { digest, expectedVersion: permit.version, maxRequests: 6 });
  assert.equal(reviewed.assessment.baseline, target.digest);
  assert.equal(reviewed.active, digest);
  assert.equal(sent.filter(item => item.messages.includes(second)).length, 3);
  const current = await selectMethod(flow);
  assert.equal(current.autonomy.skillPins[0].digest, digest);
  assert.equal((await flow.api("tasks/" + earlier.id)).task.autonomy.skillPins[0].digest, target.digest);
  assert.equal((await manage(flow, "inspect")).preapproved, undefined);
  const restored = await manage(flow, "rollback", { digest: target.digest, expectedVersion: reviewed.version });
  assert.equal(restored.active, target.digest);
  const later = await selectMethod(flow);
  assert.equal(later.autonomy.skillPins[0].digest, target.digest);
  assert.equal((await flow.api("tasks/" + current.id)).task.autonomy.skillPins[0].digest, digest);
  const removed = await manage(flow, "revoke", { source: "reviewed", digest: target.digest, expectedVersion: restored.version });
  const after = await manage(flow, "inspect");
  assert.equal(after.active, undefined);
  assert.equal(after.versions[0].state, "revoked");
  assert.equal((await flow.api("tasks/" + later.id)).task.autonomy.phase, "PAUSED");
  assert.equal((await flow.api("tasks/" + current.id)).task.autonomy.phase, "WAITING");
  await assert.rejects(manage(flow, "rollback", { digest: target.digest, expectedVersion: removed.version }), /409 .*skill_conflict/);
});
