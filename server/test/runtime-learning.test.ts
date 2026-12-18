// 经真实任务和实测输出核对滚动假设、最佳证据与停滞复核。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const path = ".lin/experiments/score.json";
const condition = { kind: "metric", path, key: "score", operator: ">=", value: 90 };
const reflect = { summary: "当前指标有差距", knowledge_update: [], next_question: "比较下一种方案" };
function candidate(round: number) {
  return { ...selection.candidates[0], expected_gain: 0.2 * round, key: "choice" + round, objective: "试验方案" + round };
}
function measure(score: number) {
  return {
    decision: "act", reason: "记录本轮受控测量",
    steps: [{ action: "write_file", path, content: JSON.stringify({ score }) }],
    success_condition: condition,
  };
}

test("历史最佳按同口径跨轮保留，连续两次没有进展就暂停复核", async t => {
  let planned = 0;
  const flow = await lab(t, phase => {
    if (phase === "reflect") return reflect;
    if (phase === "plan") return measure([80, 60, 70][planned++]!);
    if (planned >= 3) return { ...wait, candidates: [] };
    return { ...selection, candidates: [candidate(planned + 1)] };
  }, { maxCycles: 6 });
  await until(async () => {
    const { autonomy } = await flow.read();
    return autonomy.phase === "PAUSED" || (autonomy.plan?.decision === "wait" && autonomy.phase === "WAITING");
  });
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /连续两次.*进展/);
  const { experiments } = autonomy.decision;
  assert.equal(experiments.stalled, 2);
  assert.deepEqual(experiments.rounds.map((r: { actual: number }) => r.actual), [80, 60, 70]);
  assert.equal(experiments.best[0].actual, 80);
  assert.equal(experiments.best[0].jobId, experiments.rounds[0].jobId);
  assert.equal(autonomy.decision.nodes.length, 3);
  assert.equal(flow.calls.filter(p => p === "plan").length, 3);
  await flow.restart();
  assert.deepEqual((await flow.read()).autonomy.decision.experiments, experiments);
});

test("失败作业的反证进入下一轮假设，支持与推翻条件留在新节点", async t => {
  let calls = 0, prior = "";
  const flow = await lab(t, (phase, input) => {
    if (phase === "reflect") return reflect;
    if (phase === "plan") return calls === 1 ? measure(72) : wait;
    if (++calls === 1) return { ...selection, candidates: [candidate(1)] };
    const view = JSON.parse(JSON.stringify(input)).tree.experiments;
    prior = view?.latest?.jobId ?? "";
    return { ...selection, candidates: [{
      ...candidate(2),
      hypothesis: { support: "提高到九十分", refute: "仍低于七十五", method: "锁定输入只替换参数",
        stop: "试一次", evidenceJobId: prior },
    }] };
  }, { maxCycles: 4 });
  await until(async () => calls >= 2 && ["WAITING", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const tree = (await flow.read()).autonomy.decision;
  assert.equal(prior, tree.nodes[0].result.job_id);
  assert.equal(tree.nodes[1].hypothesis.evidenceJobId, prior);
  assert.equal(tree.nodes[1].hypothesis.refute, "仍低于七十五");
  assert.equal(tree.experiments.rounds[0].actual, 72);
});

test("间接探索的高收益不能挤占未授权额度，候选保留成本与原因", async t => {
  let selected = "";
  const flow = await lab(t, (phase, input) => {
    if (phase === "plan") {
      selected = JSON.parse(JSON.stringify(input)).goal;
      return wait;
    }
    return { ...selection, candidates: [
      { ...candidate(1), expected_gain: 1, kind: "explore", estimate: {
        relation: "indirect", information: 0.9, novelty: 0.9, risk: 0.2, duration: 0.5,
      } },
      { ...candidate(2), expected_gain: 0.6 },
    ] };
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const tree = (await flow.read()).autonomy.decision;
  assert.equal(selected, "试验方案2");
  assert.equal(tree.nodes[0].estimate.information, 0.9);
  assert.match(tree.nodes[0].deferred, /探索额度/);
  assert.equal(tree.horizon.length, 1);
  assert.equal(tree.budget.spent, 0);
});

test("已授权探索按同一成本同时占两项额度，耗尽后停止并在重启后保留账目", async t => {
  let calls = 0;
  const flow = await lab(t, phase => {
    if (phase === "plan") return measure(76);
    if (phase === "reflect") return reflect;
    return { ...selection, candidates: [{ ...candidate(++calls), kind: "explore", estimate: {
      relation: "indirect", information: 0.5, novelty: 0.9, risk: 0, duration: 0.2,
    } }] };
  }, { maxCycles: 4, explorationBudget: 0.3 });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  assert.equal(flow.calls.filter(p => p === "plan").length, 1);
  assert.match((await flow.read()).autonomy.reason, /探索额度/);
  await flow.restart();
  const { decision } = (await flow.read()).autonomy;
  assert.deepEqual(decision.exploration, { limit: 0.3, spent: 0.3 });
  assert.equal(decision.budget.spent, 0.3);
  assert.equal(decision.experiments.rounds.length, 1);
});

test("改写结果文件与更换节点名称不能重试同版输入上的相同方案", async t => {
  let attempts = 0;
  const acceptance = { input: "README.md", report: path, metrics: [{ key: "score", operator: ">=", value: 90 }] };
  const flow = await lab(t, phase => {
    if (phase === "plan") return measure(77);
    if (phase === "reflect") return reflect;
    if (attempts >= 2) return { ...wait, candidates: [] };
    return { ...selection, candidates: [candidate(++attempts)] };
  }, { maxCycles: 5, acceptance }, cwd => writeFile(join(cwd, "README.md"), "same sample"));
  await until(async () => {
    const { autonomy: a } = await flow.read();
    return a.phase === "PAUSED" || (a.phase === "WAITING" && a.plan?.decision === "wait");
  });
  const { autonomy } = await flow.read();
  assert.equal(autonomy.decision.experiments.rounds.length, 1);
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /相同计划/);
  assert.equal(autonomy.decision.budget.spent, 0.3);
});

test("伪造的反证让候选等待核对，不得执行或消耗实验额度", async t => {
  const flow = await lab(t, phase => {
    if (phase === "plan") return measure(70);
    return { ...selection, candidates: [{
      ...candidate(1), hypothesis: {
        support: "超过基线", refute: "低于基线", method: "对照", stop: "查到一份实测", evidenceJobId: "not-a-real-job",
      },
    }] };
  });
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /未核实的作业/);
  assert.equal(autonomy.decision.budget.spent, 0);
  assert.deepEqual(flow.calls, ["decide"]);
});
