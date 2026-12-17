// 真实隔离 Server 中核对科研作业、逐文件提交和进程中断，外部模型提供固定方案。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until } from "./runtime-inference-lab.js";

const report = ".lin/experiments/baseline.json";
const baseline = { action: "write_file", path: report, content: '{"score":82}' };
const condition = { kind: "file_exists", path: report };
const learning = { summary: "检查写入结果", knowledge_update: [], next_question: "" };

function response(steps: object[]) {
  return (phase: string) => {
    if (phase === "decide") return selection;
    if (phase === "reflect") return learning;
    return { decision: "act", reason: "写入本轮指标", steps, success_condition: condition };
  };
}

test("科研作业按原作业号登记独立活动与尝试，在验收后只保留一份终态回执", async t => {
  const flow = await lab(t, response([baseline]));
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const { autonomy, cwd } = await flow.read();
  assert.equal(readFileSync(join(cwd, report), "utf8"), '{"score":82}');
  assert.equal(autonomy.lastResult.status, "succeeded");
  const jobs = autonomy.jobActivities?.filter((row: { kind: string }) => row.kind === "job");
  assert.equal(jobs?.length, 1);
  const job = jobs[0];
  assert.equal(job.jobId, autonomy.lastResult.job_id);
  assert.ok(job.activityId && job.attemptId && job.activityId !== job.attemptId);
  assert.equal(job.status, "succeeded");
  assert.ok(job.receipt);
});

test("相邻写入合批展示时仍逐个持久化文件回执和实际内容摘要", async t => {
  const second = ".lin/experiments/note.txt";
  const flow = await lab(t, response([
    { ...baseline, content: "abc" }, { ...baseline, path: second, content: "hello" },
  ]));
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const { autonomy } = await flow.read();
  const files = autonomy.jobActivities.filter((row: { kind: string }) => row.kind === "file");
  assert.equal(files.length, 2);
  assert.notEqual(files[0].activityId, files[1].activityId);
  assert.notEqual(files[0].attemptId, files[1].attemptId);
  for (const [index, file] of files.entries()) {
    assert.equal(file.jobId, autonomy.lastResult.job_id);
    assert.equal(file.stepIndex, index);
    assert.equal(file.status, "succeeded");
  }
  assert.equal(files[0].receipt, "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(files[1].receipt, "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  assert.equal(readFileSync(join(flow.cwd, second), "utf8"), "hello");
  assert.doesNotMatch(JSON.stringify(files), /hello/);
});

test("第二件文件提交失败时保留首件回执，不重写已完成项或提交第三件", async t => {
  const broken = ".lin/experiments/directory";
  const pending = ".lin/experiments/next.txt";
  const flow = await lab(t, response([
    baseline, { ...baseline, path: broken }, { ...baseline, path: pending },
  ]), {}, cwd => mkdirSync(join(cwd, broken), { recursive: true }));
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const { autonomy } = await flow.read();
  assert.equal(autonomy.lastResult.status, "failed");
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), '{"score":82}');
  assert.equal(existsSync(join(flow.cwd, pending)), false);
  const [, first, second] = autonomy.jobActivities;
  assert.equal(autonomy.jobActivities.length, 3);
  assert.equal(first.status, "succeeded");
  assert.ok(first.receipt);
  assert.equal(second.status, "failed");
  assert.equal(second.receipt, undefined);
  assert.equal(autonomy.decision.budget.spent, 0.3);
});

const command = {
  action: "run_command", program: process.execPath,
  args: ["-e", "require('node:fs').appendFileSync('submitted.txt','x');setTimeout(()=>{},2500)"],
};
const permissions = { commands: [{ program: command.program, args: command.args }] };

