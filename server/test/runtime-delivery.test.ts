// 通过隔离 HTTP 进程核对多个消费者对同一任务检查点的独立投递与确认。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start } from "../scripts/personal-server.mjs";

const root = mkdtempSync(join(tmpdir(), "yf-deliver-"));
let server: Awaited<ReturnType<typeof start>>;
before(async () => { server = await start(root); });
after(async () => {
  await server?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

async function workflow() {
  const { task } = await server.api("tasks", {
    cwd: server.cwd,
    workflow: {
      version: 1, required: ["note"],
      steps: [{ action: "notify", id: "note", message: "此消息不得向检查点消费者投递" }],
    },
  });
  const path = "runtime/tasks/" + task.id + "/deliveries";
  function send(action: string, consumer: string, extra = {}) {
    return server.api(path, { action, consumer, ...extra });
  }
  return { task, path, send };
}

test("两个消费者独立领取同一任务的首个检查点", async () => {
  const { send, task } = await workflow();
  await send("subscribe", "board");
  await send("subscribe", "review");
  const a = await send("claim", "board");
  const b = await send("claim", "review");
  assert.equal(a.status, "processing");
  assert.equal(a.event.type, "runtime_checkpoint");
  assert.equal(a.event.taskId, task.id);
  assert.equal(a.event.seq, 1);
  assert.equal(a.event.source, "personal");
  assert.equal(a.event.workflowId, task.runtime.workflowId);
  assert.ok(a.event.id && a.claimId && b.claimId);
  assert.equal(b.event.id, a.event.id);
  assert.notEqual(a.claimId, b.claimId);
  assert.doesNotMatch(JSON.stringify(a), /此消息|state\.json|sessionId|cwd|pendingApprovalIds/);
});

test("并发抢占只发出单次领取凭据，重复订阅不抢走在途检查点", async () => {
  const { send, path } = await workflow();
  await send("subscribe", "review");
  const grants = await Promise.all(Array.from({ length: 6 }, () => send("claim", "review")));
  assert.equal(grants.filter(item => item.event && item.claimId).length, 1);
  assert.equal(grants.filter(item => item.status === "processing" && !item.event && !item.claimId).length, 5);
  const summary = await send("subscribe", "review");
  assert.equal(summary.status, "processing");
  const { subscriptions } = await server.api(path);
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].consumer, "review");
  assert.equal(subscriptions[0].status, "processing");
  assert.equal(subscriptions[0].acknowledgedThrough, 0);
  assert.equal(subscriptions[0].eventId, grants.find(item => item.event).event.id);
  assert.doesNotMatch(JSON.stringify(subscriptions), /claimId/);
});

function receipt(delivery: { event: { id: string }; claimId: string }) {
  return { eventId: delivery.event.id, claimId: delivery.claimId };
}

test("只按序确认自己的投递，重复和错序回执不能越过未确认的下一条", async () => {
  const { send } = await workflow();
  await send("subscribe", "board");
  await send("subscribe", "review");
  const a = await send("claim", "board");
  const b = await send("claim", "review");
  await assert.rejects(send("ack", "board", receipt(b)), /409.*stale_delivery/);
  const confirmed = await send("ack", "board", receipt(a));
  assert.equal(confirmed.acknowledgedThrough, 1);
  const second = await send("claim", "board");
  assert.ok(second.event.seq > a.event.seq);
  assert.notEqual(second.event.id, a.event.id);
  assert.equal((await send("ack", "board", receipt(a))).duplicate, true);
  await assert.rejects(send("ack", "review", receipt(second)), /409.*stale_delivery/);
  assert.equal((await send("subscribe", "review")).acknowledgedThrough, 0);
  assert.equal((await send("ack", "review", receipt(b))).acknowledgedThrough, 1);
  assert.equal((await send("ack", "board", receipt(second))).acknowledgedThrough, second.event.seq);
  await assert.rejects(send("ack", "board", receipt(a)), /409.*stale_delivery/);
});

