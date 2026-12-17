// 通过隔离服务与可控模型核对真实科研请求的预留、结算和预算约束。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const usage = { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 };

function budget(flow: Flow, body?: unknown) {
  return flow.api("runtime/" + flow.path + "/budget", body);
}

test("推理预留和已回报的实际用量分开，重读同一检查点不重复结算", async t => {
  const flow = await lab(t, phase => phase === "decide" ? selection : undefined,
    { decisionBudget: 1, budget: { requests: 3, tokens: 100000 } }, undefined, usage);
  await until(() => flow.calls.includes("plan"));
  const task = await flow.read();
  const summary = await budget(flow);
  assert.equal(summary.taskId, task.id);
  assert.equal(summary.version, task.runtime.version);
  assert.equal(summary.decision.limit, 1);
  assert.equal(summary.decision.spent, 0);
  assert.equal(summary.requests.limit, 3);
  assert.equal(summary.requests.used, 1);
  assert.equal(summary.requests.reserved, 1);
  assert.equal(summary.requests.remaining, 1);
  assert.equal(summary.tokens.used, 17);
  assert.equal(summary.tokens.reserved, 36000);
  assert.equal(summary.tokens.remaining, 63983);
  assert.equal(summary.entries.length, 2);
  const [decision, plan] = summary.entries;
  assert.equal(decision.attemptId, task.autonomy.modelActivities[0].attemptId);
  assert.equal(decision.status, "settled");
  assert.equal(decision.basis, "reported");
  assert.equal(plan.attemptId, task.autonomy.modelActivities[1].attemptId);
  assert.equal(plan.status, "reserved");
  assert.equal(plan.basis, "ceiling");
  assert.deepEqual(await budget(flow), summary);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

async function stopped(flow: Flow) {
  await until(async () => ["PAUSED", "WAITING", "FAILED"].includes((await flow.read()).autonomy.phase));
  return flow.read();
}

test("越额请求在模型调用前被阻断，活动、用量和检查点原子回滚", async t => {
  const flow = await lab(t, phase => phase === "decide" ? selection : wait,
    { budget: { requests: 1, tokens: 100000 } }, undefined, usage);
  const task = await stopped(flow);
  assert.deepEqual(flow.calls, ["decide"]);
  assert.equal(task.autonomy.phase, "PAUSED");
  assert.match(task.autonomy.reason, /请求.*预算/);
  assert.equal(task.autonomy.modelActivities.length, 1);
  const summary = await budget(flow);
  assert.equal(summary.entries.length, 1);
  assert.equal(summary.version, task.runtime.version);
  assert.equal(summary.requests.remaining, 0);
  assert.equal(summary.tokens.used, 17);
  assert.equal(summary.tokens.reserved, 0);
  assert.equal(summary.tokens.remaining, 99983);
  await flow.command("retry");
  assert.equal((await stopped(flow)).autonomy.phase, "PAUSED");
  assert.deepEqual(flow.calls, ["decide"]);
  assert.deepEqual((await budget(flow)).entries, summary.entries);
});

test("硬中断保留未知用量，重启后的手动重试不得挤占已预留的令牌", async t => {
  let released = false;
  const flow = await lab(t, phase => phase === "decide" ? selection : released ? wait : undefined,
    { budget: { requests: 4, tokens: 72000 } }, undefined, usage);
  await until(() => flow.calls.includes("plan"));
  const before = await budget(flow);
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const after = await budget(flow);
  assert.equal(after.tokens.used, 17);
  assert.equal(after.tokens.unknown, 36000);
  assert.equal(after.tokens.reserved, 0);
  assert.equal(after.tokens.remaining, before.tokens.remaining);
  assert.equal(after.entries[1].attemptId, before.entries[1].attemptId);
  assert.equal(after.entries[1].status, "unknown");
  released = true;
  await flow.command("retry");
  const saved = await stopped(flow);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /令牌.*预算/);
  assert.deepEqual((await budget(flow)).entries, after.entries);
});

const evidence = ".lin/experiments/result.txt";
const experiment = {
  decision: "act", reason: "保存基线", steps: [{ action: "write_file", path: evidence, content: "42" }],
  success_condition: { kind: "file_exists", path: evidence },
};
const completed = { summary: "基线已验证", knowledge_update: [], next_question: "" };

test("科研预算减半后保留成本和证据，原执行计划失效且后续候选按新余额裁定", async t => {
  let round = 0;
  const flow = await lab(t, phase => {
    if (phase === "plan") return experiment;
    if (phase === "reflect") return completed;
    if (++round === 1) return selection;
    return { ...selection, candidates: [{ ...selection.candidates[0], key: "other", objective: "新候选" }] };
  }, { decisionBudget: 1, budget: { requests: 10 } }, undefined, usage);
  await until(async () => Boolean((await flow.read()).autonomy.lastResult));
  await flow.command("abort");
  const before = await flow.read();
  assert.equal(before.autonomy.decision.budget.spent, 0.3);
  const input = { action: "reduce", expectedVersion: before.runtime.version, decisionBudget: 0.5 };
  const reduced = await budget(flow, input);
  assert.equal(reduced.decision.limit, 0.5);
  assert.equal(reduced.decision.spent, 0.3);
  assert.equal(reduced.decision.remaining, 0.2);
  assert.equal(reduced.decision.basis, "estimate");
  assert.equal(reduced.changes.length, 1);
  assert.equal(reduced.experiments.used, 1);
  assert.equal(reduced.entries.filter(entry => entry.kind === "job").length, 1);
  assert.equal(reduced.tokens.used, 51);
  await assert.rejects(budget(flow, input), /409.*budget_conflict/);
  const task = await flow.read();
  assert.equal(task.runtime.goalId, before.runtime.goalId);
  assert.equal(task.autonomy.planVersion, undefined);
  assert.deepEqual(task.autonomy.decision.nodes, before.autonomy.decision.nodes);
  assert.deepEqual(task.autonomy.lastResult, before.autonomy.lastResult);
  assert.equal(task.autonomy.maxCycles, 1);
  const { pending } = await flow.api("runtime/" + flow.path + "/budget", {
    action: "requestIncrease", expectedVersion: task.runtime.version, field: "maxCycles", limit: 2,
  });
  await flow.api(flow.path + "/interventions/" + pending.requestId, { decision: "approve" });
  assert.deepEqual((await budget(flow)).decision, reduced.decision);
  await flow.command("retry");
  await until(async () => flow.calls.filter(phase => phase === "decide").length === 2);
  const saved = await stopped(flow);
  assert.match(saved.autonomy.reason, /预算/);
  assert.equal((await budget(flow)).decision.spent, 0.3);
  assert.equal((await budget(flow)).experiments.used, 1);
  assert.equal(readFileSync(join(flow.cwd, evidence), "utf8"), "42");
  assert.deepEqual(flow.calls, ["decide", "plan", "reflect", "decide"]);
});

test("严格金额缺少可信价格上界时在首次请求前暂停，不能把调用方报价当成凭据", async t => {
  const money = { mode: "strict", currency: "USD", limit: 1 };
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { budget: { money } });
  const saved = await stopped(flow);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /金额.*上界/);
  assert.deepEqual(flow.calls, []);
  const summary = await budget(flow);
  assert.deepEqual(summary.money, { ...money, status: "no_verified_ceiling", unknownAttempts: 0 });
  assert.equal(summary.entries.length, 0);
  await assert.rejects(flow.api("tasks", {
    mode: "research", cwd: flow.cwd, message: "不得覆盖报价",
    budget: { money: { ...money, unitPrice: 0 } },
  }), /400.*bad_request/);
  await assert.rejects(budget(flow, { action: "settle", actual: 0 }), /400.*invalid_budget/);
  assert.deepEqual(flow.calls, []);
});

