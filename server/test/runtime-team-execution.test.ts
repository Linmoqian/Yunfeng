// 从正式派工到交接、实测材料、独立审查和接收，使用真实团队节点和 Server。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { teamLab } from "./runtime-team-lab.js";

const checksum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

async function accepted(t: TestContext) {
  const flow = await teamLab(t);
  const task = await flow.create("verify");
  const taskId = task.id;
  const proposal = {
    taskId, action: "propose" as const, requestId: crypto.randomUUID(), purpose: "核验字节",
    cost: 1, requirement: "计算材料摘要", reviewerId: flow.reviewer.id, expiresAt: Date.now() + 120_000,
    materials: [{ name: "sample.txt", text: "abc" }, { name: "table.txt", text: "甲\n乙\n" }],
  };
  await flow.owner.member.teamTask(flow.url(), proposal);
  const accepted = await flow.worker.member.teamTask(flow.url(), { taskId, action: "accept", requestId: crypto.randomUUID() });
  const { id: executionId, generation } = accepted.assignment.execution;
  const intent = () => ({ taskId, executionId, generation, requestId: crypto.randomUUID() });
  return { ...flow, taskId, intent };
}

test("获准成员在隔离副本实际核验材料，拒绝伪传结果和旧代次，硬重启后复用原回执", async t => {
  const flow = await accepted(t);
  const execute = { action: "execute" as const, ...flow.intent() };
  const run = (request: typeof execute) => flow.worker.member.teamTask(flow.url(), request);
  await assert.rejects(flow.owner.member.teamTask(flow.url(), execute), /team_forbidden/);
  await assert.rejects(run({ ...execute, generation: 0 }), /team_conflict/);
  await assert.rejects(run({ ...execute, output: "伪造" } as typeof execute), /team_invalid_action/);
  const first = await run(execute);
  assert.equal(first.assignment.status, "executed");
  const result = first.assignment.execution.result;
  assert.equal(result.capability, "material.sha256");
  assert.deepEqual(result.files[0], { id: checksum, sha256: checksum, bytes: 3, lines: 1 });
  assert.equal(result.files[1].bytes, 8);
  assert.equal(result.files[1].lines, 2);
  assert.equal(JSON.stringify(result).includes("甲"), false);
  await flow.restart();
  const again = await run(execute);
  assert.equal(again.duplicate, true);
  assert.deepEqual(again.receipt, first.receipt);
  assert.deepEqual(again.assignment.execution.result, result);
  const { task } = await flow.api("tasks/" + flow.taskId);
  assert.equal(task.assignment.status, "executed");
  assert.equal(task.status, "waiting_input");
});

async function delivered(t: TestContext) {
  const flow = await accepted(t);
  await flow.worker.member.teamTask(flow.url(), { action: "execute", ...flow.intent() });
  await flow.worker.member.teamTask(flow.url(), { action: "deliver", ...flow.intent() });
  return flow;
}

test("交付者不能自审，独立驳回须给证据缺口，接收者不能跳过否决", async t => {
  const flow = await delivered(t);
  const deny = { action: "review" as const, ...flow.intent(), decision: "reject" as const, evidence: "缺少原始行数依据" };
  await assert.rejects(flow.worker.member.teamTask(flow.url(), { ...deny, decision: "approve" }), /team_forbidden/);
  await assert.rejects(flow.owner.member.teamTask(flow.url(), { ...deny, decision: "approve" }), /team_forbidden/);
  await assert.rejects(flow.reviewer.member.teamTask(flow.url(), { ...deny, evidence: "" }), /team_invalid_action/);
  const dismissed = await flow.reviewer.member.teamTask(flow.url(), deny);
  assert.equal(dismissed.assignment.status, "disputed");
  assert.equal(dismissed.receipt.evidence, deny.evidence);
  await assert.rejects(flow.owner.member.teamTask(flow.url(), { action: "receive", ...flow.intent() }), /team_conflict/);
  const { task } = await flow.api("tasks/" + flow.taskId);
  assert.equal(task.status, "waiting_input");
  assert.equal(task.assignment.execution.result.files[0].sha256, checksum);
});

