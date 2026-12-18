// 通过真实科研任务与项目报告验证多条件同版本验收。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lab, until, wait } from "./runtime-inference-lab.js";

const acceptance = {
  input: "sample.dat", report: "candidate.json",
  metrics: [{ key: "score", operator: ">=", value: 90 }, { key: "loss", operator: "<=", value: 3 }],
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const sample = { candidateId: "trial-a", inputSha256: hash("V1"), score: 93, loss: 10 };
const propose = { ...wait, mission_condition: { kind: "metric", path: "candidate.json", ...acceptance.metrics[0] }, candidates: [] };
const reflection = { summary: "回看实测", next_question: "是否达标", knowledge_update: [] };

function prepare(data: object, input = "V1") {
  return async (cwd: string) => {
    await writeFile(join(cwd, "sample.dat"), input);
    await writeFile(join(cwd, "candidate.json"), JSON.stringify(data));
  };
}

test("单项通过和模型降低要求均不能将部分达成写成目标完成", async t => {
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose, { acceptance }, prepare(sample));
  await until(async () => ["WAITING", "COMPLETED", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  const proof = state.decision.assessment;
  assert.equal(proof?.status, "partial");
  assert.equal(proof.candidateId, "trial-a");
  assert.equal(proof.reportSha256, hash(JSON.stringify(sample)));
  assert.deepEqual(proof.checks.map((row: { actual: number; gap: number }) => [row.actual, row.gap]), [[93, 0], [10, 7]]);
  assert.equal(state.phase, "WAITING");
  assert.deepEqual(flow.calls, ["decide"]);
});

test("旧版数据拿到全部分数也只算过期，等待新版候选", async t => {
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose,
    { acceptance }, prepare({ ...sample, loss: 0 }, "V2"));
  await until(async () => !!(await flow.read()).autonomy.decision.assessment);
  const state = (await flow.read()).autonomy;
  assert.equal(state.decision.assessment.status, "expired");
  assert.equal(state.decision.assessment.inputSha256, hash("V2"));
  assert.notEqual(state.phase, "COMPLETED");
  assert.deepEqual(flow.calls, ["decide"]);
});

test("反思期间替换同名报告，不能把第二个候选并入第一次验收", async t => {
  let project = "";
  const flow = await lab(t, async phase => {
    if (phase !== "reflect") return propose;
    await writeFile(join(project, "candidate.json"), JSON.stringify({ ...sample, candidateId: "trial-b", loss: 1 }));
    return reflection;
  }, { acceptance }, async cwd => {
    project = cwd;
    await prepare({ ...sample, loss: 2 })(cwd);
  });
  await until(async () => ["PAUSED", "COMPLETED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "PAUSED");
  assert.equal(state.decision.assessment?.status, "expired");
  assert.equal(state.decision.assessment?.candidateId, "trial-a");
  assert.match(state.reason, /报告|证据/);
  assert.deepEqual(flow.calls, ["reflect"]);
});

test("相对改善由基线和同一输入的候选复算，不能直接采信报告的自评分数", async t => {
  const reduction = { baseline: "baseline.json", key: "bytes", minimumPercent: 10 };
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose, { acceptance: { ...acceptance, reduction } },
    async cwd => {
      await prepare({ ...sample, loss: 0, bytes: 95, improvement: 60 })(cwd);
      await writeFile(join(cwd, "baseline.json"), JSON.stringify({ inputSha256: hash("V1"), bytes: 100 }));
    });
  await until(async () => !!(await flow.read()).autonomy.decision.assessment);
  const { assessment } = (await flow.read()).autonomy.decision;
  assert.equal(assessment.status, "partial");
  assert.equal(assessment.checks[2].actual, 5);
  assert.equal(assessment.checks[2].gap, 5);
  assert.equal(assessment.baselineSha256, hash(JSON.stringify({ inputSha256: hash("V1"), bytes: 100 })));
});

test("即便报告自称字节一致，也要独立核对实际交付文件", async t => {
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose,
    { acceptance: { ...acceptance, output: "decoded.bin" } }, async cwd => {
      await prepare({ ...sample, loss: 0 })(cwd);
      await writeFile(join(cwd, "decoded.bin"), "changed");
    });
  await until(async () => !!(await flow.read()).autonomy.decision.assessment);
  const { assessment } = (await flow.read()).autonomy.decision;
  assert.equal(assessment.status, "partial");
  assert.equal(assessment.outputSha256, hash("changed"));
  assert.deepEqual(assessment.checks.at(-1), { key: "输出字节一致", operator: "==", value: 1, actual: 0, gap: 1 });
});

test("决策只引入当前验收条件与差距，不能把报告存在当成达标", async t => {
  let sent = "";
  const flow = await lab(t, (_, context) => { sent = JSON.stringify(context); return propose; },
    { acceptance }, prepare(sample));
  await until(async () => !!(await flow.read()).autonomy.decision.assessment);
  const { tree } = JSON.parse(sent);
  assert.deepEqual(tree.acceptance?.metrics, acceptance.metrics);
  assert.deepEqual(tree.acceptance?.remaining, [{ key: "loss", actual: 10, gap: 7 }]);
  assert.equal(tree.mission.condition, undefined);
  assert.equal(sent.includes("reportSha256"), false);
  assert.equal(sent.includes("inputSha256"), false);
});

test("等候候选时已经固定基线，换掉较优基线不能制造性能提升", async t => {
  const reduction = { baseline: "baseline.json", key: "bytes", minimumPercent: 10 };
  const version = (bytes: number) => JSON.stringify({ inputSha256: hash("V1"), bytes });
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose,
    { acceptance: { ...acceptance, reduction }, maxCycles: 3 }, async cwd => {
      await writeFile(join(cwd, "sample.dat"), "V1");
      await writeFile(join(cwd, "baseline.json"), version(100));
    });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.equal((await flow.read()).autonomy.decision.assessment.baselineSha256, hash(version(100)));
  await writeFile(join(flow.cwd, "baseline.json"), version(200));
  await writeFile(join(flow.cwd, "candidate.json"), JSON.stringify({ ...sample, loss: 1, bytes: 95 }));
  await writeFile(join(flow.cwd, "ready.txt"), "yes");
  await until(async () => (await flow.read()).autonomy.cycle >= 2);
  await until(async () => ["WAITING", "PAUSED", "COMPLETED"].includes((await flow.read()).autonomy.phase));
  const { assessment } = (await flow.read()).autonomy.decision;
  assert.equal(assessment.status, "expired");
  assert.equal(assessment.baselineSha256, hash(version(100)));
  assert.match(assessment.reason, /基线/);
});

