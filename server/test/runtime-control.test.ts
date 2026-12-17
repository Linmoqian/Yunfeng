// 以公开任务、实际 HTTP 请求及进程恢复核验停止、接管和归还控制。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

type Flow = Awaited<ReturnType<typeof lab>>;
const path = "runtime/control";
const inspect = (flow: Flow, request: object = { scope: "global" }) => flow.api(path, { action: "inspect", ...request });

test("全局紧停先报告仍在途的真实模型，保留未知回执并跨进程生效", async t => {
  const flow = await lab(t, () => undefined);
  await until(() => flow.calls.length > 0);
  const activity = (await flow.read()).autonomy.modelActivities[0];
  const response = await flow.api(path, { action: "emergency", scope: "global" });
  assert.equal(response.control.status, "requesting");
  assert.equal(response.control.action, "emergency");
  assert.deepEqual(response.inFlight, [
    { taskId: flow.task.id, activityId: activity.activityId, kind: "model", status: "running" },
  ]);
  await until(async () => (await inspect(flow)).control.status === "unknown");
  const after = (await flow.read()).autonomy;
  assert.equal(after.phase, "PAUSED");
  assert.equal(after.modelActivities[0].status, "unknown");
  await flow.restart();
  const latest = await inspect(flow);
  assert.equal(latest.control.id, response.control.id);
  assert.equal(latest.control.status, "unknown");
  assert.match(latest.control.summary, /未知|核对/);
  assert.equal(latest.inFlight[0].status, "unknown");
  assert.deepEqual(flow.calls, ["decide"]);
});

const waiting = { ...wait, candidates: [] };

test("紧停阻断已有任务重启、新建任务和普通继续，但仍可查询", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  await flow.api(path, { action: "emergency", scope: "global" });
  await until(async () => (await inspect(flow)).control.status === "stopped");
  const create = () => flow.api("tasks", {
    mode: "research", cwd: flow.cwd, message: "紧停时不得启动", model: flow.task.model,
  });
  await assert.rejects(create(), /409 .*control_held/);
  await assert.rejects(flow.command("retry"), /409 .*control_held/);
  await flow.restart();
  await assert.rejects(create(), /409 .*control_held/);
  await assert.rejects(flow.command("retry"), /409 .*control_held/);
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.deepEqual(flow.calls, ["decide"]);
});

async function taskCommand(flow: Flow, action: string, extra: object = {}) {
  const task = await flow.read();
  return flow.api(path, { scope: "task", taskId: task.id, action, expectedVersion: task.runtime.version, ...extra });
}

