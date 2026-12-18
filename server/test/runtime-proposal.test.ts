// 通过实际模型入口核对候选关系纠错、用量与副作用边界。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const invalid = {
  ...selection, candidates: [...selection.candidates, {
    ...selection.candidates[0], key: "save", parent: "measure", objective: "保存结果",
  }],
};

test("模型误把执行节点当作分组时仅纠正一次，原错误候选不落库且不进入实验", async t => {
  const messages: string[] = [];
  const flow = await lab(t, (phase, _context, sent) => {
    if (phase !== "decide") return wait;
    messages.push(JSON.stringify(sent.at(-1)?.content));
    return messages.length === 1 ? invalid : { ...wait, candidates: [] };
  });
  await until(async () => ["FAILED", "WAITING", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "WAITING", state.reason);
  assert.deepEqual(flow.calls, ["decide", "decide"]);
  assert.match(messages[1], /validation_error.*parent/);
  assert.doesNotMatch(messages[1], /保存结果/);
  assert.equal(state.decision.nodes.length, 0);
  assert.deepEqual(state.modelActivities.map((a: { status: string }) => a.status), ["failed", "succeeded"]);
  assert.equal(state.decision.budget.spent, 0);
});


test("错误分组耗尽一次请求额度时保留失败回执，不再发出纠错请求", async t => {
  const flow = await lab(t, () => invalid, { budget: { requests: 1 } });
  await until(async () => ["FAILED", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.deepEqual(flow.calls, ["decide"]);
  assert.match(state.reason, /预算|请求|额度/);
  assert.equal(state.modelActivities.length, 1);
  assert.equal(state.modelActivities[0].status, "failed");
  assert.equal(state.decision.nodes.length, 0);
});
