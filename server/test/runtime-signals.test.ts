// 通过隔离 HTTP 服务核对早到事实、组合等待和重复信号的实际交付。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { start } from "../scripts/personal-server.mjs";

const root = mkdtempSync(join(tmpdir(), "yf-signals-"));
let server: Awaited<ReturnType<typeof start>>;
before(async () => { server = await start(root); });
after(async () => {
  await server?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

async function restart() {
  const pid = server.pid;
  await server.crash();
  server = await start(root);
  assert.notEqual(server.pid, pid);
}

function signal(subject: string, name: string, version = 1, extra = {}) {
  return server.api("runtime/signals", { cwd: server.cwd, subject, name, version, ...extra });
}

async function waiting(subject: string, names: string[], match = "all", options = {}, agentId?: string) {
  const { task } = await server.api("tasks", {
    cwd: server.cwd, agentId, workflow: {
      version: 1, required: ["finish"],
      trigger: { kind: "signal", subject, names, match, ...options },
      steps: [{ id: "finish", action: "notify", message: "输入已就绪" }],
    },
  });
  const read = async () => (await server.api("tasks/" + task.id)).task;
  const command = (type: string) => server.api("tasks/" + task.id + "/commands", { type });
  const until = async (status = "completed") => {
    const limit = Date.now() + 6000;
    do {
      const current = await read();
      if (current.status === status) return current;
      await delay(30);
    } while (Date.now() < limit);
    assert.fail("工作流未到达 " + status);
  };
  return { task, read, command, until };
}

test("同项目的有效信号先于等待登记，换进程后仍可关联且同版只交付一次", async () => {
  const first = await signal("experiment-A", "ready");
  assert.ok(first.eventId);
  await restart();
  const { until, read } = await waiting("experiment-A", ["ready"]);
  const done = await until();
  assert.equal(done.workflow.results.length, 1);
  assert.deepEqual(done.workflow.trigger.eventIds, [first.eventId]);
  const again = await signal("experiment-A", "ready");
  assert.equal(again.duplicate, true);
  assert.equal(again.eventId, first.eventId);
  assert.equal((await read()).runtime.version, done.runtime.version);
});

test("全部条件分别到齐才执行，其他项目、主体与无关对象不能唤醒", async () => {
  const { agent } = await server.api("runtime/agents", { cwd: server.cwd, name: "实验室复核" });
  const { read, until } = await waiting("experiment-B", ["data", "release"], "all", {}, agent.id);
  const own = { agentId: agent.id };
  const first = await signal("experiment-B", "data", 1, own);
  await signal("experiment-B", "release");
  await signal("experiment-C", "release", 1, own);
  await assert.rejects(signal("experiment-B", "release", 1, { ...own, cwd: join(root, "B") }), /403/);
  const awaiting = await read();
  assert.equal(awaiting.status, "waiting_input");
  assert.equal(awaiting.workflow.results.length, 0);
  const next = await signal("experiment-B", "release", 1, own);
  const done = await until();
  assert.deepEqual(done.workflow.trigger.eventIds, [first.eventId, next.eventId]);
  assert.equal(done.workflow.results.length, 1);
});

test("相同事实分发给不同等待，任一命中立即完成，顺序等待忽略过早的后项", async () => {
  const either = await waiting("order", ["a", "b"], "any");
  const ordered = await waiting("order", ["a", "b"], "sequence");
  const early = await signal("order", "b");
  assert.deepEqual((await either.until()).workflow.trigger.eventIds, [early.eventId]);
  const a = await signal("order", "a");
  await signal("order", "b");
  assert.equal((await ordered.read()).status, "waiting_input");
  const b = await signal("order", "b", 2);
  assert.deepEqual((await ordered.until()).workflow.trigger.eventIds, [a.eventId, b.eventId]);
  assert.equal((await either.read()).workflow.results.length, 1);
});

test("截止时间随等待持久化，停服时到期只记一次超时，迟到事实不执行", async () => {
  const deadline = new Date(Date.now() + 1400).toISOString();
  const { read, until } = await waiting("overdue", ["ready"], "all", { deadline });
  const before = await read();
  assert.equal(before.workflow.trigger.deadline, deadline);
  await restart();
  const late = await until("failed");
  assert.match(late.currentAction, /超时/);
  assert.equal(late.workflow.trigger.status, "expired");
  await signal("overdue", "ready");
  assert.equal((await read()).runtime.version, late.runtime.version);
  assert.equal(late.workflow.results.length, 0);
});

test("共享等待不受旧文件监听数量限制，空闲期间无执行和额外模型请求", async () => {
  const flows = [];
  for (let i = 0; i < 65; i++) flows.push(await waiting("idle-" + i, ["ready"]));
  const first = await server.api("runtime/metrics");
  assert.ok(first.waits >= flows.length);
  assert.ok(first.heapUsed > 0 && first.rss > 0);
  assert.equal(first.active, 0);
  await delay(200);
  const quiet = await server.api("runtime/metrics");
  assert.equal(quiet.modelAttempts, first.modelAttempts);
  assert.equal(quiet.waits, first.waits);
  await signal("idle-60", "ready");
  assert.equal((await flows[60].until()).workflow.results.length, 1);
  const last = await server.api("runtime/metrics");
  assert.equal(last.waits, first.waits - 1);
  assert.equal((await flows[61].read()).status, "waiting_input");
});

test("暂停保存等待和早到事实，换进程后仍需手动恢复，停用后不再唤醒", async () => {
  const hold = await waiting("step-paused", ["release"]);
  const cancelled = await waiting("step-cancelled", ["release"]);
  await hold.command("pauseWorkflow");
  await cancelled.command("disableWorkflow");
  await signal("step-paused", "release");
  await signal("step-cancelled", "release");
  await restart();
  assert.equal((await hold.read()).workflow.trigger.status, "deferred");
  assert.equal((await hold.read()).runtime.desired, "paused");
  assert.equal((await cancelled.read()).workflow.trigger.status, "cancelled");
  assert.equal((await cancelled.read()).workflow.results.length, 0);
  await hold.command("resumeWorkflow");
  const done = await hold.until();
  assert.equal(done.workflow.results.length, 1);
  assert.equal(done.workflow.trigger.status, "handled");
});

test("过期与乱序事实留有原因，不得再次唤醒或夹带控制命令", async () => {
  const subject = "versions";
  const expired = await signal(subject, "file", 3, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(expired.status, "expired");
  const flow = await waiting(subject, ["file"]);
  const stale = await signal(subject, "file", 2);
  assert.equal(stale.status, "rejected");
  assert.equal(stale.reason, "old_version");
  await assert.rejects(signal(subject, "file", 4, { command: "startWorkflow" }), /400/);
  const res = await fetch(server.url + "/api/runtime/signals", {
    method: "POST", headers: { "content-type": "application/json", origin: "https://untrusted.example" },
    body: JSON.stringify({ cwd: server.cwd, subject, name: "file", version: 4 }),
  });
  assert.equal(res.status, 403);
  assert.equal((await flow.read()).workflow.results.length, 0);
  const accepted = await signal(subject, "file", 4);
  assert.equal(accepted.status, "received");
  assert.equal(accepted.source, "local");
  assert.equal(accepted.rootId, accepted.eventId);
  assert.equal(accepted.hops, 0);
  assert.deepEqual((await flow.until()).workflow.trigger.eventIds, [accepted.eventId]);
});

test("因果链只接受同一作用域的有效前序，拒绝无进展回声和超过八跳的消息", async () => {
  const root = await signal("audit", "v0");
  const foreign = await signal("another", "v1", 1, { causeId: root.eventId });
  assert.equal(foreign.reason, "invalid_cause");
  const echo = await signal("audit", "v0", 2, { causeId: root.eventId });
  assert.equal(echo.reason, "echo");
  let causeId = root.eventId;
  for (let hop = 1; hop <= 8; hop++) {
    const child = await signal("audit", "v" + hop, 1, { causeId });
    assert.equal(child.rootId, root.eventId);
    assert.equal(child.causeId, causeId);
    assert.equal(child.hops, hop);
    causeId = child.eventId;
  }
  const deep = await signal("audit", "v9", 1, { causeId });
  assert.equal(deep.status, "rejected");
  assert.equal(deep.reason, "hop_limit");
});

test("同一竞争组只领取一次，重启后另一等待接收下一个版本，独立订阅仍可读", async () => {
  const subject = "shared-instrument";
  const queue = () => waiting(subject, ["capture"], "all", { group: "reviewers" });
  const a = await queue();
  const b = await queue();
  const observer = await waiting(subject, ["capture"]);
  const first = await signal(subject, "capture", 1);
  await observer.until();
  const requests = [await a.read(), await b.read()];
  assert.equal(requests.filter(task => task.status === "completed").length, 1);
  const remaining = requests[0].status === "completed" ? b : a;
  await restart();
  assert.equal((await remaining.read()).status, "waiting_input");
  const second = await signal(subject, "capture", 2);
  const done = await remaining.until();
  assert.deepEqual(done.workflow.trigger.eventIds, [second.eventId]);
  assert.notEqual(second.eventId, first.eventId);
  assert.equal((await observer.read()).workflow.results.length, 1);
});

test("仅最新取新版本，逐版从已确认游标之后依次取，不用新信号覆盖旧事实", async () => {
  const received = [];
  for (let i = 1; i <= 3; i++) received.push(await signal("stream", "image", i));
  const latest = await waiting("stream", ["image"], "all", { policy: { kind: "latest" } });
  const next = await waiting("stream", ["image"], "all", { policy: { kind: "each", afterVersion: 1 } });
  const later = await waiting("stream", ["image"], "all", { policy: { kind: "each", afterVersion: 2 } });
  assert.deepEqual((await latest.until()).workflow.trigger.eventIds, [received[2].eventId]);
  assert.deepEqual((await next.until()).workflow.trigger.eventIds, [received[1].eventId]);
  assert.deepEqual((await later.until()).workflow.trigger.eventIds, [received[2].eventId]);
  await assert.rejects(waiting("stream", ["image"], "all", { policy: { kind: "erase" } }), /400/);
});

test("批次只在足量且版本不重复时领取，按抵达顺序绑定证据", async () => {
  const batch = { policy: { kind: "batch", count: 3 } };
  const flow = await waiting("batch", ["record"], "all", batch);
  const a = await signal("batch", "record", 1);
  await signal("batch", "record", 1);
  const b = await signal("batch", "record", 2);
  await delay(80);
  assert.equal((await flow.read()).workflow.trigger.status, "pending");
  const c = await signal("batch", "record", 3);
  assert.deepEqual((await flow.until()).workflow.trigger.eventIds, [a.eventId, b.eventId, c.eventId]);
  await assert.rejects(waiting("batch", ["record"], "all", { policy: { kind: "batch", count: 129 } }), /400/);
  await assert.rejects(waiting("batch", ["record", "extra"], "all", batch), /400/);
});

test("防抖从最后一个新版本起算，重复事实不续期，提前到期不给迟到结果", async () => {
  const policy = { kind: "debounce", quietMs: 800 };
  const flow = await waiting("settle", ["capture"], "all", { policy });
  const early = await waiting("settle", ["capture"], "all", {
    policy, deadline: new Date(Date.now() + 350).toISOString(),
  });
  await signal("settle", "capture", 1);
  await delay(500);
  const last = await signal("settle", "capture", 2);
  await delay(500);
  assert.equal((await flow.read()).workflow.trigger.status, "pending");
  await signal("settle", "capture", 2);
  assert.equal((await early.until("failed")).workflow.trigger.status, "expired");
  await delay(520);
  assert.equal((await flow.read()).workflow.trigger.status, "handled");
  assert.deepEqual((await flow.until()).workflow.trigger.eventIds, [last.eventId]);
  await assert.rejects(waiting("settle", ["capture"], "all", { policy: { kind: "debounce", quietMs: 0 } }), /400/);
});

test("数值阈值只匹配实际过线的版本，字符串被拒绝", async () => {
  const flow = await waiting("heat", ["measurement"], "all", { policy: { kind: "threshold", minimum: 42 } });
  await assert.rejects(signal("heat", "measurement", 1, { value: "42" }), /400/);
  await signal("heat", "measurement", 1, { value: 41.9 });
  await signal("heat", "measurement", 2);
  assert.equal((await flow.read()).workflow.trigger.status, "pending");
  const final = await signal("heat", "measurement", 3, { value: 42 });
  assert.deepEqual((await flow.until()).workflow.trigger.eventIds, [final.eventId]);
  await assert.rejects(waiting("heat", ["measurement"], "all", { policy: { kind: "threshold", minimum: "42" } }), /400/);
});

test("累积在新进程接着合计有效增量，同一版本重投和过期输入不增加数值", async () => {
  const subject = "sample";
  const flow = await waiting(subject, ["size"], "all", { policy: { kind: "accumulate", minimum: 5 } });
  const a = await signal(subject, "size", 1, { value: 3 });
  const duplicate = await signal(subject, "size", 1, { value: 3 });
  assert.equal(duplicate.eventId, a.eventId);
  await signal(subject, "size", 2, { value: 2, expiresAt: new Date(0).toISOString() });
  await restart();
  assert.equal((await flow.read()).workflow.trigger.status, "pending");
  const b = await signal(subject, "size", 3, { value: 2 });
  assert.deepEqual((await flow.until()).workflow.trigger.eventIds, [a.eventId, b.eventId]);
  await assert.rejects(waiting(subject, ["size"], "all", { policy: { kind: "accumulate", minimum: 0 } }), /400/);
});

test("同目录的文件条件共享观察，重建基线后只接收稳定变化并释放最后一个监听", async () => {
  const file = join(server.cwd, "shared.txt");
  writeFileSync(file, "原值");
  const observe = async () => {
    const { task } = await server.api("tasks", {
      cwd: server.cwd, workflow: {
        version: 1, trigger: { kind: "file", path: "shared.txt" }, required: ["note"],
        steps: [{ action: "notify", id: "note", message: "文件已更新" }],
      },
    });
    return () => server.api("tasks/" + task.id).then(({ task }) => task);
  };
  const count = async () => (await server.api("runtime/metrics")).watchedDirectories;
  const a = await observe(), b = await observe();
  assert.equal(await count(), 1);
  writeFileSync(file, "暂时变化");
  await delay(30);
  writeFileSync(file, "原值");
  await delay(400);
  assert.ok((await a()).workflow.armed && (await b()).workflow.armed);
  writeFileSync(file, "最终值");
  const until = Date.now() + 5000;
  while ((await count()) && Date.now() < until) await delay(40);
  assert.equal((await a()).status, "completed");
  assert.equal((await b()).status, "completed");
  assert.equal(await count(), 0);
});

test("同版本改数值或来源属于冲突，不可覆盖回执或冒充等待运行状态", async () => {
  const first = await signal("change", "count", 1, { value: 10 });
  await assert.rejects(signal("change", "count", 1, { value: 11 }), /409/);
  await assert.rejects(signal("change", "count", 1, { value: 10, causeId: first.eventId }), /409/);
  const retry = await signal("change", "count", 1, { value: 10 });
  assert.equal(retry.eventId, first.eventId);
  assert.equal(retry.value, 10);
  await assert.rejects(waiting("change", ["count"], "all", { status: "handled" }), /400/);
  await assert.rejects(waiting("change", ["count"], "all", { instruction: "delete" }), /400/);
});

test("跨站创建和控制工作流不得借默认主体监听项目", async () => {
  const origin = "https://untrusted.example";
  const write = (path: string, body: unknown) => fetch(server.url + "/api/" + path, {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  });
  const subject = "local";
  const res = await write("tasks", {
    cwd: server.cwd, workflow: {
      version: 1, required: ["note"], trigger: { kind: "signal", subject, names: ["go"], match: "all" },
      steps: [{ action: "notify", id: "note", message: "收到通知" }],
    },
  });
  assert.equal(res.status, 403);
  const flow = await waiting(subject, ["go"]);
  assert.equal((await write("tasks/" + flow.task.id + "/commands", { type: "disableWorkflow" })).status, 403);
  assert.equal((await flow.read()).workflow.armed, true);
});

test("打开通知工作流时读到空消息队列且不触发任务", async () => {
  const flow = await waiting("read-queue", ["ready"]);
  const initial = await flow.read();
  const queue = { ok: true, result: { steering: [], followUp: [] } };
  assert.deepEqual(await flow.command("getQueue"), queue);
  assert.deepEqual(await flow.read(), initial);
  await assert.rejects(flow.command("clearQueue"), /409 .*workflow_conflict/);
  await signal("read-queue", "ready");
  await flow.until();
  assert.deepEqual(await flow.command("getQueue"), queue);
});

test("被拒绝的高版本保留处置记录，重启后仍可交付下一有效版本", async () => {
  const subject = "causal-version";
  const first = await signal(subject, "input", 1);
  const other = await signal("other-stream", "input", 1);
  const flow = await waiting(subject, ["input"], "all", { policy: { kind: "each", afterVersion: 1 } });
  const invalid = await signal(subject, "input", 100, { causeId: other.eventId });
  assert.equal(invalid.reason, "invalid_cause");
  const echo = await signal(subject, "input", 101, { causeId: first.eventId });
  assert.equal(echo.reason, "echo");
  await restart();
  const repeat = await signal(subject, "input", 100, { causeId: other.eventId });
  assert.equal(repeat.eventId, invalid.eventId);
  assert.equal(repeat.duplicate, true);
  assert.equal((await flow.read()).workflow.results.length, 0);
  const next = await signal(subject, "input", 2);
  assert.equal(next.status, "received");
  const done = await flow.until();
  assert.deepEqual(done.workflow.trigger.eventIds, [next.eventId]);
  assert.equal(done.workflow.results.length, 1);
});

test("无效前序即使过期也不能推进当前流的已见版本", async () => {
  const unrelated = await signal("other-expired", "source");
  const subject = "expired-cause";
  const stale = await signal(subject, "result", 50, {
    causeId: unrelated.eventId, expiresAt: new Date(Date.now() - 1000).toISOString(),
  });
  assert.equal(stale.reason, "invalid_cause");
  const valid = await signal(subject, "result", 1);
  assert.equal(valid.status, "received");
});