test("独立核验和管理者接收后才更新权威看板，能力目录只展示本人的验收证明", async t => {
  const flow = await delivered(t);
  const query = { action: "directory" as const, capability: "material.sha256" };
  const directory = () => flow.owner.member.teamTask(flow.url(), query);
  assert.deepEqual((await directory()).members, []);
  const review = { action: "review" as const, ...flow.intent(), decision: "approve" as const, evidence: "receipt.checksum" };
  await flow.reviewer.member.teamTask(flow.url(), review);
  assert.deepEqual((await directory()).members, []);
  const receipt = await flow.owner.member.teamTask(flow.url(), { action: "receive", ...flow.intent() });
  const { task } = await flow.api("tasks/" + flow.taskId);
  assert.equal(task.status, "completed");
  assert.equal(task.runtime.actual, "completed");
  assert.equal(task.assignment.status, "completed");
  await flow.worker.member.reportStatus("idle");
  const { members } = await directory();
  assert.equal(members.length, 1);
  assert.equal(members[0].memberId, flow.worker.id);
  assert.equal(members[0].available, true);
  assert.deepEqual(members[0].declared, []);
  assert.deepEqual(members[0].verified, [
    { capability: query.capability, verifiedAt: receipt.receipt.at, receipt: receipt.receipt.id },
  ]);
  assert.deepEqual((await flow.reviewer.member.teamTask(flow.url(), query)).members, []);
});

test("分歧议题记录参与范围、材料和双方证据，管理者结论仍须独立复核", async t => {
  const flow = await delivered(t);
  await flow.reviewer.member.teamTask(flow.url(),
    { action: "review", ...flow.intent(), decision: "reject", evidence: "receipt.missing" });
  const deadline = Date.now() + 30_000;
  const request = { action: "openIssue" as const, ...flow.intent(), topic: "核验字节口径", materialIds: [checksum], deadline };
  const open = await flow.owner.member.teamTask(flow.url(), request);
  const issueId = open.receipt.id;
  const outsider = await flow.node.register("旁听者", "editor");
  const note = { action: "comment" as const, ...flow.intent(), issueId, position: "保留意见", evidence: "receipt.rule" };
  await assert.rejects(outsider.member.teamTask(flow.url(), note), /team_forbidden/);
  await flow.reviewer.member.teamTask(flow.url(), note);
  await flow.worker.member.teamTask(flow.url(),
    { ...note, ...flow.intent(), position: "采用原始字节", evidence: "receipt.raw" });
  const close = { action: "conclude" as const, ...flow.intent(), issueId, conclusion: "按原始字节重新复核",
    responsibleId: flow.reviewer.id, deadline };
  const decided = await flow.owner.member.teamTask(flow.url(), close);
  const issue = decided.assignment.issue;
  assert.deepEqual(issue.materialIds, [checksum]);
  assert.equal(issue.responsibleId, flow.reviewer.id);
  assert.equal(issue.deadline, deadline);
  assert.equal(issue.conclusion, close.conclusion);
  assert.deepEqual(issue.notes.map((n: { evidence: string }) => n.evidence), ["receipt.rule", "receipt.raw"]);
  await assert.rejects(flow.owner.member.teamTask(flow.url(), { action: "receive", ...flow.intent() }), /team_conflict/);
  const reviewed = await flow.reviewer.member.teamTask(flow.url(),
    { action: "review", ...flow.intent(), decision: "approve", evidence: "receipt.retested" });
  assert.equal(reviewed.assignment.status, "approved");
});

test("全局紧停后已取得派工的正式成员也不能继续执行", async t => {
  const flow = await accepted(t);
  await flow.api("runtime/control", { action: "emergency", scope: "global" });
  const execute = { action: "execute" as const, ...flow.intent() };
  await assert.rejects(flow.worker.member.teamTask(flow.url(), execute), /control_held/);
  const task = (await flow.api("tasks/" + flow.taskId)).task;
  assert.equal(task.assignment.execution.result, undefined);
});

