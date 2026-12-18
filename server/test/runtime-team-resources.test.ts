// 本机团队逻辑资源的共享读取、独占写入、基线冲突和接管权限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { teamLab } from "./runtime-team-lab.js";

type Flow = Awaited<ReturnType<typeof teamLab>>;
async function offer(flow: Flow, id: string, mode: "read" | "write", isolated = false) {
  const { id: taskId } = await flow.create(id);
  const request = {
    taskId, action: "propose" as const, requestId: crypto.randomUUID(), purpose: "复核项目基线",
    cost: 2, requirement: "交付摘要", expiresAt: Date.now() + 120_000,
    resource: { key: "baseline", mode, isolated }, materials: [{ name: "baseline.txt", text: id }],
  };
  await flow.owner.member.teamTask(flow.url(), request);
  const change = () => ({ taskId, requestId: crypto.randomUUID() });
  const accept = () => flow.worker.member.teamTask(flow.url(), { action: "accept", ...change() });
  return { taskId, change, accept };
}

test("同项目资源允许共享读，写入必须等待全部读取者释放", async t => {
  const flow = await teamLab(t);
  const a = await offer(flow, "a", "read"), b = await offer(flow, "b", "read");
  const writer = await offer(flow, "w", "write");
  await Promise.all([a.accept(), b.accept()]);
  await assert.rejects(writer.accept(), /team_resource_busy/);
  const release = (task: typeof a) => flow.owner.member.teamTask(flow.url(),
    { action: "cancel", ...task.change(), reason: "释放已分配资源" });
  await release(a);
  await assert.rejects(writer.accept(), /team_resource_busy/);
  await release(b);
  const claimed = await writer.accept();
  assert.equal(claimed.assignment.status, "accepted");
  await assert.rejects((await offer(flow, "late-reader", "read")).accept(), /team_resource_busy/);
});

test("隔离写入允许并行核验，合并时基线变化保留双方结果而不覆盖", async t => {
  const flow = await teamLab(t);
  const master = await offer(flow, "master", "write");
  const branch = await offer(flow, "branch", "write", true);
  const finish = async (entry: typeof master) => {
    const { assignment } = await entry.accept();
    const { id: executionId, generation } = assignment.execution;
    const change = () => ({ ...entry.change(), generation, executionId });
    await flow.worker.member.teamTask(flow.url(), { action: "execute", ...change() });
    await flow.worker.member.teamTask(flow.url(), { action: "deliver", ...change() });
    return () => flow.owner.member.teamTask(flow.url(), { action: "receive", ...change() });
  };
  const [merge, integrate] = await Promise.all([finish(master), finish(branch)]);
  await assert.rejects(integrate(), /team_resource_busy/);
  const accepted = await merge();
  await assert.rejects(integrate(), /team_merge_conflict/);
  const { task } = await flow.api("tasks/" + branch.taskId);
  assert.equal(task.assignment.status, "delivered");
  assert.notEqual(task.assignment.execution.result.files[0].sha256, accepted.assignment.execution.result.files[0].sha256);
  assert.equal((await flow.api("tasks/" + master.taskId)).task.status, "completed");
});

test("接管必须本人再接受并递增代次，旧执行者只能补交原代事实", async t => {
  const flow = await teamLab(t);
  const job = await offer(flow, "handoff", "write");
  const { assignment } = await job.accept();
  const { id: executionId, generation } = assignment.execution;
  const old = () => ({ ...job.change(), executionId, generation });
  const original = await flow.worker.member.teamTask(flow.url(), { action: "execute", ...old() });
  const target = await flow.node.register("接手人", "contributor", flow.owner.id);
  const offerNext = { action: "handoff" as const, ...old(), nextMemberId: target.id, reason: "原执行者断线" };
  const transfer = await flow.owner.member.teamTask(flow.url(), offerNext);
  assert.equal(transfer.assignment.status, "proposed");
  const fresh = () => ({ ...job.change(), executionId, generation: generation + 1 });
  await assert.rejects(target.member.teamTask(flow.url(), { action: "execute", ...fresh() }), /team_conflict/);
  const changed = await target.member.teamTask(flow.url(),
    { action: "accept", ...job.change(), revision: transfer.receipt.id });
  assert.equal(changed.assignment.execution.ownerId, target.id);
  assert.equal(changed.assignment.execution.generation, 2);
  assert.equal(changed.assignment.execution.id, executionId);
  assert.equal(changed.assignment.execution.result, undefined);
  const ref = assignment.proposal.materials[0].id;
  await assert.rejects(flow.worker.member.teamTask(flow.url(),
    { action: "material", taskId: job.taskId, materialId: ref }), /team_forbidden/);
  const { task } = await flow.api("tasks/" + job.taskId);
  assert.equal(task.assignment.status, "accepted");
  assert.equal(task.assignment.execution.ownerId, target.id);
  assert.deepEqual(task.assignment.history[0].result, original.assignment.execution.result);
  const measured = await target.member.teamTask(flow.url(), { action: "execute", ...fresh() });
  assert.equal(measured.assignment.status, "executed");
  await target.member.teamTask(flow.url(), { action: "deliver", ...fresh() });
  const received = await flow.owner.member.teamTask(flow.url(), { action: "receive", ...fresh() });
  const late = await flow.worker.member.teamTask(flow.url(), { action: "deliver", ...old() });
  assert.equal(late.receipt.late, true);
  const replay = await flow.worker.member.teamTask(flow.url(), { action: "deliver", ...old() });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.receipt.id, late.receipt.id);
  const list = await flow.owner.member.teamTask(flow.url(), { action: "directory", capability: "material.sha256" });
  assert.equal(list.members[0]?.memberId, target.id);
  assert.equal(list.members[0]?.verified[0]?.receipt, received.receipt.id);
});

test("停用后收回原委派只允许原发起者，接管后仍要新成员确认并保持独占", async t => {
  const f = await teamLab(t);
  const held = await offer(f, "disabled", "write");
  const { assignment } = await held.accept();
  const { id: executionId, generation } = assignment.execution;
  const target = await f.node.register("接替", "contributor", f.owner.id);
  const outside = await f.node.register("外部", "editor");
  const next = { action: "handoff" as const, ...held.change(), executionId, generation, nextMemberId: target.id, reason: "原执行者停用" };
  const disable = (member: typeof target) => f.node.admin({
    action: "member", member: { id: member.id, profile: { ...member.profile, enabled: false } },
  });
  await disable(f.worker);
  await assert.rejects(outside.member.teamTask(f.url(), next), /team_forbidden/);
  await assert.rejects(f.owner.member.teamTask(f.url(), {
    action: "material", taskId: held.taskId, materialId: assignment.proposal.materials[0].id,
  }), /team_forbidden/);
  const moved = await f.owner.member.teamTask(f.url(), next);
  assert.equal(moved.assignment.status, "proposed");
  const accept = await target.member.teamTask(f.url(), { action: "accept", ...held.change(), revision: moved.receipt.id });
  assert.equal(accept.assignment.execution?.generation, generation + 1);
  assert.equal(accept.assignment.execution?.id, executionId);
  await disable(target);
  const cancelled = await f.owner.member.teamTask(f.url(), { action: "cancel", ...held.change(), reason: "已收回" });
  assert.equal(cancelled.assignment.status, "cancelled");
  assert.equal((await f.api("tasks/" + held.taskId)).task.status, "archived");
});
