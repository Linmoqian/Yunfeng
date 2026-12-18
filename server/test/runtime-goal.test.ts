// 通过公开科研任务验证长期目标的独立验收与部分交付保护。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab, selection, until } from "./runtime-inference-lab.js";

const report = ".lin/experiments/report.json";
const condition = { kind: "metric", path: report, key: "completed", operator: "==", value: 1 };
const data = JSON.stringify({ completed: 1, roundtrip: true });

function failedPublication(t: TestContext) {
  let repair = false;
  return lab(t, phase => {
    if (phase === "decide") return { ...selection, mission_condition: condition };
    if (phase === "reflect") return { summary: "需要核对发布内容", knowledge_update: [], next_question: "" };
    const steps = repair ? [] : [{ action: "write_file", path: report, content: data }];
    const key = repair ? "completed" : "roundtrip";
    repair = true;
    return {
      decision: "act", reason: "先记录结果再发布", success_condition: condition,
      steps: [
        ...steps,
        { action: "update_component", component: "research", patch: {
          source: report, metrics: [{ label: "验收", key }],
        } },
      ],
    };
  }, { maxCycles: 4 });
}

test("报告已达标但本次发布失败时保留作业证据并暂停，不能判定目标完成", async t => {
  const flow = await failedPublication(t);
  await until(async () => ["PAUSED", "COMPLETED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), data);
  assert.equal(autonomy.decision.nodes[0].result.status, "failed");
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /核对/);
  assert.equal(autonomy.lastResult.status, "failed");
  assert.deepEqual(flow.calls, ["decide", "plan", "reflect"]);
});

test("人工核对后可单独补发组件，不重复执行原实验，复验通过才完成", async t => {
  const flow = await failedPublication(t);
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const before = (await flow.read()).autonomy;
  await flow.command("retry");
  await until(async () => {
    const { phase, cycle } = (await flow.read()).autonomy;
    return cycle > before.cycle && ["COMPLETED", "PAUSED", "FAILED"].includes(phase);
  });
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "COMPLETED", autonomy.reason);
  assert.equal(autonomy.component.state.metrics[0].value, 1);
  assert.equal(autonomy.jobActivities.filter((item: { kind: string }) => item.kind === "file").length, 1);
  assert.equal(autonomy.decision.nodes.length, 1);
  assert.equal(autonomy.decision.nodes[0].attempts, 2);
  assert.equal(autonomy.decision.nodes[0].status, "succeeded");
});
