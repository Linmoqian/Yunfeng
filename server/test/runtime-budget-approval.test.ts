// 经真实任务、人工审批和换进程查询核验预算调整与回执。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { lab, replay, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const usage = { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 };
const budget = (flow: Flow, body?: object) => flow.api("runtime/" + flow.path + "/budget", body);
const approve = (flow: Flow, id: string, extra?: object) =>
  flow.api(flow.path + "/interventions/" + id, { decision: "approve", ...extra });

async function paused(t: TestContext) {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }),
    { maxCycles: 4, decisionBudget: 1, budget: { requests: 1 } }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  return flow;
}

async function request(flow: Flow, extra: object = {}) {
  const { version } = await budget(flow);
  return budget(flow, { action: "requestIncrease", field: "requests", limit: 2, expectedVersion: version, ...extra });
}

test("任务额度追加先核准原上限，批准只生效一次且保留已用请求与审批事件", async t => {
  const flow = await paused(t);
  const before = await budget(flow);
  const proposed = await request(flow);
  assert.equal(proposed.requests.limit, 1);
  assert.equal(proposed.requests.used, 1);
  assert.equal(proposed.changes.length, 0);
  const { interventions } = await flow.api(flow.path + "/interventions");
  assert.equal(interventions.length, 1);
  assert.match(interventions[0].message, /请求.*1.*2/);
  const requestId = interventions[0].id;
  assert.equal(proposed.pending.requestId, requestId);
  const key = { expectedGeneration: (await flow.read()).runtime.generation, idempotencyKey: "operator-increase-1" };
  const granted = await approve(flow, requestId, key);
  const duplicate = await approve(flow, requestId, key);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.activityId, granted.activityId);
  const result = await budget(flow);
  assert.equal(result.requests.limit, 2);
  assert.equal(result.requests.remaining, 1);
  assert.equal(result.tokens.used, before.tokens.used);
  assert.equal(result.pending, undefined);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].requestId, requestId);
  assert.equal(result.changes[0].previousVersion, before.version);
  assert.equal((await flow.read()).status, "waiting_input");
  await assert.rejects(approve(flow, requestId), /404|409/);
  await flow.restart();
  assert.deepEqual((await budget(flow)).changes, result.changes);
  const events = await replay(flow, (await flow.read()).lastEventSeq);
  assert.equal(events.filter(row => row.type === "approval_requested" && row.data.requestId === requestId).length, 1);
  assert.equal(events.filter(row => row.type === "approval_resolved" && row.data.requestId === requestId).length, 1);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("版本变更后追加作废，不允许夹带信任，人工拒绝后可重新申请", async t => {
  const flow = await paused(t);
  const { pending } = await request(flow);
  const id = pending.requestId;
  await assert.rejects(approve(flow, id, { trust: { maxUses: 50 } }), /409 .*budget_conflict/);
  const { task } = await flow.api(flow.path, { name: "另核实验额度" }, "PATCH");
  assert.equal(task.title, "另核实验额度");
  await assert.rejects(approve(flow, id), /409 .*budget_conflict/);
  await flow.api(flow.path + "/interventions/" + id, { decision: "reject" });
  assert.equal((await flow.read()).status, "waiting_input");
  assert.equal((await budget(flow)).requests.limit, 1);
  const another = await request(flow);
  assert.notEqual(another.pending.requestId, id);
  await flow.restart();
  await assert.rejects(approve(flow, another.pending.requestId), /404|409/);
  assert.equal((await budget(flow)).pending, undefined);
  assert.equal((await budget(flow)).changes.length, 0);
  assert.equal((await flow.read()).status, "waiting_input");
  assert.deepEqual(flow.calls, ["decide"]);
});