function research(flow: Flow, agentId?: string) {
  return flow.api("tasks", {
    cwd: flow.cwd, message: "独立复核", mode: "research", model: { provider: "local", modelId: "lab" },
    maxCycles: 1, agentId,
  });
}

test("全局共享上限覆盖旧活动和未单独设限的并发科研任务，回执未知也不得重置额度", async t => {
  let hold = false;
  const flow = await lab(t, () => hold ? undefined : { ...wait, candidates: [] }, {}, undefined, usage);
  await stopped(flow);
  const input = { action: "limit", scope: "global", expectedVersion: 0, limits: { requests: 2 } };
  const scope = await flow.api("runtime/budget", input);
  assert.equal(scope.version, 1);
  assert.equal(scope.requests.used, 1);
  assert.equal(scope.requests.remaining, 1);
  hold = true;
  const others = await Promise.all([research(flow), research(flow)]);
  async function read() {
    return Promise.all(others.map(async item => (await flow.api("tasks/" + item.task.id)).task));
  }
  await until(async () => (await read()).some(task => task.autonomy.phase === "PAUSED") && flow.calls.length >= 2);
  const tasks = await read();
  const active = tasks.find(task => task.autonomy.modelActivities?.length);
  const denied = tasks.find(task => task.autonomy.phase === "PAUSED");
  assert.ok(active && denied);
  assert.match(denied.autonomy.reason, /请求.*预算/);
  assert.equal(denied.autonomy.modelActivities, undefined);
  assert.deepEqual(flow.calls, ["decide", "decide"]);
  const query = async () => (await flow.api("runtime/budget")).scopes[0];
  assert.equal((await query()).requests.reserved, 1);
  await assert.rejects(flow.api("runtime/budget", { ...input, expectedVersion: 1, limits: { requests: 5 } }),
    /409.*budget_conflict/);
  await flow.api("tasks/" + active.id + "/commands", { type: "abort" });
  await until(async () => (await query()).requests.unknown === 1);
  assert.equal((await query()).requests.remaining, 0);
  await assert.rejects(flow.api("runtime/budget", input), /409.*budget_conflict/);
  assert.equal((await query()).requests.used, 1);
});

