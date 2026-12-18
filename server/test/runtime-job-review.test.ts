// 通过隔离服务的命令、审批和项目产物核验未知作业的人工处理边界。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab, selection, until } from "./runtime-inference-lab.js";

const marker = "external.txt";
const command = {
  action: "run_command", program: process.execPath,
  args: ["-e", "require('node:fs').appendFileSync('external.txt','x');setTimeout(()=>{},3000)"],
};
const report = ".lin/experiments/alternative.txt";

async function interrupted(t: TestContext) {
  let plans = 0;
  const flow = await lab(t, phase => {
    if (phase === "decide") return selection;
    if (phase === "reflect") return { summary: "核对外部提交", knowledge_update: [], next_question: "" };
    const steps = ++plans === 1 ? [command] : [{ action: "write_file", path: report, content: "重新规划" }];
    return { decision: "act", reason: "保存观测", steps, success_condition: { kind: "file_exists", path: report } };
  }, { permissions: { commands: [{ program: command.program, args: command.args }] } });
  await until(() => existsSync(join(flow.cwd, marker)));
  await flow.command("abort");
  const { autonomy } = await flow.read();
  assert.equal(autonomy.jobActivities[1].status, "unknown");
  const { jobId, attemptId } = autonomy.jobActivities[0];
  return { ...flow, identity: { jobId, attemptId } };
}

test("未知外部动作禁止用普通重试、重新打开或追加指令绕过核对", async t => {
  const flow = await interrupted(t);
  const before = await flow.read();
  for (const type of ["retry", "reopen", "prompt", "steer", "followUp"]) {
    await assert.rejects(flow.api(flow.path + "/commands", { type, message: "再做一次" }), /409 .*job_review_required/);
  }
  assert.deepEqual((await flow.read()).autonomy, before.autonomy);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  assert.equal(readFileSync(join(flow.cwd, marker), "utf8"), "x");
});

test("人工补证按原作业和尝试登记引用，保持未知状态并拒绝过期回执", async t => {
  const flow = await interrupted(t);
  const record = { ...flow.identity, decision: "record", evidence: "lab.receipt-42" };
  const submit = (jobReview: object) => flow.api(flow.path + "/commands", { type: "retry", jobReview });
  await assert.rejects(submit({ ...record, attemptId: "expired" }), /409 .*job_review_conflict/);
  await assert.rejects(submit({ ...record, evidence: "含有私人正文\n" }), /409 .*job_review_conflict/);
  await submit(record);
  await submit(record);
  const { autonomy } = await flow.read();
  const [job, terminal] = autonomy.jobActivities;
  assert.equal(job.reviews.length, 1);
  assert.equal(job.reviews[0].decision, "record");
  assert.equal(job.reviews[0].evidence, "lab.receipt-42");
  assert.equal(terminal.status, "unknown");
  assert.equal(autonomy.phase, "PAUSED");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

test("放弃原作业保留未知证据和已预留成本，普通重试仍不能恢复执行", async t => {
  const flow = await interrupted(t);
  const jobReview = { ...flow.identity, decision: "abandon" };
  await flow.api(flow.path + "/commands", { type: "retry", jobReview });
  await assert.rejects(flow.command("retry"), /409 .*job_review_required/);
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "PAUSED");
  assert.equal(autonomy.jobActivities[0].reviews[0].decision, "abandon");
  assert.equal(autonomy.jobActivities[1].status, "unknown");
  assert.equal(autonomy.decision.budget.spent, 0.3);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

test("风险确认只开新规划，原命令不重放，白名单内的新写入也须单独批准", async t => {
  const flow = await interrupted(t);
  const original = (await flow.read()).autonomy;
  const replan = (acceptRisk: boolean) => flow.api(flow.path + "/commands", {
    type: "retry", jobReview: { ...flow.identity, decision: "replan", acceptRisk },
  });
  await assert.rejects(replan(false), /409 .*job_review_conflict/);
  await replan(true);
  await until(async () => {
    const { autonomy } = await flow.read();
    return !!autonomy.approvalId || !!autonomy.jobId || ["PAUSED", "FAILED"].includes(autonomy.phase);
  });
  const { autonomy } = await flow.read();
  assert.ok(autonomy.approvalId, autonomy.reason);
  assert.equal(autonomy.jobActivities[0].reviews[0].decision, "replan");
  assert.equal(autonomy.jobActivities[0].reviews[0].acceptRisk, true);
  assert.deepEqual(autonomy.jobActivities[1], original.jobActivities[1]);
  assert.deepEqual(flow.calls, ["decide", "plan", "decide", "plan"]);
  assert.equal(existsSync(join(flow.cwd, report)), false);
  await flow.api(flow.path + "/interventions/" + autonomy.approvalId, { decision: "approve" });
  await until(async () => (await flow.read()).autonomy.lastResult?.status === "succeeded");
  const after = (await flow.read()).autonomy;
  assert.notEqual(after.lastResult.job_id, flow.identity.jobId);
  assert.equal(after.decision.budget.spent, 0.6);
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), "重新规划");
  assert.equal(readFileSync(join(flow.cwd, marker), "utf8"), "x");
});

test("核对参数仅限科研重试命令，不能透传到其他操作或开发任务", async t => {
  const flow = await interrupted(t);
  const jobReview = { ...flow.identity, decision: "abandon" };
  await assert.rejects(flow.api(flow.path + "/commands", { type: "getQueue", jobReview }), /409 .*job_review_conflict/);
  const { task } = await flow.api("tasks", { cwd: flow.cwd, model: { provider: "local", modelId: "lab" } });
  await assert.rejects(flow.api("tasks/" + task.id + "/commands", { type: "retry", jobReview }), /409 .*job_review_conflict/);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});
