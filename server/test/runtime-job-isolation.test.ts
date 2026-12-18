// 同一隔离服务中，核对同名并发任务、原作业身份、回执和预算隔离。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until } from "./runtime-inference-lab.js";

const marker = "submitted.txt";
const condition = { kind: "file_exists", path: marker };

function operation(script: string) {
  const command = { program: process.execPath, args: ["-e", script] };
  const response = (phase: string) => {
    if (phase === "decide") return selection;
    if (phase === "reflect") return { summary: "核对执行结果", knowledge_update: [], next_question: "" };
    return { decision: "act", reason: "登记基线", steps: [{ action: "run_command", ...command }], success_condition: condition };
  };
  return { response, permissions: { commands: [command] } };
}

test("同名作业在同一服务并发执行，停止和核对一个任务不得改写另一份凭据与成本", async t => {
  const { response, permissions } = operation("require('node:fs').appendFileSync('submitted.txt','x');setTimeout(()=>{},30000)");
  const a = await lab(t, response, { permissions });
  const cwd = join(a.cwd, "second");
  mkdirSync(cwd);
  const { task } = await a.api("tasks", { mode: "research", cwd, message: "建立基线并保留报告",
    model: { provider: "local", modelId: "lab" }, maxCycles: 1, permissions });
  const path = "tasks/" + task.id;
  const read = async () => (await a.api(path)).task.autonomy;
  await until(() => existsSync(join(a.cwd, marker)) && existsSync(join(cwd, marker)));
  const { autonomy: first } = await a.read(), second = await read();
  assert.equal(task.title, a.task.title);
  assert.notEqual(first.jobId, second.jobId);
  assert.equal(first.jobActivities[1].status, "running");
  assert.equal(second.jobActivities[1].status, "running");
  await a.command("abort");
  assert.deepEqual((await read()).jobActivities, second.jobActivities);
  await a.api(path + "/commands", { type: "abort" });
  const { jobId, attemptId } = first.jobActivities[0];
  const jobReview = { jobId, attemptId, decision: "record", evidence: "receipt-a" };
  await assert.rejects(a.api(path + "/commands", { type: "retry", jobReview }), /409 .*job_review_conflict/);
  await a.api(a.path + "/commands", { type: "retry", jobReview });
  const left = (await a.read()).autonomy, right = await read();
  assert.equal(left.jobActivities[0].reviews[0].evidence, "receipt-a");
  assert.equal(right.jobActivities[0].reviews, undefined);
  assert.equal(left.decision.budget.spent, 0.3);
  assert.equal(right.decision.budget.spent, 0.3);
  assert.equal(readFileSync(join(a.cwd, marker), "utf8"), "x");
  assert.equal(readFileSync(join(cwd, marker), "utf8"), "x");
});

test("不可逆命令失败并改变项目事实后，即使尚有预算也禁止自动重投", async t => {
  const { response, permissions } = operation([
    "const fs=require('node:fs')",
    "fs.appendFileSync('submitted.txt','x')",
    "fs.mkdirSync('.lin/experiments',{recursive:true})",
    "fs.writeFileSync('.lin/experiments/partial.json','{}')",
    "process.exit(1)",
  ].join(";"));
  const flow = await lab(t, response, { permissions, maxCycles: 3 });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const { autonomy } = await flow.read();
  assert.equal(readFileSync(join(flow.cwd, marker), "utf8"), "x");
  assert.equal(autonomy.decision.budget.spent, 0.3);
  assert.equal(autonomy.jobActivities.length, 2);
  assert.equal(autonomy.jobActivities[0].status, "failed");
  assert.equal(autonomy.jobActivities[1].status, "unknown");
  await assert.rejects(flow.command("retry"), /409 .*job_review_required/);
});

test("文件部分失败后的观察即使看见首件新产物，也不能自动重写已确认前缀", async t => {
  const report = ".lin/experiments/baseline.json";
  const blocked = ".lin/experiments/blocked";
  const flow = await lab(t, phase => {
    if (phase === "decide") return selection;
    if (phase === "reflect") return { summary: "核对提交", knowledge_update: [], next_question: "" };
    return { decision: "act", reason: "写入本轮结果",
      steps: [report, blocked].map(path => ({ action: "write_file", path, content: "{}" })),
      success_condition: { kind: "file_exists", path: report } };
  }, { maxCycles: 3 }, cwd => mkdirSync(join(cwd, blocked), { recursive: true }));
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const { autonomy } = await flow.read();
  assert.equal(autonomy.jobActivities.length, 3);
  assert.equal(autonomy.lastResult.status, "failed");
  assert.equal(autonomy.decision.budget.spent, 0.3);
  assert.equal(autonomy.jobActivities[1].status, "succeeded");
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), "{}");
});