test("主体限额与全局限额一起检查，拒绝一名主体后不抢占其他主体的剩余额度", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), {}, undefined, usage);
  await stopped(flow);
  const register = async (name: string) => (await flow.api("runtime/agents", { name, cwd: flow.cwd })).agent.id;
  const a = await register("实验主体 A");
  const b = await register("实验主体 B");
  const body = { action: "limit", scope: "agent", agentId: a, expectedVersion: 0, limits: { requests: 1 } };
  await flow.api("runtime/budget", { action: "limit", scope: "global", expectedVersion: 0, limits: { requests: 3 } });
  const owner = await flow.api("runtime/budget", body);
  assert.equal(owner.agentId, a);
  assert.equal(owner.requests.remaining, 1);
  await assert.rejects(flow.api("runtime/budget", { ...body, agentId: "unknown" }), /400.*invalid_budget/);
  async function run(id: string, phase: string) {
    const { task } = await research(flow, id);
    await until(async () => (await flow.api("tasks/" + task.id)).task.autonomy.phase === phase);
  }
  await run(a, "WAITING");
  await run(a, "PAUSED");
  await run(b, "WAITING");
  const { scopes } = await flow.api("runtime/budget");
  assert.equal(scopes.find(row => row.scope === "global").requests.used, 3);
  assert.equal(scopes.find(row => row.agentId === a).requests.used, 1);
  assert.deepEqual(flow.calls, ["decide", "decide", "decide"]);
  assert.doesNotMatch(JSON.stringify(scopes), /attemptId|activityId|cwd|message|payload/);
});

test("实验预留失败时不创建作业、不写产物，本轮决策估值不扣减且模型用量留存", async t => {
  const flow = await lab(t, phase => phase === "decide" ? selection : experiment,
    { budget: { experiments: 0 } }, undefined, usage);
  const saved = await stopped(flow);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /实验.*预算/);
  assert.equal(saved.autonomy.jobId, undefined);
  assert.equal(saved.autonomy.jobActivities, undefined);
  assert.equal(existsSync(join(flow.cwd, evidence)), false);
  const summary = await budget(flow);
  assert.equal(summary.decision.spent, 0);
  assert.equal(summary.requests.used, 2);
  assert.equal(summary.experiments.used, 0);
  assert.equal(summary.experiments.reserved, 0);
  assert.equal(summary.experiments.remaining, 0);
});

test("结构修正也须预留重试预算，失败请求已报告的用量只结算一次", async t => {
  const flow = await lab(t, phase => phase === "decide" ? selection : { steps: [] },
    { budget: { retries: 0, requests: 5 } }, undefined, usage);
  const saved = await stopped(flow);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /重试.*预算/);
  assert.equal(saved.autonomy.modelActivities.at(-1).status, "failed");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  const summary = await budget(flow);
  assert.equal(summary.retries.remaining, 0);
  assert.equal(summary.tokens.used, 34);
  assert.equal(summary.requests.used, 2);
  assert.equal(summary.entries.length, 2);
  const input = { type: "abort", idempotencyKey: "budget-pause" };
  await flow.api(flow.path + "/commands", input);
  assert.equal((await flow.api(flow.path + "/commands", input)).duplicate, true);
  assert.deepEqual((await budget(flow)).entries, summary.entries);
});

