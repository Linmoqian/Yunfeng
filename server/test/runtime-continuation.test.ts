// 由真实科研任务入口核验独立的建议、探索、授权边界和跨进程交付。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const authority = { level: "L4", uses: ["read", "process", "model", "persist"] };
const initial = ".lin/experiments/baseline.json";
const root = ".lin/experiments/next";
const follow = root + "/1/comparison.json";
const rule = (path: string) => ({ kind: "metric", path, key: "score", operator: ">=", value: 10 });
const proposal = { objective: "独立比较第二组", condition: rule(follow), cost: 0.6, value: "量化第二组与基线之差" };
const result = { summary: "已核实结果", knowledge_update: [], next_question: "" };
function continuation(mode = "suggest") {
  return {
    mode, directory: root, maxRuns: 1, expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    perRun: { maxCycles: 4, decisionBudget: 1, requests: 6, experiments: 2 },
  };
}

function write(path: string, score: number) {
  return {
    decision: "act", reason: "保留本轮测量",
    steps: [{ action: "write_file", path, content: JSON.stringify({ score }) }],
    success_condition: rule(path),
  };
}

async function completeFirst(t: TestContext, mode: string, next = proposal, config = {}) {
  const discovery: object[] = [];
  const flow = await lab(t, (phase, context) => {
    const data = JSON.parse(JSON.stringify(context));
    if (phase === "reflect") {
      if (data.discovery) discovery.push(data.discovery);
      return { ...result, next_goal: next };
    }
    const child = data.goal === proposal.objective || data.mission?.objective === proposal.objective;
    if (phase === "plan") return write(child ? follow : initial, child ? 13 : 10);
    return { ...selection, mission_condition: rule(child ? follow : initial) };
  }, { maxCycles: 5, authority, continuation: continuation(mode), ...config });
  await until(async () => ["COMPLETED", "FAILED", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const current = await flow.read();
  assert.equal(current.autonomy.phase, "COMPLETED", current.autonomy.reason);
  return { ...flow, discovery, current };
}

test("仅有建议权时，只在最终复核发现后续目标，保存来源且不自动发起", async t => {
  const flow = await completeFirst(t, "suggest");
  const { suggestion, lastResult } = flow.current.autonomy;
  assert.equal(suggestion?.objective, proposal.objective);
  assert.equal(suggestion.source, initial);
  assert.equal(suggestion.evidenceJobId, lastResult.job_id);
  assert.deepEqual(suggestion.condition, proposal.condition);
  assert.equal(suggestion.activatedTaskId, undefined);
  assert.equal(flow.discovery.length, 1);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  await assert.rejects(readFile(join(flow.cwd, follow)), /ENOENT/);
  await flow.restart();
  assert.deepEqual((await flow.read()).autonomy.suggestion, suggestion);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
});

test("持续授权在达标后独立执行新任务，恢复时不得再花一次钱或重放原目标", async t => {
  const flow = await completeFirst(t, "explore");
  await until(async () => (await flow.api("tasks")).tasks.length === 2);
  const current = await flow.read();
  const childId = current.autonomy.suggestion.activatedTaskId;
  const read = async () => (await flow.api("tasks/" + childId)).task;
  await until(async () => ["completed", "failed", "waiting_approval"].includes((await read()).status));
  const child = await read();
  assert.equal(child.status, "completed", child.autonomy.reason);
  assert.equal(child.autonomy.termination.kind, "verified");
  assert.equal(child.autonomy.origin.parentTaskId, current.id);
  assert.equal(child.autonomy.origin.kind, "explore");
  assert.notEqual(child.runtime.goalId, current.runtime.goalId);
  assert.notEqual(child.runtime.runId, current.runtime.runId);
  assert.equal(child.runtime.agentId, current.runtime.agentId);
  assert.equal(child.autonomy.decision.budget.limit, 1);
  assert.equal(child.autonomy.suggestion, undefined);
  assert.equal(flow.discovery.length, 1);
  assert.deepEqual(child.autonomy.permissions, { commands: [], writeRoots: [root + "/1"] });
  assert.equal(JSON.parse(await readFile(join(flow.cwd, follow), "utf8")).score, 13);
  const spent = flow.calls.length;
  await flow.restart();
  assert.equal((await flow.api("tasks")).tasks.length, 2);
  assert.deepEqual((await flow.read()).autonomy.decision, flow.current.autonomy.decision);
  assert.equal((await read()).runtime.runId, child.runtime.runId);
  assert.equal(flow.calls.length, spent);
});

test("工程师显式激活待办只能一次，两个并发按钮不能创建两份执行", async t => {
  const flow = await completeFirst(t, "suggest");
  const request = {
    action: "activate", taskId: flow.task.id, expectedVersion: flow.current.runtime.version,
  };
  const send = () => flow.api("runtime/goals", request);
  const attempts = await Promise.allSettled([send(), send()]);
  assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
  const next = (await flow.read()).autonomy.suggestion.activatedTaskId;
  assert.ok(next);
  await until(async () => (await flow.api("tasks/" + next)).task.status === "completed");
  assert.equal((await flow.api("tasks")).tasks.length, 2);
  await assert.rejects(send(), /409 .*goal_changed/);
});

test("连续探索需要单独的级别、有效期和受限目录，候选不能改写原始报告", async t => {
  const flow = await completeFirst(t, "explore", { ...proposal, condition: rule(initial) });
  assert.match(flow.current.autonomy.suggestion.reason, /授权目录/);
  const create = (changes: object = {}, level = "L4") => flow.api("tasks", {
    cwd: flow.cwd, mode: "research", message: "检查授权",
    continuation: { ...continuation("explore"), ...changes }, authority: { ...authority, level },
  });
  await assert.rejects(create({}, "L3"), /400 .*L4/);
  await assert.rejects(create({ expiresAt: new Date(0).toISOString() }), /400 .*到期/);
  await assert.rejects(create({ directory: "private" }), /400 .*目录/);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  assert.equal(JSON.parse(await readFile(join(flow.cwd, initial), "utf8")).score, 10);
});


const spec = { input: "sample.dat", report: initial, metrics: [{ key: "score", operator: ">=", value: 10 }] };
const source = createHash("sha256").update("V1").digest("hex");
function artifact(score: number, inputSha256 = source) {
  return JSON.stringify({ score, inputSha256, candidateId: "trial-" + score });
}

async function maintain(t: TestContext, beforePlan?: () => Promise<void>) {
  const { directory, ...config } = continuation("maintain");
  const flow = await lab(t, async phase => {
    if (phase === "reflect") return result;
    if (phase === "plan") {
      await beforePlan?.();
      const action = write(initial, 11);
      action.steps[0].content = artifact(11);
      return action;
    }
    return { ...selection, mission_condition: rule(initial) };
  }, { authority, continuation: { ...config, maxRuns: 2 }, maxCycles: 4, brief: {}, acceptance: spec }, async cwd => {
    await mkdir(join(cwd, ".lin/experiments"), { recursive: true });
    await writeFile(join(cwd, spec.input), "V1");
    await writeFile(join(cwd, initial), artifact(10));
  });
  const change = (score: number, hash?: string) => writeFile(join(flow.cwd, initial), artifact(score, hash));
  await until(async () => ["COMPLETED", "FAILED", "PAUSED"].includes((await flow.read()).autonomy.phase));
  const current = await flow.read();
  assert.equal(current.autonomy.termination?.kind, "verified", current.autonomy.reason);
  const runs = async () => (await flow.read()).autonomy.continuation.runs;
  return { ...flow, current, change, runs };
}

test("维护职责在重启后只为有证据的偏差启动一次新运行，修复后继续监测", async t => {
  const flow = await maintain(t);
  assert.equal(flow.current.autonomy.continuation.status, "active");
  const spending = flow.calls.length;
  await flow.restart();
  await flow.change(8, "mismatched");
  await new Promise(resolve => setTimeout(resolve, 480));
  assert.equal(flow.calls.length, spending);
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  await flow.change(8);
  await flow.change(8);
  await until(async () => (await flow.runs())?.[0]?.status === "verified");
  const [first] = await flow.runs();
  const repaired = (await flow.api("tasks/" + first.taskId)).task;
  assert.equal(repaired.autonomy.origin.kind, "maintenance");
  assert.notEqual(repaired.runtime.runId, flow.current.runtime.runId);
  assert.equal(repaired.autonomy.decision.assessment.status, "met");
  assert.equal(await readFile(join(flow.cwd, initial), "utf8"), artifact(11));
  await flow.restart();
  assert.equal((await flow.runs()).length, 1);
  await flow.change(7);
  await until(async () => (await flow.runs())?.[1]?.status === "verified");
  assert.notEqual((await flow.runs())[1].taskId, first.taskId);
  assert.deepEqual((await flow.read()).autonomy.decision, flow.current.autonomy.decision);
  await flow.change(6);
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal((await flow.api("tasks")).tasks.length, 3);
});


async function changePolicy(flow: Awaited<ReturnType<typeof maintain>>, action: string) {
  const expectedVersion = (await flow.read()).runtime.version;
  return flow.api("runtime/goals", { action, expectedVersion, taskId: flow.task.id });
}

test("维护暂停跨重启保留，恢复复核缺口，停止后不再接受唤醒", async t => {
  const flow = await maintain(t);
  await changePolicy(flow, "pause");
  await flow.change(5);
  await flow.restart();
  assert.equal((await flow.read()).autonomy.continuation.status, "paused");
  await new Promise(resolve => setTimeout(resolve, 420));
  assert.equal((await flow.api("tasks")).tasks.length, 1);
  await changePolicy(flow, "resume");
  await until(async () => (await flow.runs())?.[0]?.status === "verified");
  await changePolicy(flow, "stop");
  await flow.change(6);
  await flow.restart();
  await assert.rejects(changePolicy(flow, "resume"), /409 .*goal_changed/);
  await new Promise(resolve => setTimeout(resolve, 420));
  assert.equal((await flow.read()).autonomy.continuation.status, "stopped");
  assert.equal((await flow.api("tasks")).tasks.length, 2);
  assert.equal(await readFile(join(flow.cwd, initial), "utf8"), artifact(6));
});


test("已登记的项目主体可带验收和持续授权，子任务不能切回默认主体", async t => {
  const options: Record<string, unknown> = {
    maxCycles: 5, authority, continuation: continuation("explore"), brief: {}, acceptance: spec, explorationBudget: 1,
  };
  const flow = await lab(t, phase => {
    if (phase === "reflect") return { ...result, next_goal: proposal };
    if (phase === "plan") return write(follow, 13);
    return selection;
  }, options, async (cwd, api) => {
    await mkdir(join(cwd, ".lin/experiments"), { recursive: true });
    await writeFile(join(cwd, spec.input), "V1");
    await writeFile(join(cwd, initial), artifact(10));
    options.agentId = (await api("runtime/agents", { name: "受限科研", cwd })).agent.id;
  });
  await until(async () => Boolean((await flow.read()).autonomy.suggestion?.activatedTaskId));
  const childId = (await flow.read()).autonomy.suggestion.activatedTaskId;
  await until(async () => (await flow.api("tasks/" + childId)).task.status === "completed");
  assert.equal((await flow.api("tasks/" + childId)).task.runtime.agentId, options.agentId);
  await assert.rejects(flow.api("tasks", {
    ...options, mode: "research", cwd: flow.cwd, message: "越权", origin: { parentTaskId: flow.task.id },
  }), /403 .*agent_scope_denied/);
});


test("探索子任务拒绝越过独立目录，不能申请临时放宽写权限", async t => {
  const flow = await lab(t, (phase, context) => {
    if (phase === "reflect") return { ...result, next_goal: proposal };
    const data = JSON.parse(JSON.stringify(context));
    const child = data.goal === proposal.objective || data.mission?.objective === proposal.objective;
    if (phase === "plan") return write(initial, child ? 0 : 10);
    return { ...selection, mission_condition: rule(child ? follow : initial) };
  }, { maxCycles: 5, authority, continuation: continuation("explore") });
  await until(async () => Boolean((await flow.read()).autonomy.suggestion?.activatedTaskId));
  const childId = (await flow.read()).autonomy.suggestion.activatedTaskId;
  const child = async () => (await flow.api("tasks/" + childId)).task;
  await until(async () => ["waiting_approval", "waiting_input", "failed", "completed"].includes((await child()).status));
  const state = await child();
  assert.equal(state.autonomy.approvalId, undefined);
  assert.match(state.autonomy.reason, /授权目录|后续任务/);
  const increase = { action: "requestIncrease", field: "decisionBudget", limit: 20, expectedVersion: state.runtime.version };
  await assert.rejects(flow.api("runtime/tasks/" + childId + "/budget", increase), /409 .*budget_conflict.*后续任务/);
  assert.equal((await flow.api("tasks/" + childId + "/interventions")).interventions.length, 0);
  assert.equal(JSON.parse(await readFile(join(flow.cwd, initial), "utf8")).score, 10);
  await assert.rejects(flow.api("tasks/" + childId + "/commands", { type: "steer", message: "把目标换成别的" }), /409 .*goal_bound/);
});


test("维护方案生成期间工程师改过的报告不被过期实验覆盖", async t => {
  let report = "";
  const flow = await maintain(t, () => writeFile(report, artifact(42)));
  report = join(flow.cwd, initial);
  await flow.change(5);
  const current = async () => {
    const child = (await flow.runs())?.[0]?.taskId;
    if (child) return (await flow.api("tasks/" + child)).task;
  };
  await until(async () => ["waiting_approval", "waiting_input", "failed", "completed"].includes((await current())?.status));
  assert.equal(await readFile(report, "utf8"), artifact(42));
  assert.match((await current()).autonomy.reason, /报告|偏差|证据/);
  assert.equal((await current()).autonomy.approvalId, undefined);
});