test("命令产生影响后硬中断，按原身份暂停核对，保留先前文件凭据和唯一预算", async t => {
  const flow = await lab(t, response([baseline, command]), { permissions });
  const marker = join(flow.cwd, "submitted.txt");
  await until(() => existsSync(marker));
  const before = (await flow.read()).autonomy;
  assert.equal(before.jobActivities[0].status, "running");
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const { autonomy } = await flow.read();
  const [job, file, terminal] = autonomy.jobActivities;
  assert.equal(job.status, "unknown");
  assert.equal(job.activityId, before.jobActivities[0].activityId);
  assert.deepEqual(file, before.jobActivities[1]);
  assert.equal(file.status, "succeeded");
  assert.equal(terminal.status, "unknown");
  assert.equal(terminal.key, before.jobId + ":1");
  assert.equal(terminal.attemptId, before.jobActivities[2].attemptId);
  assert.equal(autonomy.result.status, "interrupted");
  assert.equal(autonomy.decision.budget.spent, 0.3);
  assert.equal(readFileSync(marker, "utf8"), "x");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

test("人工取消保留已产生的外部影响，不将终止确认当作副作用回滚", async t => {
  const pending = ".lin/experiments/not-run.txt";
  const flow = await lab(t, response([baseline, command, { ...baseline, path: pending }]), { permissions });
  const marker = join(flow.cwd, "submitted.txt");
  await until(() => existsSync(marker));
  await flow.command("abort");
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "PAUSED");
  assert.equal(autonomy.result.status, "cancelled");
  const [job, file, terminal] = autonomy.jobActivities;
  assert.equal(job.status, "cancelled");
  assert.equal(file.status, "succeeded");
  assert.equal(terminal.status, "unknown");
  assert.equal(terminal.receipt, undefined);
  assert.equal(readFileSync(marker, "utf8"), "x");
  assert.equal(existsSync(join(flow.cwd, pending)), false);
  assert.equal(autonomy.decision.budget.spent, 0.3);
});

test("普通读取也登记独立工具活动，回执可按公开工具编号核对", async t => {
  const flow = await lab(t, response([baseline, { action: "read_file", path: report }]));
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const { autonomy } = await flow.read();
  const [, file, read] = autonomy.jobActivities;
  assert.equal(read?.kind, "tool");
  assert.equal(read.status, "succeeded");
  assert.equal(read.receipt, autonomy.lastResult.job_id + ":1");
  assert.notEqual(read.attemptId, file.attemptId);
  assert.doesNotMatch(JSON.stringify(read), /score/);
});

test("精确替换按回读文件内容保留独立版本凭据", async t => {
  const flow = await lab(t, response([
    { ...baseline, content: "abc" }, { action: "patch_file", path: report, old_text: "abc", new_text: "hello" },
  ]));
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  const { autonomy } = await flow.read();
  const [, first, patch] = autonomy.jobActivities;
  assert.equal(readFileSync(join(flow.cwd, report), "utf8"), "hello");
  assert.equal(patch?.kind, "file");
  assert.equal(patch.status, "succeeded");
  assert.equal(patch.stepIndex, 1);
  assert.notEqual(first.receipt, patch.receipt);
  assert.equal(patch.receipt, "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
});

const missing = ".lin/experiments/missing.txt";
const final = ".lin/experiments/final.txt";
async function partial(t: import("node:test").TestContext) {
  const flow = await lab(t, response([baseline, { ...baseline, path: missing }, { ...baseline, path: final }]),
    {}, cwd => mkdirSync(join(cwd, missing), { recursive: true }));
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  rmdirSync(join(flow.cwd, missing));
  return flow;
}

test("明确重试只申请补交已证实未执行的文件，重新审批后保留原身份和既有产物", async t => {
  const flow = await partial(t);
  const before = (await flow.read()).autonomy;
  const mtime = statSync(join(flow.cwd, report)).mtimeMs;
  await flow.command("retry");
  await until(async () => {
    const { autonomy } = await flow.read();
    return !!autonomy.approvalId || !!autonomy.jobId || ["FAILED", "PAUSED"].includes(autonomy.phase);
  });
  const { autonomy } = await flow.read();
  assert.ok(autonomy.approvalId, "补交必须再次审批");
  assert.deepEqual(autonomy.plan.steps.map((s: { path: string }) => s.path), [missing, final]);
  assert.equal(existsSync(join(flow.cwd, missing)), false);
  await flow.api(flow.path + "/interventions/" + autonomy.approvalId, { decision: "approve" });
  await until(async () => {
    const { autonomy } = await flow.read();
    return autonomy.lastResult?.status === "succeeded" || ["PAUSED", "FAILED"].includes(autonomy.phase);
  });
  const after = (await flow.read()).autonomy;
  assert.equal(after.lastResult?.status, "succeeded", after.reason);
  assert.equal(statSync(join(flow.cwd, report)).mtimeMs, mtime);
  assert.equal(readFileSync(join(flow.cwd, final), "utf8"), baseline.content);
  const previous = before.jobActivities[2];
  const retry = after.jobActivities.find((a: { attempt: number }) => a.attempt === 2);
  assert.equal(retry.activityId, previous.activityId);
  assert.notEqual(retry.attemptId, previous.attemptId);
  assert.equal(retry.status, "succeeded");
  assert.equal(retry.jobId, after.lastResult.job_id);
  assert.deepEqual(after.jobActivities.slice(0, 3), before.jobActivities);
  assert.equal(flow.calls.filter(phase => phase === "plan").length, 1);
  const reflections = after.modelActivities.filter((row: { phase: string }) => row.phase === "reflect");
  assert.equal(reflections.length, 2);
  assert.ok(reflections[0].key.endsWith(before.lastResult.job_id));
  assert.ok(reflections[1].key.endsWith(after.lastResult.job_id));
});

test("审批期间补交目标已被其他人占用，整批暂停并保留原预算", async t => {
  const flow = await partial(t);
  await flow.command("retry");
  await until(async () => !!(await flow.read()).autonomy.approvalId);
  const { autonomy } = await flow.read();
  writeFileSync(join(flow.cwd, final), "人工提交");
  await flow.api(flow.path + "/interventions/" + autonomy.approvalId, { decision: "approve" });
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const after = (await flow.read()).autonomy;
  assert.equal(readFileSync(join(flow.cwd, final), "utf8"), "人工提交");
  assert.equal(existsSync(join(flow.cwd, missing)), false);
  assert.equal(after.phase, "PAUSED");
  assert.equal(after.decision.budget.spent, 0.3);
  assert.deepEqual(after.jobActivities, autonomy.jobActivities);
});
