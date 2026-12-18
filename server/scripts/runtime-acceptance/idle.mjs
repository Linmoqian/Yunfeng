// 用独立 Server 和外部请求计数器验收空闲成本、持久等待与并发唤醒。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { start } from "../personal-server.mjs";

if (!process.argv[2]) throw Error("需要尚不存在的隔离证据目录");
const root = resolve(process.argv[2]);
mkdirSync(root);
const smoke = process.argv[3] === "--smoke";
const burst = process.argv[3] === "--burst";
const duration = smoke || burst ? 1000 : 1_800_000;
const interval = smoke ? 500 : 60_000;
const count = smoke ? 35 : 500;
const wakeCount = smoke ? 10 : 100;
let requests = 0;
const trace = [];
function log(stage, data) {
  const row = { at: new Date().toISOString(), stage, ...data };
  appendFileSync(join(root, "metrics.jsonl"), JSON.stringify(row) + "\n");
  console.log(JSON.stringify(row));
}

// 先用一个真实的科研任务确认观测端点连通。仅提供固定等待决定。
const endpoint = createServer((req, res) => {
  req.resume();
  requests++;
  const content = JSON.stringify({ decision: "wait", reason: "等待样本", observe_paths: ["input.csv"], candidates: [] });
  const frame = (delta, reason) => "data: " + JSON.stringify({
    id: "wait", object: "chat.completion.chunk", created: 0, model: "lab",
    choices: [{ index: 0, delta, finish_reason: reason }],
  }) + "\n\n";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(frame({ role: "assistant", content }, null) + frame({}, "stop") + "data: [DONE]\n\n");
});
endpoint.listen(0, "127.0.0.1");
await once(endpoint, "listening");
const provider = {
  api: "openai-completions", apiKey: "isolated-fixture",
  baseUrl: "http://127.0.0.1:" + endpoint.address().port + "/v1",
  models: [{ id: "lab", contextWindow: 32000, maxTokens: 4000 }],
};
let server;
const open = () => start(root, provider);
async function until(check, ms = 30000) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw Error("等待公开状态超时");
}

async function batches(n, create) {
  const results = [];
  for (let i = 0; i < n; i += 10) {
    const size = Math.min(10, n - i);
    results.push(...await Promise.all(Array.from({ length: size }, (_, j) => create(i + j))));
  }
  return results;
}

async function prepare() {
  const { cwd, api } = server;
  const agents = await batches(count, async i => (await api("runtime/agents", { cwd, name: "观察员-" + i })).agent.id);
  const registered = await api("runtime/agents");
  assert.equal(registered.total, count);
  assert.equal((await api("tasks")).total, 0);
  const { task } = await api("tasks", {
    cwd, agentId: agents[0], mode: "research", model: { provider: "local", modelId: "lab" },
    message: "等待样本数据到达", maxCycles: 3,
  });
  await until(async () => {
    const state = (await api("tasks/" + task.id)).task.autonomy;
    if (state.phase === "FAILED" || state.phase === "PAUSED") throw Error(state.reason);
    return state.phase === "WAITING";
  });
  assert.equal(requests, 1);
  const tasks = await batches(2 * count, async i => {
    const agentId = agents[i % agents.length];
    const subject = "series-" + i;
    const { task } = await api("tasks", { cwd, agentId, workflow: {
      version: 1, trigger: { kind: "signal", names: ["ready"], subject, match: "all" },
      required: ["ok"], steps: [{ id: "ok", action: "notify", message: "样本已到" }],
    } });
    assert.equal(task.runtime.agentId, agentId);
    return { id: task.id, agentId, subject };
  });
  log("ready", { pid: server.pid, agents: agents.length, waiting: tasks.length, calibration: requests });
  return tasks;
}

async function quiet() {
  const began = performance.now();
  do {
    const snapshot = await server.api("runtime/metrics");
    const elapsedMs = Math.round(performance.now() - began);
    trace.push(snapshot);
    log("sample", { elapsedMs, requests, ...snapshot });
    assert.equal(snapshot.modelAttempts, 1);
    assert.equal(snapshot.active, 0);
    assert.equal(snapshot.waits, count * 2);
    assert.equal(requests, 1);
    if (performance.now() - began >= duration) break;
    await delay(Math.min(interval, duration - (performance.now() - began)));
  } while (true);
  return Math.round(performance.now() - began);
}

async function recover() {
  const before = server.pid;
  const time = performance.now();
  await server.crash();
  server = await open();
  assert.notEqual(server.pid, before);
  await until(async () => {
    const current = await server.api("runtime/metrics");
    return current.waits === count * 2 && current.active === 0;
  });
  const recoveryMs = Math.round(performance.now() - time);
  log("restart", { before, after: server.pid, recoveryMs });
  return recoveryMs;
}

async function simultaneous(tasks) {
  const start = performance.now();
  const results = await Promise.allSettled(tasks.slice(0, wakeCount).map(async ({ id, agentId, subject }) => {
    const input = { cwd: server.cwd, subject, agentId, name: "ready", version: 1 };
    const { eventId } = await server.api("runtime/signals", input);
    const done = await until(async () => {
      const { task } = await server.api("tasks/" + id);
      return task.status === "completed" && task;
    });
    const latency = Math.round(performance.now() - start);
    assert.equal(done.workflow.results.length, 1);
    assert.deepEqual(done.workflow.trigger.eventIds, [eventId]);
    const repeat = await server.api("runtime/signals", input);
    assert.ok(repeat.duplicate && eventId === repeat.eventId);
    assert.equal((await server.api("tasks/" + id)).task.runtime.version, done.runtime.version);
    return latency;
  }));
  const errors = results.filter(row => row.status === "rejected").map(row => row.reason);
  if (errors.length) {
    log("failed", { failures: errors.length, first: String(errors[0]?.cause ?? errors[0]), snapshot: await server.api("runtime/metrics") });
    throw errors[0];
  }
  const times = results.map(row => row.value);
  times.sort((a, b) => a - b);
  return { woke: times.length, p50Ms: times[Math.ceil(times.length * .5) - 1],
    p95Ms: times[Math.ceil(times.length * .95) - 1], maxMs: times.at(-1) };
}

try {
  server = await open();
  const tasks = await prepare();
  const elapsedMs = await quiet();
  const recoveryMs = await recover();
  const wake = await simultaneous(tasks);
  await delay(3000);
  const last = await server.api("runtime/metrics");
  assert.equal(last.active, 0);
  assert.equal(last.modelAttempts, 1);
  assert.equal(last.waits, tasks.length - wakeCount);
  assert.equal(requests, 1);
  const result = {
    smoke, burst, agents: count, waits: tasks.length, elapsedMs, extraRequests: requests - 1, recoveryMs, ...wake,
    samples: trace.length, heapPeak: Math.max(...trace.map(row => row.heapUsed)),
    rssPeak: Math.max(...trace.map(row => row.rss)), last,
  };
  writeFileSync(join(root, "summary.json"), JSON.stringify(result, null, 2));
  log("passed", result);
} finally {
  await server?.stop();
  endpoint.closeAllConnections();
  endpoint.close();
}
