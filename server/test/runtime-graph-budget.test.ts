// 通过隔离关系图命令检查手动模型分析与原科研任务共享预算。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { lab, until, wait } from "./runtime-inference-lab.js";

const usage = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };
const proposal = { ...wait, candidates: [] };
const summaries = { presentations: [{ node: "mission", title: "说明", summary: "等待数据" }] };

async function summarize(flow: Awaited<ReturnType<typeof lab>>) {
  const task = await flow.read();
  return flow.api(flow.path + "/components/research-graph", {
    action: "summarize", component: "research-graph", revision: task.lastEventSeq,
  });
}

test("手动生成节点说明也必须先取得请求预算，超额时模型不收到任务", async t => {
  const flow = await lab(t, phase => phase === "summarize" ? summaries : proposal,
    { budget: { requests: 1 } }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await assert.rejects(summarize(flow), /400.*(预算|额度|上限)/);
  assert.deepEqual(flow.calls, ["decide"]);
  assert.equal((await flow.read()).autonomy.decision.mission.presentation, undefined);
  const account = await flow.api("runtime/" + flow.path + "/budget");
  assert.equal(account.requests.used, 1);
});

test("手动摘要纠正有独立尝试，完成后回读使用原摘要，不再结算", async t => {
  let attempts = 0;
  const flow = await lab(t, phase => {
    if (phase !== "summarize") return proposal;
    return ++attempts === 1 ? { presentations: [] } : summaries;
  }, { budget: { requests: 3 } }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await summarize(flow);
  await summarize(flow);
  const task = await flow.read();
  assert.equal(task.autonomy.decision.mission.presentation.title, "说明");
  assert.deepEqual(flow.calls, ["decide", "summarize", "summarize"]);
  const reviews = task.autonomy.modelActivities.slice(1);
  assert.equal(reviews.length, 2);
  assert.equal(reviews[0].status, "failed");
  assert.equal(reviews[1].status, "succeeded");
  assert.equal(reviews[1].attempt, 2);
  const account = await flow.api("runtime/" + flow.path + "/budget");
  assert.equal(account.requests.used, 3);
  assert.equal(account.tokens.used, 30);
  assert.equal(account.requests.reserved, 0);
});