test("未授权材料时仅核对原始指派，标题变化不影响摘要也不授予文件核验能力", async t => {
  const f = await teamLab(t);
  const { id: taskId, assignment } = await f.create("brief-only");
  const change = () => ({ taskId, requestId: crypto.randomUUID() });
  await f.owner.member.teamTask(f.url(), { ...change(), action: "propose", purpose: "确认交接",
    cost: 1, requirement: "核对原诉求", expiresAt: Date.now() + 60_000 });
  const accepted = await f.worker.member.teamTask(f.url(), { ...change(), action: "accept" });
  const { id: executionId, generation } = accepted.assignment.execution!;
  const step = () => ({ ...change(), executionId, generation });
  await f.api("tasks/" + taskId, { name: "修改了标题" }, "PATCH");
  const measured = await f.worker.member.teamTask(f.url(), { ...step(), action: "execute" });
  const sha256 = createHash("sha256").update(assignment.message).digest("hex");
  assert.deepEqual(measured.assignment.execution?.result, {
    capability: "assignment.sha256", files: [{ id: sha256, sha256, bytes: Buffer.byteLength(assignment.message), lines: 1 }],
  });
  await f.worker.member.teamTask(f.url(), { ...step(), action: "deliver" });
  const done = await f.owner.member.teamTask(f.url(), { ...step(), action: "receive" });
  assert.equal(done.assignment.status, "completed");
  const { members } = await f.owner.member.teamTask(f.url(), { action: "directory", capability: "material.sha256" });
  assert.deepEqual(members, []);
});

test("同一执行者的材料与指派核验分别保留最近的已收证明", async t => {
  const f = await teamLab(t);
  async function verify(id: string, materials: { name: string; text: string }[]) {
    const { id: taskId } = await f.create(id);
    const change = () => ({ taskId, requestId: crypto.randomUUID() });
    await f.owner.member.teamTask(f.url(), { ...change(), action: "propose", purpose: "核对", materials,
      cost: 1, requirement: "确认摘要", expiresAt: Date.now() + 60_000 });
    const accepted = await f.worker.member.teamTask(f.url(), { ...change(), action: "accept" });
    const { id: executionId, generation } = accepted.assignment.execution!;
    const step = () => ({ ...change(), executionId, generation });
    await f.worker.member.teamTask(f.url(), { ...step(), action: "execute" });
    await f.worker.member.teamTask(f.url(), { ...step(), action: "deliver" });
    const { receipt } = await f.owner.member.teamTask(f.url(), { ...step(), action: "receive" });
    return receipt.id;
  }
  const first = await verify("a", [{ name: "a.txt", text: "a" }]);
  await verify("b", []);
  const latest = await verify("c", []);
  const { members } = await f.owner.member.teamTask(f.url(), { action: "directory", capability: "material.sha256" });
  assert.equal(members.length, 1);
  assert.deepEqual(members[0].verified.map(x => x.receipt).sort(), [first, latest].sort());
});

test("受派人可在执行前发起异步会议，意见归属已有参与者且记录结论不代替执行", async t => {
  const f = await accepted(t);
  const deadline = Date.now() + 60_000;
  const open = { action: "openIssue" as const, ...f.intent(), deadline, topic: "本次核对范围", materialIds: [checksum] };
  const meeting = await f.worker.member.teamTask(f.url(), open);
  const issue = meeting.assignment.issue!;
  assert.equal(issue.kind, "meeting");
  assert.deepEqual(issue.participants, [f.owner.id, f.worker.id, f.reviewer.id]);
  assert.equal(meeting.assignment.status, "accepted");
  const execute = () => f.worker.member.teamTask(f.url(), { action: "execute", ...f.intent() });
  await assert.rejects(execute(), /team_conflict/);
  const close = { action: "conclude" as const, ...f.intent(), issueId: issue.id, conclusion: "核对全部材料",
    responsibleId: f.worker.id, deadline };
  await assert.rejects(f.owner.member.teamTask(f.url(), close), /team_conflict/);
  await f.worker.member.teamTask(f.url(), { action: "comment", ...f.intent(), issueId: issue.id, position: "逐一确认",
    evidence: checksum });
  const result = await f.owner.member.teamTask(f.url(), close);
  assert.equal(result.assignment.status, "accepted");
  assert.equal(result.assignment.execution?.result, undefined);
  assert.equal(result.assignment.issue?.responsibleId, f.worker.id);
  assert.equal(result.assignment.issue?.deadline, deadline);
  assert.equal((await execute()).assignment.status, "executed");
});

