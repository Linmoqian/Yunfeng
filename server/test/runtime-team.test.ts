// 用真实成员身份和隔离 Server 验收正式指派、材料授权和交付。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { teamLab } from "./runtime-team-lab.js";

test("未核实的身份和调用方指定的宿主不能读取能力目录或接受指派", async t => {
  const flow = await teamLab(t);
  const task = await flow.create("pending");
  for (const action of ["directory", "accept"]) {
    const request = { action, taskId: task.id, memberId: flow.worker.id, nodeId: flow.node.nodeId };
    const body = { permit: "0".repeat(64), request };
    await assert.rejects(flow.api("runtime/team", body), /403 .*team_identity_required/);
    await assert.rejects(flow.api("runtime/team", { ...body, address: flow.node.address }), /403 .*team_identity_required/);
  }
  const { task: after } = await flow.api("tasks/" + task.id);
  assert.equal(after.assignment.status, "pending");
  assert.equal(after.runtime.version, task.runtime.version);
});

test("真实成员按直属可见范围做能力匹配，区分声明、验证和当前可用性", async t => {
  const flow = await teamLab(t);
  const { owner, worker, node } = flow;
  const other = await node.register("独立成员", "editor");
  const id = crypto.randomUUID();
  const profile = { ...worker.profile, kind: "agent", name: "统计员",
    assistant: { model: "private-model", provider: "local", skills: ["统计复核"] } };
  await node.admin({ action: "member", member: { id, profile } });
  await node.admin({ action: "relation", relation: { memberId: id, parentId: owner.id } });
  const lookup = (member: typeof owner.member) => member.teamTask(flow.url(), { action: "directory", capability: "统计复核" });
  const before = await lookup(owner.member);
  assert.equal(before.members.length, 1);
  assert.equal(before.members[0].memberId, id);
  assert.equal(before.members[0].available, false);
  assert.deepEqual(before.members[0].declared, ["统计复核"]);
  assert.deepEqual(before.members[0].verified, []);
  assert.equal(JSON.stringify(before).includes("private-model"), false);
  assert.deepEqual((await lookup(other.member)).members, []);
  assert.deepEqual((await lookup(worker.member)).members, []);
  assert.equal((await worker.member.teamTask(flow.url(), { action: "directory" })).members.length, 1);
});

type Flow = Awaited<ReturnType<typeof teamLab>>;

function proposal(flow: Flow, taskId: string) {
  return {
    taskId, action: "propose" as const, requestId: crypto.randomUUID(), purpose: "复核材料",
    cost: 2, requirement: "交付材料摘要", reviewerId: flow.reviewer.id, expiresAt: Date.now() + 60_000,
  };
}

test("正式提议只允许直属管理者发起，越权与重投均不能改写权威任务", async t => {
  const flow = await teamLab(t);
  const task = await flow.create("proposal");
  const request = proposal(flow, task.id);
  const outsider = await flow.node.register("另一部门", "editor");
  for (const actor of [flow.worker, outsider]) {
    await assert.rejects(actor.member.teamTask(flow.url(), request), /team_forbidden/);
  }
  const reply = await flow.owner.member.teamTask(flow.url(), request);
  assert.equal(reply.assignment.status, "proposed");
  assert.equal(reply.assignment.proposal.managerId, flow.owner.id);
  const before = (await flow.api("tasks/" + task.id)).task;
  const again = await flow.owner.member.teamTask(flow.url(), request);
  assert.equal(again.duplicate, true);
  assert.equal(again.receipt.id, reply.receipt.id);
  await assert.rejects(flow.owner.member.teamTask(flow.url(), { ...request, cost: 10 }), /team_conflict/);
  const { task: after } = await flow.api("tasks/" + task.id);
  assert.equal(after.runtime.version, before.runtime.version);
  assert.equal(after.assignment.status, "proposed");
  assert.equal(after.status, "waiting_input");
  assert.equal(after.assignment.proposal.cost, 2);
  assert.equal(after.assignment.execution, undefined);
});

test("仅目标成员本人能接受正式提案，并发重复确认只产生一个执行身份", async t => {
  const flow = await teamLab(t);
  const task = await flow.create("confirmed");
  const accept = { action: "accept" as const, taskId: task.id, requestId: crypto.randomUUID() };
  const submit = (member: typeof flow.worker) => member.member.teamTask(flow.url(), accept);
  await assert.rejects(submit(flow.worker), /team_conflict/);
  await flow.owner.member.teamTask(flow.url(), proposal(flow, task.id));
  for (const user of [flow.owner, flow.reviewer]) await assert.rejects(submit(user), /team_forbidden/);
  const [left, right] = await Promise.all([submit(flow.worker), submit(flow.worker)]);
  assert.notEqual(left.duplicate, right.duplicate);
  assert.equal(left.receipt.id, right.receipt.id);
  assert.ok(left.assignment.execution.id);
  assert.equal(left.assignment.execution.id, right.assignment.execution.id);
  assert.equal(left.assignment.execution.ownerId, flow.worker.id);
  assert.equal(left.assignment.execution.generation, 1);
  assert.equal(left.assignment.status, "accepted");
  await assert.rejects(flow.worker.member.teamTask(flow.url(), { ...accept, requestId: crypto.randomUUID() }), /team_conflict/);
  const { task: saved } = await flow.api("tasks/" + task.id);
  assert.equal(saved.assignment.receipts.length, 2);
  assert.equal(saved.assignment.status, "accepted");
  assert.equal(saved.status, "waiting_input");
});