test("达标后冻结证据和原目标，重启不能通过重试或补充继续花费", async t => {
  const flow = await lab(t, phase => phase === "reflect" ? reflection : propose,
    { acceptance }, prepare({ ...sample, loss: 1 }));
  await until(async () => (await flow.read()).autonomy.phase === "COMPLETED");
  const prior = await flow.read();
  assert.equal(prior.autonomy.decision.assessment.status, "met");
  await flow.restart();
  await assert.rejects(flow.command("retry"), /409.*goal_frozen/);
  await assert.rejects(flow.api(flow.path + "/commands", { type: "steer", message: "请改目标" }), /409.*goal_frozen/);
  const task = await flow.read();
  assert.deepEqual(task.autonomy.decision, prior.autonomy.decision);
  assert.equal(task.autonomy.goal, prior.autonomy.goal);
  assert.equal(task.autonomy.phase, "COMPLETED");
  assert.deepEqual(flow.calls, ["reflect"]);
});

test("验收参数含未知条件时在任务创建前返回 400，不能丢弃条件后继续", async t => {
  let calls = 0;
  await assert.rejects(lab(t, () => { calls++; return propose; }, {
    acceptance: { ...acceptance, metrics: [{ ...acceptance.metrics[0], path: "other.json" }] },
  }), /400.*bad_request/);
  assert.equal(calls, 0);
});
