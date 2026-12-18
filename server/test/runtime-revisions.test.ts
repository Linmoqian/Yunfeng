// 通过实际命令、隔离 HTTP 供应商和交付物核对人工修订后的长期目标。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const report = ".lin/experiments/baseline.txt";
const experiment = {
  decision: "act", reason: "记录实测基线",
  steps: [{ action: "write_file", path: report, content: "baseline" }],
  success_condition: { kind: "file_exists", path: report },
};
const learning = { summary: "已核对基线", knowledge_update: [], next_question: "等待第二批数据" };
const message = "保留已完成实验，只分析新数据，禁止重跑基线。";

test("补充约束追加可追溯版本，根目标、验收条件、已完成节点和成本都不变", async t => {
  const observed: string[] = [];
  const flow = await lab(t, (phase, context) => {
    if (phase === "plan") return experiment;
    if (phase === "reflect") return learning;
    observed.push(JSON.stringify(context));
    return observed.length === 1 ? selection : { ...wait, candidates: [] };
  }, { decisionBudget: 1 });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const before = await flow.read();
  const original = before.autonomy.decision;
  assert.equal(original.nodes[0].status, "succeeded");
  const command = { type: "steer", message, idempotencyKey: "rev-1" };
  await flow.api(flow.path + "/commands", command);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING" && observed.length === 2);
  await flow.api(flow.path + "/commands", command);
  const saved = (await flow.read()).autonomy;
  assert.equal(saved.goal, before.autonomy.goal);
  assert.deepEqual(saved.decision.mission, original.mission);
  assert.deepEqual(saved.decision.nodes, original.nodes);
  assert.deepEqual(saved.decision.budget, original.budget);
  assert.equal(saved.revisions.length, 1);
  assert.equal(saved.revisions[0].version, 2);
  assert.equal(saved.revisions[0].message, message);
  assert.equal(saved.revisions[0].previousPlan, 1);
  assert.equal(observed[1].split(message).length, 2);
  assert.equal(flow.calls.filter(phase => phase === "plan").length, 1);
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), "baseline");
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual((await flow.read()).autonomy.revisions, saved.revisions);
});

test("在途模型尚未退出时修订已登记，旧决定不再提交计划", { timeout: 15000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-revisions-"));
  const context = createTaskContextForDataDir(join(root, "data"));
  const memory = createMemoryContextForDataDir(join(root, "data")).service;
  let started = false, interrupted = false, release = () => {};
  const pending = new Promise<void>(done => { release = done; });
  const calls: string[] = [];
  const service = new ResearchService(context, memory, () => async (phase, _, signal) => {
    calls.push(phase);
    if (phase === "decide" && !started) {
      started = true;
      signal.addEventListener("abort", () => { interrupted = true; }, { once: true });
      await pending;
      return selection;
    }
    if (phase === "plan") return experiment;
    return { ...wait, candidates: [] };
  });
  try {
    const task = await service.create(root, "先收集基线", undefined, { maxCycles: 4 });
    await until(() => started);
    const before = task.runtime!.version;
    const updated = service.command(task.id, { type: "steer", message });
    await until(() => interrupted);
    const snapshot = structuredClone(task);
    release();
    await updated;
    await until(() => task.autonomy?.phase === "WAITING");
    assert.ok(snapshot.runtime!.version > before);
    assert.equal(snapshot.autonomy?.revisions?.[0].message, message);
    assert.equal(snapshot.autonomy?.phase, "PAUSED");
    assert.deepEqual(calls, ["decide", "decide"]);
    assert.equal(existsSync(join(root, report)), false);
    assert.equal(task.autonomy?.plan?.decision, "wait");
  } finally {
    release();
    await service.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