test("进程硬重启重投在途事件，保留每个订阅的确认位置并拒收旧进程迟到回执", async () => {
  const { send, path } = await workflow();
  await send("subscribe", "board");
  await send("subscribe", "review");
  const first = await send("claim", "board");
  await send("ack", "board", receipt(first));
  const second = await send("claim", "board");
  const review = await send("claim", "review");
  const pid = server.pid;
  await server.crash();
  server = await start(root);
  assert.notEqual(server.pid, pid);
  await assert.rejects(send("ack", "review", receipt(review)), /409.*stale_delivery/);
  const { subscriptions } = await server.api(path);
  assert.deepEqual(subscriptions.map(item => item.acknowledgedThrough), [first.event.seq, 0]);
  const resumed = await send("claim", "board");
  assert.equal(resumed.event.id, second.event.id);
  assert.notEqual(resumed.claimId, second.claimId);
  assert.equal(resumed.attempt, 2);
  assert.ok(resumed.leaseUntil > Date.now());
  await assert.rejects(send("ack", "board", receipt(second)), /409.*stale_delivery/);
  assert.equal((await send("ack", "board", receipt(resumed))).acknowledgedThrough, second.event.seq);
  assert.equal((await send("claim", "review")).event.id, review.event.id);
});

test("失败退避期间不得跳过队首，三次失败转死信且其他订阅仍可消费", async () => {
  const { send, path } = await workflow();
  await send("subscribe", "board");
  await send("subscribe", "audit");
  const first = await send("claim", "board");
  let grant = first;
  for (const attempt of [1, 2]) {
    const startTime = Date.now();
    const retry = await send("fail", "board", receipt(grant));
    assert.equal(retry.status, "deferred");
    assert.equal(retry.reason, "consumer_failed");
    assert.ok(retry.retryAt >= startTime + 500 * attempt);
    assert.equal((await send("claim", "board")).status, "deferred");
    await assert.rejects(send("fail", "board", receipt(grant)), /409.*stale_delivery/);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, retry.retryAt - Date.now()) + 10));
    grant = await send("claim", "board");
    assert.equal(grant.event.id, first.event.id);
    assert.equal(grant.attempt, attempt + 1);
    assert.notEqual(grant.claimId, first.claimId);
  }
  const dead = await send("fail", "board", receipt(grant));
  assert.equal(dead.status, "dead");
  assert.equal(dead.reason, "consumer_failed");
  assert.equal(dead.acknowledgedThrough, 0);
  assert.equal(dead.retryAt, undefined);
  assert.equal((await send("subscribe", "board")).status, "dead");
  assert.equal((await send("claim", "board")).status, "dead");
  assert.equal((await server.api(path)).subscriptions.find(item => item.consumer === "board").status, "dead");
  const audit = await send("claim", "audit");
  assert.equal(audit.event.id, first.event.id);
  assert.equal((await send("ack", "audit", receipt(audit))).acknowledgedThrough, first.event.seq);
});

test("死信仅允许按原事件和当前轮次人工重投，重投不会重复推进订阅或放行旧凭据", async () => {
  const { send } = await workflow();
  await send("subscribe", "board");
  const first = await send("claim", "board");
  let failed = await send("fail", "board", receipt(first));
  const original = { eventId: first.event.id, cycle: 1 };
  await assert.rejects(send("replay", "board", original), /409.*stale_delivery/);
  for (const attempt of [2, 3]) {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, failed.retryAt - Date.now()) + 10));
    const grant = await send("claim", "board");
    assert.equal(grant.attempt, attempt);
    failed = await send("fail", "board", receipt(grant));
  }
  assert.equal(failed.status, "dead");
  assert.equal(failed.cycle, 1);
  await assert.rejects(send("replay", "board", { ...original, cycle: 2 }), /409.*stale_delivery/);
  const reopened = await send("replay", "board", original);
  assert.equal(reopened.status, "pending");
  assert.equal(reopened.cycle, 2);
  assert.equal(reopened.acknowledgedThrough, 0);
  await assert.rejects(send("replay", "board", original), /409.*stale_delivery/);
  const grant = await send("claim", "board");
  assert.equal(grant.event.id, first.event.id);
  assert.equal(grant.attempt, 1);
  assert.notEqual(grant.claimId, first.claimId);
  await assert.rejects(send("ack", "board", receipt(first)), /409.*stale_delivery/);
  const acked = await send("ack", "board", receipt(grant));
  assert.equal(acked.acknowledgedThrough, first.event.seq);
  assert.equal(acked.cycle, 1);
});

