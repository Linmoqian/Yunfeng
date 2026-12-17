// 真实本机节点按当前成员授权签发仅能核验一次的任务凭据。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { memberTransport } from "../src/index.ts";
import { taskNode } from "./task-node.ts";

const digest = "a".repeat(64);

test("任务凭据绑定本机成员和本次请求摘要，核验后不能被重复使用", async t => {
  const node = await taskNode(t);
  const actor = await node.register("执行者", "contributor");
  const { permit } = await actor.transport.call<{ permit: string }>({ action: "taskPermit", digest });
  const use = (hash: string) => memberTransport(node.address, permit)
    .call<{ memberId: string; nodeId: string; access: string }>({ action: "redeemTask", digest: hash });
  const current = await use(digest);
  assert.equal(current.memberId, actor.id);
  assert.equal(current.nodeId, node.nodeId);
  assert.equal(current.access, "contributor");
  assert.equal(JSON.stringify(current).includes(permit), false);
  await assert.rejects(use(digest), /NODE_FORBIDDEN/);
  const second = await actor.transport.call<{ permit: string }>({ action: "taskPermit", digest });
  const changed = memberTransport(node.address, second.permit);
  await assert.rejects(changed.call({ action: "redeemTask", digest: "b".repeat(64) }), /NODE_FORBIDDEN/);
});

test("成员凭据轮换使尚未兑换的任务凭据立即失效", async t => {
  const node = await taskNode(t);
  const worker = await node.register("原执行者", "contributor");
  const { permit } = await worker.transport.call<{ permit: string }>({ action: "taskPermit", digest });
  await node.admin({ action: "grant", id: worker.id, rotate: true });
  await assert.rejects(memberTransport(node.address, permit).call({ action: "redeemTask", digest }), /NODE_FORBIDDEN/);
});

test("核验时只提供仍启用的本人与直属成员及声明能力，不能列出上级、同级和下下级", async t => {
  const node = await taskNode(t);
  const owner = await node.register("负责人", "editor");
  const lead = await node.register("组长", "editor", owner.id);
  await node.register("其他负责人", "editor", owner.id);
  const direct = await node.register("下属", "contributor", lead.id);
  await node.register("下下级", "contributor", direct.id);
  const { permit } = await lead.transport.call<{ permit: string }>({ action: "taskPermit", digest });
  const disabled = await node.register("停用成员", "observer", lead.id);
  await node.admin({ action: "member", member: { id: disabled.id, profile: { ...disabled.profile, enabled: false } } });
  const claim = await memberTransport(node.address, permit).call<{ visible: { memberId: string }[] }>({ action: "redeemTask", digest });
  assert.deepEqual(claim.visible?.map(m => m.memberId).sort(), [lead.id, direct.id].sort());
});