async function replay(url: string, marker: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  assert.equal(res.status, 200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let frames = "";
  try {
    while (!frames.includes(marker) || !frames.endsWith("\n\n")) {
      const { done, value } = await reader.read();
      if (done) break;
      frames += value;
    }
    assert.ok(frames.includes(marker));
    return frames;
  } finally {
    await reader.cancel();
  }
}

test("材料正文仅向获准成员开放，普通任务快照和事件不泄露，短期任务到期即收回", async t => {
  const flow = await teamLab(t);
  const task = await flow.create("temporary");
  const materials = [{ name: "records.txt", text: "sensitive-data-947" }];
  const offer = { ...proposal(flow, task.id), materials, expiresAt: Date.now() + 2500 };
  const placed = await flow.owner.member.teamTask(flow.url(), offer);
  const ref = placed.assignment.proposal.materials?.[0];
  assert.ok(ref?.id);
  assert.equal(JSON.stringify(placed).includes(materials[0].text), false);
  const get = (actor: typeof flow.worker) => actor.member.teamTask(flow.url(),
    { action: "material", taskId: task.id, materialId: ref.id });
  await assert.rejects(get(flow.worker), /team_forbidden/);
  await flow.worker.member.teamTask(flow.url(), { action: "accept", taskId: task.id, requestId: crypto.randomUUID() });
  assert.equal((await get(flow.worker)).text, materials[0].text);
  const outsider = await flow.node.register("非参与成员", "contributor", flow.owner.id);
  await assert.rejects(get(outsider), /team_forbidden/);
  const { task: latest } = await flow.api("tasks/" + task.id);
  assert.equal(JSON.stringify(latest).includes(materials[0].text), false);
  assert.equal(JSON.stringify(await flow.api("tasks")).includes(materials[0].text), false);
  await new Promise(resolve => setTimeout(resolve, Math.max(1, offer.expiresAt - Date.now() + 30)));
  await assert.rejects(get(flow.worker), /team_expired/);
  const root = flow.url() + "/api/tasks/";
  const snapshot = await replay(root + "events", "task_snapshot");
  const events = await replay(root + task.id + "/events?afterSeq=0", "id: " + latest.lastEventSeq + "\n");
  assert.ok(snapshot.includes(task.id) && events.includes("runtime_checkpoint"));
  assert.equal((snapshot + events).includes(materials[0].text), false);
});

test("本人可以协商缩减成本，管理者确认前不得执行，旧条件不能代替新授权", async t => {
  const flow = await teamLab(t);
  const { id: taskId } = await flow.create("negotiation");
  await flow.owner.member.teamTask(flow.url(), proposal(flow, taskId));
  const change = () => ({ taskId, requestId: crypto.randomUUID() });
  const counter = { action: "negotiate" as const, ...change(), cost: 1, reason: "缩减到一次核验" };
  const other = await flow.worker.member.teamTask(flow.url(), counter);
  assert.equal(other.assignment.status, "negotiating");
  await assert.rejects(flow.worker.member.teamTask(flow.url(), { action: "accept", ...change() }), /team_conflict/);
  const accepted = await flow.owner.member.teamTask(flow.url(),
    { action: "confirm", ...change(), offerId: other.receipt.id });
  assert.equal(accepted.assignment.proposal.cost, 1);
  await assert.rejects(flow.worker.member.teamTask(flow.url(), { action: "accept", ...change() }), /team_conflict/);
  const answer = await flow.worker.member.teamTask(flow.url(),
    { action: "accept", ...change(), revision: accepted.receipt.id });
  assert.equal(answer.assignment.status, "accepted");
});

test("本机真实留言不能代替接受，成员拒绝委派后不能执行", async t => {
  const flow = await teamLab(t);
  const { id: taskId } = await flow.create("reject");
  await flow.owner.member.teamTask(flow.url(), proposal(flow, taskId));
  await flow.worker.member.sendMessage("看板留言：我来处理");
  const read = async () => (await flow.api("tasks/" + taskId)).task;
  assert.equal((await read()).assignment.status, "proposed");
  const answer = await flow.worker.member.teamTask(flow.url(),
    { action: "reject", taskId, reason: "缺少原始材料", requestId: crypto.randomUUID() });
  assert.equal(answer.assignment.status, "rejected");
  assert.equal(answer.receipt.evidence, "缺少原始材料");
  await assert.rejects(flow.worker.member.teamTask(flow.url(),
    { action: "accept", taskId, requestId: crypto.randomUUID() }), /team_conflict/);
  assert.equal((await read()).assignment.execution, undefined);
});

test("程序成员只匹配当前在线上报的能力，不披露资源目录和执行权限", async t => {
  const flow = await teamLab(t);
  const id = crypto.randomUUID();
  const profile = { ...flow.worker.profile, kind: "program", name: "核对程序" };
  await flow.node.admin({ action: "member", member: { id, profile } });
  await flow.node.admin({ action: "relation", relation: { memberId: id, parentId: flow.owner.id } });
  const { token } = await flow.node.admin({ action: "grant", id });
  const { memberTransport } = await import("../../team-service/sdk/src/index.ts");
  const program = memberTransport(flow.node.address, token);
  const lookup = () => flow.owner.member.teamTask(flow.url(), { action: "directory", capability: "report.read" });
  await program.call({ action: "publishProgram", catalog: {
    version: "1", capabilities: [{ id: "report.read", effect: "read", cancellable: false }],
    resources: [{ id: "sensitive-id", kind: "report", capabilities: ["report.read"] }],
  } });
  const rows = await lookup();
  assert.equal(rows.members.length, 1);
  assert.equal(rows.members[0].memberId, id);
  assert.equal(rows.members[0].available, true);
  assert.equal(JSON.stringify(rows).includes("sensitive-id"), false);
  await program.call({ action: "presence", status: "offline" });
  assert.deepEqual((await lookup()).members, []);
});