test("单任务接管只影响指定任务，文件变化和旧版本不能抢回控制", async t => {
  const flow = await lab(t, () => waiting, { maxCycles: 5 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const stale = (await flow.read()).runtime.version - 1;
  await assert.rejects(taskCommand(flow, "takeover", { expectedVersion: stale }), /409 .*control_conflict/);
  const response = await taskCommand(flow, "takeover");
  const task = { scope: "task", taskId: flow.task.id };
  await until(async () => (await inspect(flow, task)).control.status === "stopped");
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.equal((await inspect(flow)).control, undefined);
  writeFileSync(join(flow.cwd, "ready.txt"), "human-evidence");
  const other = await flow.api("tasks", {
    mode: "research", cwd: flow.cwd, message: "独立观察", model: flow.task.model,
  });
  await until(async () => (await flow.api("tasks/" + other.task.id)).task.autonomy.phase === "WAITING");
  await assert.rejects(flow.command("retry"), /409 .*control_held/);
  assert.equal((await flow.read()).autonomy.cycle, 1);
  assert.equal((await inspect(flow, task)).control.id, response.control.id);
});

test("归还必须匹配接管标识，换进程后先读人工变更并保留原轮次上限", async t => {
  const inputs: string[] = [];
  const flow = await lab(t, (_, context) => {
    inputs.push(JSON.stringify(context));
    return waiting;
  }, { maxCycles: 3 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { control } = await taskCommand(flow, "takeover");
  const target = { scope: "task", taskId: flow.task.id };
  await until(async () => (await inspect(flow, target)).control.status === "stopped");
  await flow.restart(() => writeFileSync(join(flow.cwd, "ready.txt"), "manual-evidence-42"));
  assert.equal((await inspect(flow, target)).control.id, control.id);
  await assert.rejects(taskCommand(flow, "resume", { controlId: control.id }), /409 .*control_conflict/);
  await assert.rejects(taskCommand(flow, "return", { controlId: "another" }), /409 .*control_conflict/);
  const response = await taskCommand(flow, "return", { controlId: control.id });
  assert.equal(response.control.status, "released");
  assert.ok(response.control.endedAt);
  await until(async () => inputs.length === 2 && (await flow.read()).autonomy.phase === "WAITING");
  const state = (await flow.read()).autonomy;
  assert.equal(state.maxCycles, 3);
  assert.equal(state.cycle, 2);
  assert.match(inputs[1]!, /manual-evidence-42/);
  await assert.rejects(taskCommand(flow, "return", { controlId: control.id }), /409 .*control_conflict/);
});

test("主体停用只拦截对应工作流，解除后允许重新启动", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { agent } = await flow.api("runtime/agents", { name: "独立复核员", cwd: flow.cwd });
  const create = (agentId?: string) => flow.api("tasks", {
    cwd: flow.cwd, agentId,
    workflow: { version: 1, trigger: { kind: "manual" }, required: ["note"],
      steps: [{ action: "notify", id: "note", message: "工作流启动" }] },
  });
  const { task } = await create(agent.id);
  const target = { scope: "agent", agentId: agent.id };
  const stopped = await flow.api(path, { ...target, action: "disable" });
  await until(async () => (await inspect(flow, target)).control.status === "stopped");
  const detail = await inspect(flow, { scope: "task", taskId: task.id });
  assert.equal(detail.control.id, stopped.control.id);
  assert.equal(detail.control.scope, "agent");
  await assert.rejects(create(agent.id), /409 .*control_held/);
  const start = (id: string) => flow.api("tasks/" + id + "/commands", { type: "startWorkflow" });
  await assert.rejects(start(task.id), /409 .*control_held/);
  const local = await create();
  await start(local.task.id);
  assert.equal((await flow.api("tasks/" + local.task.id)).task.status, "completed");
  const reply = await flow.api(path, { ...target, action: "resume", controlId: stopped.control.id });
  assert.equal(reply.control.status, "released");
  await start(task.id);
  assert.equal((await flow.api("tasks/" + task.id)).task.status, "completed");
  assert.ok((await create(agent.id)).task);
});

test("活动暂停只绑定正在执行的真实活动，未知费用不能自动重发", async t => {
  const flow = await lab(t, () => undefined);
  await until(() => flow.calls.length === 1);
  const task = await flow.read();
  const target = { scope: "activity", taskId: task.id, activityId: task.autonomy.modelActivities[0].activityId };
  const pause = { ...target, action: "pause", expectedVersion: task.runtime.version };
  await assert.rejects(flow.api(path, { ...pause, activityId: "unrelated" }), /409 .*control_conflict/);
  const response = await flow.api(path, pause);
  assert.equal(response.control.activityId, target.activityId);
  await assert.rejects(inspect(flow, { ...target, activityId: "unrelated" }), /409 .*control_conflict/);
  await until(async () => (await inspect(flow, target)).control.status === "unknown");
  const latest = await flow.read();
  assert.equal(latest.autonomy.phase, "PAUSED");
  await assert.rejects(flow.command("retry"), /409 .*control_held/);
  const release = await flow.api(path, {
    ...target, action: "resume", controlId: response.control.id, expectedVersion: latest.runtime.version,
  });
  assert.equal(release.control.status, "released");
  assert.match(release.control.summary, /核对/);
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.deepEqual(flow.calls, ["decide"]);
});

test("取消当前任务不会显示为达标或允许旧审批继续", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { task } = await flow.api("tasks", {
    cwd: flow.cwd, workflow: { version: 1, required: ["choose"], steps: [
      { action: "select", id: "choose", items: [{ id: "one", path: "input.txt", contains: "approved" }] },
    ] },
  });
  const requestId = task.pendingApprovalIds[0];
  const target = { scope: "task", taskId: task.id };
  const response = await flow.api(path, { ...target, action: "cancel", expectedVersion: task.runtime.version });
  await until(async () => (await inspect(flow, target)).control.status === "stopped");
  const after = (await flow.api("tasks/" + task.id)).task;
  assert.equal(after.status, "archived");
  assert.equal(after.completedAt, undefined);
  assert.equal(after.pendingApprovalIds.length, 0);
  await assert.rejects(flow.api(path, { ...target, action: "resume", controlId: response.control.id,
    expectedVersion: after.runtime.version }), /409 .*control_conflict/);
  await assert.rejects(flow.api("tasks/" + task.id + "/interventions/" + requestId, {
    decision: "approve", value: ["one"],
  }), /409/);
  assert.equal((await flow.read()).autonomy.phase, "WAITING");
});

test("普通开发任务也使用同一控制入口，归还只恢复输入", async t => {
  const flow = await lab(t, () => waiting);
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { task } = await flow.api("tasks", { mode: "development", model: flow.task.model, cwd: flow.cwd });
  const target = { scope: "task", taskId: task.id };
  const { control } = await flow.api(path, { ...target, action: "pause", expectedVersion: task.runtime.version });
  await until(async () => (await inspect(flow, target)).control.status === "stopped");
  await assert.rejects(flow.api("tasks/" + task.id + "/commands", {
    type: "prompt", message: "暂停时不得发送",
  }), /409 .*control_held/);
  const latest = (await flow.api("tasks/" + task.id)).task;
  await flow.api(path, { ...target, action: "resume", controlId: control.id, expectedVersion: latest.runtime.version });
  assert.equal((await flow.api("tasks/" + task.id)).task.status, "waiting_input");
  assert.deepEqual(flow.calls, ["decide"]);
});

async function externalCommand(t: TestContext) {
  const program = process.execPath;
  const args = ["-e", "require('node:fs').appendFileSync('external.txt','x');setTimeout(()=>{},7000)"];
  const flow = await lab(t, stage => stage === "decide" ? selection : {
    decision: "act", reason: "记录一次可核验副作用", steps: [{ action: "run_command", program, args }],
    success_condition: { kind: "file_exists", path: "external.txt" },
  }, { permissions: { commands: [{ program, args }] } });
  const marker = join(flow.cwd, "external.txt");
  await until(() => existsSync(marker));
  return { flow, marker };
}

test("外部命令紧停记录原作业与工具，跨进程解除后仍须先核对", async t => {
  const { flow, marker } = await externalCommand(t);
  const { control, inFlight } = await flow.api(path, { action: "emergency", scope: "global" });
  assert.deepEqual(inFlight.map((row: { kind: string }) => row.kind), ["job", "tool"]);
  await until(async () => (await inspect(flow)).control.status === "unknown");
  await flow.restart();
  await flow.api(path, { scope: "global", action: "resume", controlId: control.id });
  await assert.rejects(flow.command("retry"), /409 .*job_review_required/);
  assert.equal(readFileSync(marker, "utf8"), "x");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

test("停止回执前换代仍能解除控制，核对原动作后才能重试", async t => {
  const { flow, marker } = await externalCommand(t);
  const { control } = await flow.api(path, { action: "emergency", scope: "global" });
  assert.equal(control.status, "requesting");
  await flow.restart();
  const current = await inspect(flow);
  assert.equal(current.control.id, control.id);
  assert.equal(current.control.status, "unknown");
  await flow.api(path, { scope: "global", action: "resume", controlId: control.id });
  await assert.rejects(flow.command("retry"), /409 .*job_review_required/);
  assert.equal(readFileSync(marker, "utf8"), "x");
});
