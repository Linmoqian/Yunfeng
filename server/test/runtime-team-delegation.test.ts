// 层级委派沿用上级的成本、材料、代次和有效期，取消向已确认的子任务传播。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { teamLab } from "./runtime-team-lab.js";

async function chain(t: TestContext) {
  const flow = await teamLab(t);
  const lead = await flow.node.register("协调员", "editor", flow.owner.id);
  const child = await flow.node.register("复核员", "editor", lead.id);
  const root = await flow.create("root", lead.id);
  const submit = (taskId: string) => ({
    action: "propose" as const, taskId, requestId: crypto.randomUUID(), purpose: "复核基线",
    requirement: "核对材料", cost: 3, expiresAt: rootDeadline,
  });
  const rootDeadline = Date.now() + 90_000;
  const offer = await flow.owner.member.teamTask(flow.url(), {
    ...submit(root.id), delegation: { maxDepth: 1, maxTasks: 1 }, materials: [{ name: "data.txt", text: "records" }],
  });
  const accept = (taskId: string) => ({ action: "accept" as const, taskId, requestId: crypto.randomUUID() });
  await lead.member.teamTask(flow.url(), accept(root.id));
  const branch = await flow.create("child", child.id);
  const materialId = offer.assignment.proposal.materials[0].id;
  const request = { ...submit(branch.id), parentTaskId: root.id, materialIds: [materialId] };
  return { ...flow, lead, child, root, branch, submit, accept, request, materialId };
}

test("递归委派不能超出根任务的成本、时效、材料、层级和数量", async t => {
  const flow = await chain(t);
  const propose = (changes: object) => flow.lead.member.teamTask(flow.url(),
    { ...flow.request, ...changes, requestId: crypto.randomUUID() });
  for (const changes of [{ cost: 4 }, { expiresAt: flow.request.expiresAt + 1 },
    { materialIds: ["unknown"] }, { materials: [{ name: "extra", text: "越界" }] }]) {
    await assert.rejects(propose(changes), /team_forbidden/);
  }
  await propose({});
  await flow.child.member.teamTask(flow.url(), flow.accept(flow.branch.id));
  const loaded = await flow.child.member.teamTask(flow.url(),
    { action: "material", taskId: flow.branch.id, materialId: flow.materialId });
  assert.equal(loaded.text, "records");
  const extra = await flow.create("extra", flow.child.id);
  await assert.rejects(propose({ taskId: extra.id }), /team_forbidden/);
  const next = await flow.node.register("下一级", "contributor", flow.child.id);
  const deeper = await flow.create("deeper", next.id);
  await assert.rejects(flow.child.member.teamTask(flow.url(),
    { ...flow.submit(deeper.id), parentTaskId: flow.branch.id }), /team_forbidden/);
});

test("上级取消同步收回下级访问权，重启后仍保留已生成的证据和来源", async t => {
  const flow = await chain(t);
  await flow.lead.member.teamTask(flow.url(), flow.request);
  const taskId = flow.branch.id;
  const { assignment } = await flow.child.member.teamTask(flow.url(), flow.accept(taskId));
  const { id: executionId, generation } = assignment.execution!;
  const measured = await flow.child.member.teamTask(flow.url(),
    { action: "execute", taskId, executionId, generation, requestId: crypto.randomUUID() });
  const cancel = { action: "cancel" as const, taskId: flow.root.id, requestId: crypto.randomUUID(), reason: "撤销授权" };
  const stop = await flow.owner.member.teamTask(flow.url(), cancel);
  const state = (await flow.api("tasks/" + taskId)).task;
  assert.equal(state.assignment.status, "cancelled");
  assert.equal(state.status, "archived");
  assert.equal(state.assignment.receipts.at(-1).sourceReceipt, stop.receipt.id);
  await flow.restart();
  await assert.rejects(flow.child.member.teamTask(flow.url(),
    { action: "material", taskId, materialId: flow.materialId }), /team_forbidden/);
  await assert.rejects(flow.child.member.teamTask(flow.url(),
    { action: "deliver", taskId, executionId, generation, requestId: crypto.randomUUID() }), /team_forbidden/);
  await flow.owner.member.teamTask(flow.url(), cancel);
  const fresh = (await flow.api("tasks/" + taskId)).task.assignment;
  assert.deepEqual(fresh.execution.result, measured.assignment.execution!.result);
  assert.deepEqual(fresh.receipts, state.assignment.receipts);
});

test("子委派未核对前不能结束上级交付，明确拒绝后上级可以继续", async t => {
  const flow = await chain(t);
  await flow.lead.member.teamTask(flow.url(), flow.request);
  const taskId = flow.root.id;
  const { id: executionId, generation } = (await flow.api("tasks/" + taskId)).task.assignment.execution;
  const send = (action: "execute" | "deliver") => flow.lead.member.teamTask(flow.url(),
    { action, taskId, executionId, generation, requestId: crypto.randomUUID() });
  await send("execute");
  await assert.rejects(send("deliver"), /team_conflict/);
  await flow.child.member.teamTask(flow.url(),
    { action: "reject", taskId: flow.branch.id, requestId: crypto.randomUUID(), reason: "无法承接" });
  const final = await send("deliver");
  assert.equal(final.assignment!.status, "delivered");
});

test("执行者或任一上级离开原授权范围后不得继续读取材料", async t => {
  const flow = await chain(t);
  await flow.lead.member.teamTask(flow.url(), flow.request);
  await flow.child.member.teamTask(flow.url(), flow.accept(flow.branch.id));
  const other = await flow.node.register("新部门主管", "editor");
  await flow.node.admin({ action: "relation", relation: { memberId: flow.lead.id, parentId: other.id } });
  const read = (taskId: string) => ({ action: "material" as const, taskId, materialId: flow.materialId });
  await assert.rejects(flow.lead.member.teamTask(flow.url(), read(flow.root.id)), /team_forbidden/);
  await assert.rejects(flow.child.member.teamTask(flow.url(), read(flow.branch.id)), /team_forbidden/);
  await assert.rejects(flow.lead.member.teamTask(flow.url(), read(flow.branch.id)), /team_forbidden/);
});
