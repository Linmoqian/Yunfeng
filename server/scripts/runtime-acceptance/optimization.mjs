// 通过隔离真实服务验证多轮优化、硬中断接续与预算减半。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { verify } from "./verify-optimization.mjs";
import { startLive } from "../personal-server.mjs";
import { prepare } from "./prepare.mjs";

const [, , permission, directory, provider, modelId] = process.argv;
if (permission !== "--authorize-18" || !directory || !provider || !modelId || !process.env.YUNFENG_AGENT_DIR) {
  throw Error("参数为 --authorize-18、全新验收目录、已批准的供应商和模型标识，需指定 YUNFENG_AGENT_DIR");
}
const root = resolve(directory);
const options = prepare(root, { provider, modelId });
const folder = join(options.cwd, ".lin/experiments");
function record(event, fields) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields });
  appendFileSync(join(root, "events.jsonl"), line + "\n");
  console.log(line);
}

let server = await startLive(root);
let path;
async function read() { return (await server.api(path)).task; }
async function until(predicate, label) {
  const end = Date.now() + 480000;
  let last = "";
  while (Date.now() < end) {
    const task = await read();
    const state = task.autonomy;
    const current = [state.cycle, state.phase, state.modelActivities?.length, state.jobId].join("/");
    if (last !== current) record("phase", { pid: server.pid, current, version: task.runtime.version });
    last = current;
    if (predicate(state)) return task;
    if (["PAUSED", "FAILED", "COMPLETED"].includes(state.phase) || state.approvalId) {
      throw Error(label + " 中断于 " + state.phase + "，请核对本地快照");
    }
    await delay(100);
  }
  throw Error(label + " 超时");
}

async function restart() {
  const before = await until(state => state.phase === "REFLECTING" && state.result?.status === "succeeded"
    && state.modelActivities?.at(-1)?.status === "running", "等待首个实测作业回执");
  const pid = server.pid;
  await server.crash();
  server = await startLive(root);
  const after = await read();
  assert.notEqual(server.pid, pid);
  assert.equal(before.runtime.runId, after.runtime.runId);
  assert.equal(before.runtime.goalId, after.runtime.goalId);
  assert.equal(before.autonomy.result.job_id, after.autonomy.result.job_id);
  assert.equal(after.autonomy.phase, "PAUSED");
  assert.equal(after.autonomy.modelActivities.at(-1).status, "unknown");
  assert.deepEqual(after.autonomy.decision.nodes, before.autonomy.decision.nodes);
  record("recovered", { pid, next: server.pid, job: after.autonomy.result.job_id, runId: after.runtime.runId });
  await server.api(path + "/commands", { type: "retry", idempotencyKey: "reviewed-first-reflection" });
}

async function revise() {
  const before = await until(state => state.phase === "WAITING" && !state.jobId && state.plan?.decision === "wait"
    && state.decision.nodes.some(node => node.status === "succeeded"), "等待人工复核");
  const baseline = readFileSync(join(folder, "baseline.json"), "utf8");
  await server.api(path + "/commands", { type: "abort" });
  const paused = await read();
  assert.equal(paused.autonomy.phase, "PAUSED");
  const budget = await server.api("runtime/" + path + "/budget", {
    action: "reduce", expectedVersion: paused.runtime.version, decisionBudget: options.decisionBudget / 2,
  });
  assert.equal(budget.decision.spent, before.autonomy.decision.budget.spent);
  assert.equal(budget.decision.limit, 2);
  assert.equal((await read()).autonomy.planVersion, undefined);
  writeFileSync(join(options.cwd, "control.json"), JSON.stringify({ reviewed: true }));
  const message = "已复核。保留已完成实验，后续决策预算总额降为原来一半，已用计入上限，禁止重复运行已完成方案。现在选择改进方案。";
  await server.api(path + "/commands", { type: "steer", message, idempotencyKey: "cap-half" });
  record("revised", { decision: budget.decision, priorVersion: before.runtime.version });
  return { baseline, first: before.autonomy.decision.nodes.find(node => node.status === "succeeded"), message };
}

try {
  const { task } = await server.api("tasks", options);
  path = "tasks/" + task.id;
  writeFileSync(join(root, "task-id.txt"), task.id);
  record("started", { pid: server.pid, taskId: task.id, provider, modelId });
  await restart();
  const prior = await revise();
  const completed = await until(state => state.phase === "COMPLETED", "等待最终独立验收");
  const summary = await server.api("runtime/" + path + "/budget");
  const { cycles, report, requests, tokens } = verify(root, options, completed, summary, prior);
  record("passed", { cycles, report, requests, tokens });
} finally { await server.stop(); }