test("独立复核再次驳回仍可补证，保留旧轮资料且新轮不得沿用旧意见", async t => {
  const f = await delivered(t);
  const reject = () => f.reviewer.member.teamTask(f.url(), {
    action: "review", ...f.intent(), decision: "reject", evidence: "缺少格式核验",
  });
  const deadline = Date.now() + 60_000;
  const open = () => f.owner.member.teamTask(f.url(), {
    action: "openIssue", ...f.intent(), deadline, topic: "补充验证格式", materialIds: [checksum],
  });
  const close = (issueId: string) => f.owner.member.teamTask(f.url(), {
    action: "conclude", ...f.intent(), issueId, conclusion: "按文本格式重审", responsibleId: f.reviewer.id, deadline,
  });
  await reject();
  const first = (await open()).assignment.issue!;
  const add = (actor: typeof f.worker, issueId: string) => actor.member.teamTask(f.url(),
    { action: "comment", ...f.intent(), issueId, position: "原始文本", evidence: checksum });
  await add(f.worker, first.id);
  await add(f.reviewer, first.id);
  const done = (await close(first.id)).assignment.issue;
  await reject();
  const next = (await open()).assignment;
  assert.notEqual(next.issue?.id, first.id);
  assert.deepEqual(next.previousIssues, [done]);
  assert.equal(next.issue?.kind, "dispute");
  await assert.rejects(add(f.worker, first.id), /team_conflict/);
  await assert.rejects(close(next.issue!.id), /team_conflict/);
  await assert.rejects(f.owner.member.teamTask(f.url(), { ...f.intent(), action: "receive" }), /team_conflict/);
});

test("悬而未决的分歧可上报原管理者，锁定旧轮意见且不能绕过独立复核", async t => {
  const f = await delivered(t);
  await f.reviewer.member.teamTask(f.url(), { ...f.intent(), action: "review", decision: "reject", evidence: "计数矛盾" });
  const open = () => f.owner.member.teamTask(f.url(), { ...f.intent(), action: "openIssue", topic: "确认口径",
    materialIds: [checksum], deadline: Date.now() + 30_000 });
  const issueId = (await open()).receipt.id;
  const escalate = { ...f.intent(), action: "escalate" as const, issueId, reason: "需要授权管理者协调" };
  const { assignment, receipt } = await f.worker.member.teamTask(f.url(), escalate);
  assert.deepEqual(assignment.issue?.escalation, {
    reason: escalate.reason, by: f.worker.id, to: f.owner.id, at: receipt.at,
  });
  assert.equal(assignment.status, "disputed");
  await assert.rejects(f.reviewer.member.teamTask(f.url(), { ...f.intent(), action: "comment", issueId,
    position: "附议", evidence: "确认" }), /team_conflict/);
  await assert.rejects(f.owner.member.teamTask(f.url(), { ...f.intent(), action: "receive" }), /team_conflict/);
  const next = await open();
  assert.deepEqual(next.assignment.previousIssues?.[0], assignment.issue);
  assert.equal(next.assignment.status, "disputed");
});

test("交接必须封存原会议，新一代可重新开会且旧交付只补事实", async t => {
  const f = await accepted(t);
  await f.worker.member.teamTask(f.url(), { ...f.intent(), action: "execute" });
  const meeting = { ...f.intent(), action: "openIssue" as const, topic: "复核口径",
    materialIds: [checksum], deadline: Date.now() + 30_000 };
  await f.worker.member.teamTask(f.url(), meeting);
  const next = await f.node.register("接手人", "contributor", f.owner.id);
  const moved = await f.owner.member.teamTask(f.url(), { ...f.intent(), action: "handoff", nextMemberId: next.id, reason: "原执行者离线" });
  assert.equal(moved.assignment.previousIssues?.[0].supersededBy, moved.receipt.id);
  assert.equal(moved.assignment.issue, undefined);
  await next.member.teamTask(f.url(), { action: "accept", taskId: f.taskId, requestId: crypto.randomUUID(), revision: moved.receipt.id });
  const fresh = () => ({ ...f.intent(), generation: 2 });
  await next.member.teamTask(f.url(), { ...fresh(), action: "execute" });
  const opened = await next.member.teamTask(f.url(), { ...meeting, ...fresh() });
  const late = await f.worker.member.teamTask(f.url(), { ...f.intent(), action: "deliver" });
  assert.equal(late.receipt.late, true);
  const { task } = await f.api("tasks/" + f.taskId);
  assert.deepEqual(task.assignment.issue, opened.assignment.issue);
  assert.equal(task.assignment.status, "executed");
});