test("每个任务独立限制订阅上限，超量明确拒收并保留原有消费者的待投递记录", async () => {
  const { path, send } = await workflow();
  for (let i = 0; i < 32; i++) await send("subscribe", "c" + i);
  const first = await send("claim", "c0");
  await assert.rejects(send("subscribe", "overflow"), /429.*consumer_limit/);
  assert.equal((await server.api(path)).subscriptions.length, 32);
  assert.equal((await send("subscribe", "c0")).status, "processing");
  assert.equal((await send("ack", "c0", receipt(first))).acknowledgedThrough, first.event.seq);
  assert.equal((await send("claim", "c31")).event.id, first.event.id);
  const other = await workflow();
  assert.equal((await other.send("subscribe", "overflow")).status, "pending");
});

test("无效投递命令与越界来源均不能登记订阅、领取或推进游标", async () => {
  const { send, path } = await workflow();
  for (const consumer of ["", " ", "a".repeat(65), "../agent", "key=value"]) {
    await assert.rejects(send("subscribe", consumer), /400.*invalid_delivery/);
  }
  await assert.rejects(send("publish", "new"), /400.*invalid_delivery/);
  await assert.rejects(send("claim", "new"), /404.*consumer_not_found/);
  await assert.rejects(send("ack", "new", { eventId: "error", claimId: "" }), /400.*invalid_delivery/);
  await assert.rejects(server.api(path, null, "POST"), /400/);
  await assert.rejects(server.api("runtime/tasks/missing/deliveries"), /404.*runtime_not_found/);
  const res = await fetch(server.url + "/api/" + path, {
    method: "POST", headers: { Origin: "https://untrusted.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "subscribe", consumer: "foreign" }), signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 403);
  assert.deepEqual((await server.api(path)).subscriptions, []);
});

async function readCheckpoints(taskId: string, through: number) {
  const res = await fetch(server.url + "/api/tasks/" + taskId + "/events?afterSeq=0", {
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(res.status, 200);
  assert.ok(res.body);
  const stream = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  try {
    while (!text.includes("id: " + through + "\n") || !text.endsWith("\n\n")) {
      const chunk = await stream.read();
      if (chunk.done) break;
      text += chunk.value;
    }
    return text.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
      .filter(event => event.type === "runtime_checkpoint");
  } finally {
    await stream.cancel();
  }
}

test("忙时追加的事件按检查点因果链补齐，顺序身份和进展与 SSE 一致且不投递任务正文", async () => {
  const { task, send } = await workflow();
  await send("subscribe", "board");
  let grant = await send("claim", "board");
  const { task: changed } = await server.api("tasks/" + task.id, { name: "内部材料标题" }, "PATCH");
  assert.ok(changed.runtime.version > task.runtime.version);
  const expected = await readCheckpoints(task.id, changed.lastEventSeq);
  assert.equal(expected.length, changed.runtime.version);
  for (const [i, entry] of expected.entries()) {
    const { id, taskId, type, seq, occurredAt, data } = entry;
    const { agentId, goalId, workflowId, runId, generation, version, desired, actual } = data;
    assert.deepEqual(grant.event, {
      id, taskId, type, seq, occurredAt, source: data.business, target: "board",
      agentId, goalId, workflowId, runId, generation, version, desired, actual,
      correlationId: workflowId, rootEventId: expected[0].id, causeEventId: expected[i - 1]?.id ?? null, hop: 0,
    });
    assert.doesNotMatch(JSON.stringify(grant), /内部材料标题|此消息|sessionId|\.json|cwd|pendingApprovalIds/);
    await send("ack", "board", receipt(grant));
    grant = await send("claim", "board");
  }
  assert.equal(grant.status, "idle");
  assert.equal(grant.event, undefined);
  assert.equal(grant.acknowledgedThrough, expected.at(-1).seq);
  const { task: saved } = await server.api("tasks/" + task.id);
  assert.deepEqual(saved.runtime, changed.runtime);
});