test("共享预算按明确周期和时区核算，不能通过改时区、扩额或换进程刷新额度", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), {}, undefined, usage);
  await stopped(flow);
  const period = { unit: "day", timeZone: "Asia/Shanghai" };
  const limits = { requests: 2, period };
  const body = { action: "limit", scope: "global", expectedVersion: 0, limits };
  const first = await flow.api("runtime/budget", body);
  const shanghai = new Intl.DateTimeFormat("sv-SE", { timeZone: period.timeZone }).format(new Date());
  assert.deepEqual(first.window, { ...period, key: shanghai });
  assert.equal(first.requests.used, 1);
  const revise = (fields: object) => flow.api("runtime/budget", { ...body, expectedVersion: 1, limits: fields });
  await assert.rejects(revise({ requests: 3 }), /409.*budget_conflict/);
  await assert.rejects(revise({ requests: 2, period: { ...period, timeZone: "UTC" } }), /409.*budget_conflict/);
  await assert.rejects(revise({ requests: 2, period: { ...period, timeZone: "No/Zone" } }), /400.*invalid_budget/);
  const reduced = await revise({ requests: 1 });
  assert.equal(reduced.requests.remaining, 0);
  assert.deepEqual(reduced.window, first.window);
  await flow.restart();
  const { scopes } = await flow.api("runtime/budget");
  assert.deepEqual(scopes, [reduced]);
  const { task } = await research(flow);
  await until(async () => (await flow.api("tasks/" + task.id)).task.autonomy.phase === "PAUSED");
  assert.deepEqual(flow.calls, ["decide"]);
});

test("截止时间到达后不发起新推理，不能伪造算力、硬件或令牌用量绕过检查", async t => {
  const deadline = "2020-01-01T00:00:00.000Z";
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { budget: { deadline } });
  const saved = await stopped(flow);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /截止/);
  assert.deepEqual(flow.calls, []);
  assert.equal((await budget(flow)).deadline, deadline);
  const base = { mode: "research", cwd: flow.cwd, message: "无计量来源不得放行" };
  for (const invalid of [
    { deadline: "2026-12-17T12:00:00" }, { compute: 1 }, { hardware: 2 }, { actualTokens: 0 },
    { storageBytes: 4 }, { requests: -1 }, { changes: [] },
  ]) {
    await assert.rejects(flow.api("tasks", { ...base, budget: invalid }), /400.*bad_request/);
  }
  assert.equal((await flow.api("tasks")).total, 1);
  assert.deepEqual(flow.calls, []);
});

test("等待不消耗并发槽位，在途请求相互排斥，终止后迟到响应不能推动任务", async t => {
  let pending = false;
  let release = () => {};
  const delayed = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      release = () => {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: { message: "late" } })));
        controller.close();
      };
    },
  }), { status: 503 });
  const flow = await lab(t, () => pending ? delayed : { ...wait, candidates: [] }, {},
    async (_, api) => {
      await api("runtime/budget", { action: "limit", scope: "global", expectedVersion: 0, limits: { concurrency: 1 } });
    }, usage);
  const query = async () => (await flow.api("runtime/budget")).scopes[0];
  assert.equal((await stopped(flow)).autonomy.phase, "WAITING");
  assert.equal((await query()).concurrency.remaining, 1);
  pending = true;
  const { task: active } = await research(flow);
  await until(() => flow.calls.length === 2);
  assert.equal((await query()).concurrency.remaining, 0);
  const { task: other } = await research(flow);
  const read = async (id: string) => (await flow.api("tasks/" + id)).task;
  await until(async () => (await read(other.id)).autonomy.phase === "PAUSED");
  assert.match((await read(other.id)).autonomy.reason, /并发.*预算/);
  await flow.api("tasks/" + active.id + "/commands", { type: "abort" });
  const before = await read(active.id);
  release();
  await new Promise(resolve => setTimeout(resolve, 100));
  const saved = await read(active.id);
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.equal(saved.runtime.version, before.runtime.version);
  assert.equal((await query()).requests.unknown, 1);
  assert.equal((await query()).concurrency.remaining, 1);
  assert.deepEqual(flow.calls, ["decide", "decide"]);
});
