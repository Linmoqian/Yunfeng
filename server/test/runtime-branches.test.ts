// 通过隔离 HTTP 服务、持久任务和实际产物核验子工作流分支。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const artifact = ".lin/experiments/result.txt";
const branch = (key: string, ...dependsOn: string[]) => ({ key, goal: "验证 " + key, decisionBudget: 0.4, dependsOn, artifact });
const call = (flow: Flow, action: string, extra?: object) => flow.api("runtime/branches", { action, taskId: flow.task.id, ...extra });
const run = async (flow: Flow, branches: object[]) => call(flow, "start", { expectedVersion: (await flow.read()).runtime.version, branches });

async function paused(t: TestContext, response: Parameters<typeof lab>[1] = () => ({ ...wait, candidates: [] }), options = {}) {
  const flow = await lab(t, response, { maxCycles: 12, decisionBudget: 2, ...options });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  return flow;
}

test("拒绝循环依赖，父任务版本、目录和已有任务均保持不变", async t => {
  const flow = await paused(t);
  const { version } = (await flow.read()).runtime;
  await assert.rejects(run(flow, [branch("A", "B"), branch("B", "A")]), /400 .*invalid_branch/);
  assert.equal((await flow.read()).runtime.version, version);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  assert.equal(existsSync(join(flow.cwd, ".lin/experiments/branches")), false);
});

test("父任务一次分配决策额度，只启动无前置依赖的子任务，重发旧请求不再扣款", async t => {
  const flow = await paused(t);
  const version = (await flow.read()).runtime.version;
  const branches = [branch("B", "A"), branch("A")];
  const batch = await run(flow, branches);
  assert.equal(batch.status, "active");
  assert.deepEqual(batch.branches.map((row: {key: string}) => row.key), ["A", "B"]);
  assert.equal(batch.branches[1].childTaskId, undefined);
  const child = (await flow.api("tasks/" + batch.branches[0].childTaskId)).task;
  assert.equal(child.autonomy.origin.parentTaskId, flow.task.id);
  assert.equal(child.autonomy.origin.kind, "branch");
  assert.equal(child.autonomy.origin.artifact, artifact);
  assert.equal(child.autonomy.decision.budget.limit, 0.4);
  assert.equal(child.cwd, join(flow.cwd, ".lin/experiments/branches", batch.id, "1"));
  assert.equal((await flow.api("tasks")).tasks.length, 2);
  assert.deepEqual((await call(flow, "inspect")).branches, batch.branches);
  await assert.rejects(call(flow, "start", { branches, expectedVersion: version }), /409 .*branch_conflict/);
  const parent = await flow.read();
  assert.equal(parent.autonomy.phase, "PAUSED");
  assert.deepEqual(parent.autonomy.decision.budget, { limit: 2, spent: 0.8 });
  assert.equal(parent.autonomy.branches.id, batch.id);
});

test("分支在途时父任务禁止自行继续，保持原任务和已分配额度", async t => {
  const flow = await paused(t);
  const batch = await run(flow, [branch("A"), branch("B", "A")]);
  await assert.rejects(flow.command("retry"), /409 .*branch_conflict/);
  const parent = await flow.read();
  assert.equal(parent.autonomy.phase, "PAUSED");
  assert.equal(parent.autonomy.branches.id, batch.id);
  assert.equal(parent.autonomy.decision.budget.spent, 0.8);
});

function respond(phase: string, context: unknown, path = artifact) {
  const input = JSON.stringify(context);
  if (phase === "decide") {
    if (input.includes("建立基线并保留报告")) return { ...wait, candidates: [] };
    return { ...selection, mission_condition: { kind: "file_exists", path: artifact } };
  }
  if (phase === "plan") return {
    decision: "act", reason: "写入分支结果", success_condition: { kind: "file_exists", path },
    steps: [{ action: "write_file", path, content: input.includes("验证 A") ? "样本 A" : "样本 B" }],
  };
  return { summary: "完成核验", knowledge_update: [], next_question: "" };
}

