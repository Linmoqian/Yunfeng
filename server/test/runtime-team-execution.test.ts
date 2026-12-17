// 从正式派工到交接、实测材料、独立审查和接收，使用真实团队节点和 Server。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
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