test("收紧当前任务请求限额时保留未知用量，追加后也只使用剩余次数", async t => {
  const flow = await lab(t, () => undefined, { maxCycles: 4, budget: { requests: 3 } });
  await until(() => flow.calls.length === 1);
  const initial = await budget(flow);
  const reduce = (expectedVersion: number, limit: number) =>
    budget(flow, { action: "reduce", field: "requests", limit, expectedVersion });
  await assert.rejects(reduce(initial.version, 1), /409 .*budget_conflict/);
  await flow.command("abort");
  const held = await budget(flow);
  assert.equal(held.requests.unknown, 1);
  const smaller = await reduce(held.version, 0);
  assert.equal(smaller.requests.unknown, 1);
  assert.equal(smaller.requests.remaining, 0);
  assert.equal(smaller.changes[0].from, 3);
  assert.equal(smaller.changes[0].to, 0);
  await assert.rejects(reduce(smaller.version, 2), /409 .*budget_conflict/);
  const { pending } = await request(flow);
  await approve(flow, pending.requestId);
  const current = await budget(flow);
  assert.equal(current.requests.unknown, 1);
  assert.equal(current.requests.remaining, 1);
  assert.equal(current.changes.length, 2);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("决策成本追加须单独批准，兼容旧减额请求，不改变旧节点与既有消耗", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { decisionBudget: 0.5 }, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  const before = await flow.read();
  const { pending, decision } = await request(flow, { field: "decisionBudget", limit: 1.25 });
  assert.equal(decision.limit, 0.5);
  assert.equal(pending.from, 0.5);
  assert.equal(pending.to, 1.25);
  await approve(flow, pending.requestId);
  const granted = await budget(flow);
  assert.equal(granted.decision.limit, 1.25);
  assert.equal(granted.decision.spent, decision.spent);
  assert.equal(granted.requests.used, 1);
  assert.equal(granted.tokens.used, 17);
  assert.deepEqual((await flow.read()).autonomy.decision.nodes, before.autonomy.decision.nodes);
  const reduced = await budget(flow, { action: "reduce", decisionBudget: 1, expectedVersion: granted.version });
  assert.equal(reduced.decision.limit, 1);
  assert.equal(reduced.changes.length, 2);
  assert.equal(reduced.changes[1].from, 1.25);
  assert.equal(reduced.tokens.used, 17);
  await assert.rejects(request(flow, { field: "decisionBudget", limit: 1000.1 }), /400 .*invalid_budget/);
});

test("共享额度在途追加和后续下调都保留原消耗，授权记录与共享版本一起持久化", async t => {
  let hold = false;
  const flow = await lab(t, () => hold ? undefined : { ...wait, candidates: [] }, {}, undefined, usage);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  const shared = (expectedVersion: number, requests: number) => flow.api("runtime/budget", {
    action: "limit", scope: "global", expectedVersion, limits: { requests },
  });
  await shared(0, 2);
  hold = true;
  const { task } = await flow.api("tasks", { mode: "research", cwd: flow.cwd, model: flow.task.model, message: "在途请求" });
  await until(() => flow.calls.length === 2);
  const query = async () => (await flow.api("runtime/budget")).scopes[0];
  const { pending } = await request(flow, { scope: "global", scopeVersion: 1, limit: 3 });
  assert.equal((await query()).requests.remaining, 0);
  await approve(flow, pending.requestId);
  const increased = await query();
  assert.equal(increased.version, 2);
  assert.equal(increased.requests.limit, 3);
  assert.equal(increased.requests.used, 1);
  assert.equal(increased.requests.reserved, 1);
  assert.equal(increased.requests.remaining, 1);
  assert.equal(increased.changes.at(-1).requestId, pending.requestId);
  assert.equal((await budget(flow)).requests.limit, undefined);
  await flow.api("tasks/" + task.id + "/commands", { type: "abort" });
  const smaller = await shared(2, 1);
  assert.equal(smaller.changes.at(-1).from, 3);
  assert.equal(smaller.changes.at(-1).to, 1);
  assert.equal(smaller.requests.remaining, 0);
  assert.equal(smaller.requests.unknown, 1);
  await flow.restart();
  assert.deepEqual(await query(), smaller);
  assert.deepEqual(flow.calls, ["decide", "decide"]);
});

test("主体追加只绑定原任务主体和共享版本，审批前其他人收紧即作废", async t => {
  const flow = await paused(t);
  const { agent } = await flow.api("runtime/agents", { name: "另一个主体", cwd: flow.cwd });
  const shared = (agentId: string, expectedVersion: number, requests: number) =>
    flow.api("runtime/budget", { action: "limit", scope: "agent", agentId, expectedVersion, limits: { requests } });
  await shared(agent.id, 0, 1);
  await shared("local", 0, 1);
  const proposal = { scope: "agent", scopeVersion: 1, limit: 3 };
  await assert.rejects(request(flow, { ...proposal, agentId: agent.id }), /400 .*invalid_budget/);
  const original = (await request(flow, proposal)).pending;
  assert.equal(original.agentId, "local");
  await shared("local", 1, 0);
  await assert.rejects(approve(flow, original.requestId), /409 .*budget_conflict/);
  await flow.api(flow.path + "/interventions/" + original.requestId, { decision: "reject" });
  const fresh = (await request(flow, { ...proposal, scopeVersion: 2 })).pending;
  await approve(flow, fresh.requestId);
  const { scopes } = await flow.api("runtime/budget");
  const local = scopes.find((row: { agentId: string }) => row.agentId === "local");
  assert.equal(local.requests.limit, 3);
  assert.equal(local.requests.used, 1);
  assert.equal(local.version, 3);
  assert.equal(scopes.find((row: { agentId: string }) => row.agentId === agent.id).requests.limit, 1);
  assert.equal((await budget(flow)).requests.limit, 1);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("单任务账目只汇总当前主体与全局限制，不显示无关主体、明细和审批历史", async t => {
  const flow = await paused(t);
  assert.deepEqual((await budget(flow)).shared, []);
  const { agent } = await flow.api("runtime/agents", { name: "隔离项目", cwd: flow.cwd });
  const cap = { action: "limit", expectedVersion: 0 };
  await flow.api("runtime/budget", { ...cap, scope: "global", limits: { requests: 8 } });
  await flow.api("runtime/budget", { ...cap, scope: "agent", agentId: agent.id, limits: { tokens: 40001 } });
  await flow.api("runtime/budget", { ...cap, scope: "agent", agentId: "local", limits: { tokens: 50000 } });
  const { shared } = await budget(flow);
  assert.equal(shared.length, 2);
  assert.equal(shared[0].scope, "global");
  assert.equal(shared[0].requests.remaining, 7);
  assert.equal(shared[1].scope, "agent");
  assert.equal(shared[1].agentId, "local");
  assert.equal(shared[1].tokens.remaining, 49983);
  assert.equal(shared[1].version, 1);
  const encoded = JSON.stringify(shared);
  assert.doesNotMatch(encoded, /entries|attemptId|activityId|changes|requestId/);
  assert.equal(encoded.includes(agent.id), false);
  assert.equal(encoded.includes(flow.task.id), false);
});

test("受限目标恢复不能隐式增加轮数，到达上限后不能再请求模型", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { maxCycles: 1, budget: { requests: 3 } });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  await flow.command("retry");
  await until(async () => ["PAUSED", "WAITING"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(state.maxCycles, 1);
  assert.equal(state.cycle, 1);
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /轮次预算/);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("轮数追加只在本任务单项批准后生效，保留原轮与用量，重启不自动继续", async t => {
  const flow = await paused(t);
  const field = "maxCycles";
  const more = { field, limit: 7 };
  for (const limit of [0, 3.5, 1001]) {
    await assert.rejects(request(flow, { field, limit }), /400 .*invalid_budget/);
  }
  await assert.rejects(request(flow, { ...more, scope: "global", scopeVersion: 1 }), /400 .*invalid_budget/);
  const { pending } = await request(flow, more);
  assert.equal(pending.field, field);
  assert.equal(pending.from, 4);
  assert.equal(pending.to, 7);
  assert.equal((await flow.read()).autonomy.maxCycles, 4);
  await approve(flow, pending.requestId);
  await flow.restart();
  const { autonomy } = await flow.read();
  assert.equal(autonomy.maxCycles, 7);
  assert.equal(autonomy.cycle, 1);
  assert.equal(autonomy.phase, "PAUSED");
  const result = await budget(flow);
  assert.equal(result.tokens.used, 17);
  assert.equal(result.changes[0].field, field);
  assert.equal(result.changes[0].requestId, pending.requestId);
  await budget(flow, { action: "reduce", field, limit: 2, expectedVersion: result.version });
  assert.equal((await flow.read()).autonomy.maxCycles, 2);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("旧科研入口沿用继续补二十轮的约定，成本和已用轮数不重置", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { maxCycles: 1, decisionBudget: 1 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.command("abort");
  await flow.command("retry");
  await until(async () => ["PAUSED", "WAITING"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(state.maxCycles, 21);
  assert.equal(state.cycle, 2);
  assert.equal(state.decision.budget.limit, 1);
  assert.equal(state.phase, "WAITING");
  assert.deepEqual(flow.calls, ["decide", "decide"]);
});