test("子任务尝试写入其他文件时原地暂停，无额外审批或越权文件", async t => {
  const unauthorized = ".lin/experiments/other.txt";
  const flow = await paused(t, (phase, body) => respond(phase, body, unauthorized));
  const { branches } = await run(flow, [branch("A"), branch("B", "A")]);
  const child = async () => (await flow.api("tasks/" + branches[0].childTaskId)).task;
  await until(async () => {
    const state = (await child()).autonomy;
    return state.phase === "PAUSED" || !!state.jobId || !!state.lastResult || !!state.approvalId;
  });
  const task = await child();
  assert.match(task.autonomy.reason, /分支.*产物/);
  assert.equal(task.autonomy.phase, "PAUSED");
  assert.equal(task.pendingApprovalIds.length, 0);
  assert.equal(task.autonomy.jobId, undefined);
  assert.equal(existsSync(join(task.cwd, unauthorized)), false);
  assert.equal((await call(flow, "inspect")).branches[1].childTaskId, undefined);
});

test("模型规划期间人工抢先创建原件，分支不得覆盖或认领外部产物", async t => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  t.after(() => resume());
  const flow = await paused(t, async (phase, body) => {
    if (phase === "plan") await gate;
    return respond(phase, body);
  });
  const { branches } = await run(flow, [branch("A"), branch("B", "A")]);
  const child = async () => (await flow.api("tasks/" + branches[0].childTaskId)).task;
  await until(() => flow.calls.includes("plan"));
  const { cwd } = await child();
  mkdirSync(join(cwd, ".lin/experiments"), { recursive: true });
  const file = join(cwd, artifact);
  writeFileSync(file, "人工保留原件");
  resume();
  await until(async () => !!(await child()).autonomy.lastResult);
  assert.equal(readFileSync(file, "utf8"), "人工保留原件");
  const row = await child();
  assert.equal(row.autonomy.lastResult.status, "failed");
  assert.equal((await call(flow, "inspect")).branches[1].childTaskId, undefined);
});

test("执行前更换分支目录，已有计划不得向同名新目录写入", async t => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  t.after(() => resume());
  const flow = await paused(t, async (phase, context) => {
    if (phase === "plan") await gate;
    return respond(phase, context);
  });
  const batch = await run(flow, [branch("A"), branch("B", "A")]);
  const child = async () => (await flow.api("tasks/" + batch.branches[0].childTaskId)).task;
  await until(() => flow.calls.includes("plan"));
  const { cwd } = await child();
  assert.match(batch.id, /^[a-f0-9-]{36}$/);
  assert.equal(cwd, join(flow.cwd, ".lin/experiments/branches", batch.id, "1"));
  renameSync(cwd, cwd + "-archived");
  mkdirSync(cwd);
  resume();
  await until(async () => {
    const state = (await child()).autonomy;
    return state.phase === "PAUSED" || !!state.lastResult;
  });
  assert.equal(existsSync(join(cwd, artifact)), false);
  assert.equal(existsSync(join(cwd + "-archived", artifact)), false);
  assert.match((await child()).autonomy.reason, /分支目录/);
});

