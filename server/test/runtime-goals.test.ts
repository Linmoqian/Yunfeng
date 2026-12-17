// 通过公开任务命令区分验收草案、工程师确认及人工终止。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const brief = { constraints: "单目录", invariants: "保留输入", preferences: "少写文件", prohibited: "禁止发布", deliverables: "一份评分" };
const path = ".lin/experiments/score.json";
const proposed = { kind: "metric", path, key: "score", operator: ">=", value: 10 };
const plan = {
  decision: "act", reason: "生成候选数据", steps: [{ action: "write_file", path, content: '{"score":10}' }],
  success_condition: proposed,
};
const choose = { ...selection, mission_condition: proposed };
const learned = { summary: "得分十", knowledge_update: [], next_question: "请复核" };

test("含糊目标只做调查，模型给出的关键阈值必须等工程师确认", async t => {
  let goals;
  const flow = await lab(t, (phase, context) => {
    if (phase === "decide") {
      goals = JSON.parse(JSON.stringify(context)).tree.mission;
      return choose;
    }
    return phase === "plan" ? plan : learned;
  }, { brief, maxCycles: 4 });
  await until(async () => ["PAUSED", "COMPLETED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy: state } = await flow.read();
  assert.equal(state.phase, "PAUSED");
  assert.equal(state.decision.mission.condition, undefined);
  assert.equal(state.decision.mission.review, "pending");
  assert.deepEqual(state.decision.mission.proposedCondition, proposed);
  assert.deepEqual(state.decision.mission.brief, brief);
  assert.deepEqual(goals, { id: "mission", brief, review: "pending" });
  assert.match(state.reason, /确认.*验收/);
  assert.deepEqual(flow.calls, ["decide"]);
  await assert.rejects(readFile(join(flow.cwd, path)), /ENOENT/);
});

test("确认验收允许修正阈值，拒绝旧版本与越界路径，换进程后仍由工程师的条件裁定", async t => {
  let proposals = 0;
  const flow = await lab(t, phase => {
    if (phase === "reflect") return learned;
    if (phase === "plan") return plan;
    if (++proposals <= 2) return choose;
    return { ...wait, candidates: [], mission_condition: proposed };
  }, { brief, maxCycles: 5 });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const task = await flow.read();
  const condition = { ...proposed, value: 12 };
  const request = { action: "confirm", taskId: task.id, expectedVersion: task.runtime.version, condition };
  const confirm = (patch: object = {}) => flow.api("runtime/goals", { ...request, ...patch });
  await assert.rejects(confirm({ expectedVersion: 0 }), /409 .*goal_changed/);
  await assert.rejects(confirm({ condition: { ...condition, path: "..\/outside" } }), /400 .*invalid_goal/);
  assert.deepEqual(await confirm(), { ok: true });
  await assert.rejects(confirm(), /409 .*goal_changed/);
  await until(async () => (await flow.read()).autonomy.plan?.decision === "wait");
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const state = (await flow.read()).autonomy;
  assert.equal(state.decision.mission.review, "confirmed");
  assert.deepEqual(state.decision.mission.condition, condition);
  assert.deepEqual(state.decision.mission.proposedCondition, proposed);
  assert.equal(state.maxCycles, 5);
  assert.equal(JSON.parse(await readFile(join(flow.cwd, path), "utf8")).score, 10);
  assert.equal(flow.calls.filter(phase => phase === "plan").length, 1);
});

test("人工结束未达标的科研任务保持独立验收原值，重启后不会误报通过", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), {
    brief, acceptance: { input: "README.md", report: path, metrics: [{ key: "score", operator: ">=", value: 12 }] },
  }, cwd => writeFile(join(cwd, "README.md"), "unchanged"));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const before = (await flow.read()).autonomy.decision.assessment;
  await flow.command("complete");
  const stopped = await flow.read();
  assert.equal(stopped.status, "completed");
  assert.notEqual(stopped.autonomy.phase, "COMPLETED");
  assert.equal(stopped.autonomy.termination?.kind, "manual");
  assert.match(stopped.currentAction, /人工结束/);
  await flow.restart();
  const saved = await flow.read();
  assert.deepEqual(saved.autonomy.decision.assessment, before);
  assert.deepEqual(saved.autonomy.termination, stopped.autonomy.termination);
  assert.equal(flow.calls.length, 1);
});

test("独立验收完成后人工再结束或归档不覆盖结论和原始时间", async t => {
  const flow = await lab(t, phase => phase === "reflect" ? learned : phase === "plan" ? plan : choose, { maxCycles: 4 });
  await until(async () => (await flow.read()).autonomy.phase === "COMPLETED");
  const before = (await flow.read()).autonomy.termination;
  assert.equal(before?.kind, "verified");
  assert.ok(Number.isFinite(Date.parse(before.at)));
  await flow.command("complete");
  await flow.command("archive");
  await flow.restart();
  const archived = await flow.read();
  assert.equal(archived.status, "archived");
  assert.deepEqual(archived.autonomy.termination, before);
  await assert.rejects(flow.command("retry"), /409 .*goal_frozen/);
});