test("同名产物逆序完成，父任务只按分配顺序合并实测结果和作业凭据", async t => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const flow = await paused(t, async (phase, context) => {
    if (phase === "plan" && JSON.stringify(context).includes("验证 A")) await pending;
    return respond(phase, context);
  });
  const batch = await run(flow, [branch("A"), branch("B")]);
  const [a, b] = batch.branches;
  const second = async () => (await flow.api("tasks/" + b.childTaskId)).task;
  await until(async () => (await second()).status === "completed");
  const bTask = await second();
  assert.equal(readFileSync(join(bTask.cwd, artifact), "utf8"), "样本 B");
  assert.equal(existsSync(join(flow.cwd, a.directory, artifact)), false);
  assert.deepEqual((await call(flow, "inspect")).merged, []);
  release();
  await until(async () => (await call(flow, "inspect")).status === "completed");
  const result = (await flow.read()).autonomy.branches;
  assert.deepEqual(result.merged.map((entry: { key: string }) => entry.key), ["A", "B"]);
  for (const row of result.merged) {
    const child = (await flow.api("tasks/" + row.childTaskId)).task;
    const expected = "样本 " + row.key;
    assert.equal(readFileSync(join(flow.cwd, row.path), "utf8"), expected);
    assert.equal(row.digest, "sha256:" + createHash("sha256").update(expected).digest("hex"));
    assert.equal(row.jobId, child.autonomy.decision.experiments.rounds[0].jobId);
    assert.equal(row.verificationJobId, child.autonomy.lastResult.job_id);
    assert.equal(row.evaluation.passed, true);
  }
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.equal((await flow.read()).autonomy.decision.budget.spent, 0.8);
});

test("子任务独立重启时拒读被替换的分支目录，不产生额外模型请求", async t => {
  const flow = await paused(t);
  const batch = await run(flow, [branch("A"), branch("B", "A")]);
  const child = async () => (await flow.api("tasks/" + batch.branches[0].childTaskId)).task;
  await until(async () => (await child()).autonomy.phase === "WAITING");
  const { cwd, runtime } = await child();
  const count = flow.calls.length;
  assert.match(batch.id, /^[a-f0-9-]{36}$/);
  assert.equal(cwd, join(flow.cwd, ".lin/experiments/branches", batch.id, "1"));
  await flow.restart(() => {
    renameSync(cwd, cwd + "-before");
    mkdirSync(cwd);
    writeFileSync(join(cwd, "ready.txt"), "替换目录中的未授权事实");
  });
  await until(async () => {
    const task = await child();
    return task.runtime.version > runtime.version && ["WAITING", "PAUSED"].includes(task.autonomy.phase);
  });
  assert.equal(flow.calls.length, count);
  assert.match((await child()).autonomy.reason, /分支目录/);
  assert.equal((await child()).autonomy.phase, "PAUSED");
  assert.equal((await call(flow, "inspect")).branches[1].childTaskId, undefined);
});

test("等待中的前置分支换进程恢复，核验完成后仅启动一次后继分支", async t => {
  let ready = false;
  const flow = await paused(t, (phase, context) => ready ? respond(phase, context) : { ...wait, candidates: [] });
  const batch = await run(flow, [branch("B", "A"), branch("A")]);
  const first = batch.branches[0];
  const child = async () => (await flow.api("tasks/" + first.childTaskId)).task;
  await until(async () => (await child()).autonomy.phase === "WAITING");
  assert.equal((await call(flow, "inspect")).branches[1].childTaskId, undefined);
  const { cwd } = await child();
  await flow.restart(() => {
    writeFileSync(join(cwd, "ready.txt"), "样本准备完成");
    ready = true;
  });
  const inspect = () => call(flow, "inspect");
  await until(async () => (await inspect()).merged.length >= 1);
  await until(async () => (await inspect()).status === "completed");
  const result = await inspect();
  assert.equal(result.branches[0].childTaskId, first.childTaskId);
  assert.equal(result.merged[1].key, "B");
  assert.equal((await flow.api("tasks")).tasks.length, 3);
  assert.equal(flow.calls.filter(phase => phase === "plan").length, 2);
  assert.equal((await flow.read()).autonomy.decision.budget.spent, 0.8);
});

test("有限计数按父任务可用余额分配，共享范围只记子任务实际用量", async t => {
  const budget = { requests: 11, experiments: 5, retries: 1, concurrency: 2, writeBytes: 1024 };
  const flow = await paused(t, undefined, { budget });
  await flow.api("runtime/budget", { action: "limit", expectedVersion: 0, scope: "global", limits: { requests: 20 } });
  const batch = await run(flow, [branch("A"), branch("B")]);
  for (const row of batch.branches) {
    const child = async () => (await flow.api("tasks/" + row.childTaskId)).task;
    await until(async () => (await child()).autonomy.phase === "WAITING");
    const limits = (await child()).autonomy.budget;
    assert.deepEqual(row.budget, limits);
    assert.equal(limits.requests, 5);
    assert.equal(limits.experiments, 2);
    assert.equal(limits.retries, 0);
    assert.equal(limits.concurrency, 1);
    assert.equal(limits.writeBytes, 512);
  }
  const summary = await flow.api("runtime/" + flow.path + "/budget");
  assert.equal(summary.requests.limit, 1);
  assert.equal(summary.requests.remaining, 0);
  assert.equal(summary.experiments.limit, 1);
  assert.equal(summary.retries.limit, 1);
  assert.equal(summary.writeBytes.limit, 0);
  const total = summary.shared[0].requests;
  assert.equal(total.unknown + total.used, 3);
  assert.equal(total.remaining, 17);
});

test("子任务暂停与父任务冻结期间均不可单独追加额度绕过分配", async t => {
  const flow = await paused(t);
  const batch = await run(flow, [branch("A"), branch("B", "A")]);
  const first = "tasks/" + batch.branches[0].childTaskId;
  await until(async () => (await flow.api(first)).task.autonomy.phase === "WAITING");
  await flow.api(first + "/commands", { type: "abort" });
  for (const path of [first, flow.path]) {
    const { version } = (await flow.api(path)).task.runtime;
    const adjustment = { action: "requestIncrease", field: "decisionBudget", limit: 20, expectedVersion: version };
    await assert.rejects(flow.api("runtime/" + path + "/budget", adjustment), /409 .*branch_conflict/);
    assert.equal((await flow.api(path + "/interventions")).interventions.length, 0);
    assert.equal((await flow.api(path)).task.runtime.version, version);
  }
});

test("取消批次只终止未完成分支，保留已核验记录并禁止重新动用原分支", async t => {
  const flow = await paused(t, (phase, context) => {
    if (phase === "decide" && JSON.stringify(context).includes("验证 B")) return { ...wait, candidates: [] };
    return respond(phase, context);
  });
  const batch = await run(flow, [branch("A"), branch("B"), branch("C", "B")]);
  const second = "tasks/" + batch.branches[1].childTaskId;
  const inspect = () => call(flow, "inspect");
  await until(async () => (await inspect()).merged.length === 1 && (await flow.api(second)).task.autonomy.phase === "WAITING");
  const before = await inspect();
  await assert.rejects(call(flow, "cancel", { expectedVersion: batch.version }), /409 .*branch_conflict/);
  const reply = await call(flow, "cancel", { expectedVersion: before.version });
  assert.equal(reply.status, "cancelled");
  assert.deepEqual(reply.merged, before.merged);
  assert.equal(readFileSync(join(flow.cwd, reply.merged[0].path), "utf8"), "样本 A");
  assert.equal((await flow.api(second)).task.status, "archived");
  assert.equal(reply.branches[2].childTaskId, undefined);
  await assert.rejects(flow.api(second + "/commands", { type: "retry" }), /409 .*branch_conflict/);
  await flow.restart();
  assert.equal((await inspect()).status, "cancelled");
  assert.equal((await flow.api("tasks")).tasks.length, 3);
  assert.equal((await flow.read()).autonomy.decision.budget.spent, 1.2);
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
});

test("合并前被改写的报告不能冒充原件，人工恢复原件后重新核对不重跑实验", async t => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const flow = await paused(t, async (phase, context) => {
    if (phase === "plan" && JSON.stringify(context).includes("验证 A")) await pending;
    return respond(phase, context);
  });
  const batch = await run(flow, [branch("A"), branch("B")]);
  const b = batch.branches[1];
  await until(async () => (await flow.api("tasks/" + b.childTaskId)).task.status === "completed");
  const file = join(flow.cwd, b.directory, artifact);
  const original = readFileSync(file);
  writeFileSync(file, "已由外部改写");
  release();
  const inspect = () => call(flow, "inspect");
  await until(async () => !!(await inspect()).branches[1].blocked);
  const before = await inspect();
  const calls = flow.calls.length;
  assert.equal(before.merged.length, 1);
  assert.equal(before.status, "active");
  writeFileSync(file, original);
  assert.equal((await inspect()).merged.length, 1);
  const result = await call(flow, "reconcile", { expectedVersion: before.version });
  assert.equal(result.status, "completed");
  assert.equal(result.merged.length, 2);
  assert.equal(result.branches[1].blocked, undefined);
  assert.equal(flow.calls.length, calls);
  await assert.rejects(call(flow, "reconcile", { expectedVersion: before.version }), /409 .*branch_conflict/);
});

test("危险路径与设备名称在创建批次前整单拒绝，不能挪用已有原件", async t => {
  const flow = await paused(t);
  const before = await flow.read();
  for (const path of ["../result.md", ".lin/experiments/../result.txt", ".lin/experiments/CON.txt", ".lin/experiments/credentials.json"]) {
    await assert.rejects(run(flow, [branch("A"), { ...branch("B"), artifact: path }]), /400 .*invalid_branch/);
  }
  assert.equal((await flow.read()).runtime.version, before.runtime.version);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  assert.equal(existsSync(join(flow.cwd, ".lin/experiments/branches")), false);
});

test("超过总额或小于决策成本精度的分配均不能登记子任务", async t => {
  const flow = await paused(t);
  const { version } = (await flow.read()).runtime;
  await assert.rejects(run(flow, [branch("A"), { ...branch("B"), decisionBudget: 1.7 }]), /409 .*branch_conflict/);
  await assert.rejects(run(flow, [branch("A"), { ...branch("B"), decisionBudget: 0.0000001 }]), /400 .*invalid_branch/);
  assert.equal((await flow.read()).runtime.version, version);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  assert.equal(existsSync(join(flow.cwd, ".lin/experiments/branches")), false);
});

test("剩余令牌不足以覆盖每支已知的推理上界时，发起前拒绝且不扣额度", async t => {
  const flow = await paused(t, undefined, { budget: { tokens: 36002 } });
  const summary = () => flow.api("runtime/" + flow.path + "/budget");
  const before = await summary();
  assert.equal(before.tokens.remaining, 2);
  await assert.rejects(run(flow, [branch("A"), branch("B")]), /409 .*branch_conflict/);
  assert.deepEqual((await summary()).decision, before.decision);
  assert.equal((await summary()).tokens.remaining, 2);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  assert.equal(existsSync(join(flow.cwd, ".lin/experiments/branches")), false);
});

test("等待期间混入外部资料的目录不得启动后继任务或发送模型请求", async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const flow = await paused(t, async (phase, context) => {
    if (phase === "plan" && JSON.stringify(context).includes("验证 A")) await gate;
    return respond(phase, context);
  });
  const batch = await run(flow, [branch("A"), branch("B", "A")]);
  const file = join(flow.cwd, batch.branches[1].directory, "README.md");
  writeFileSync(file, "属于其他工作，不允许外发");
  release();
  const inspect = () => call(flow, "inspect");
  await until(async () => (await inspect()).merged.length === 1);
  const after = (await inspect()).branches[1];
  assert.equal(after.childTaskId, undefined);
  assert.match(after.blocked, /目录/);
  assert.equal(readFileSync(file, "utf8"), "属于其他工作，不允许外发");
  assert.equal(flow.calls.filter(p => p === "decide").length, 2);
});
