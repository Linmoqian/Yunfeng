// 使用真实成员凭据与派工记录核验团队记忆的独立读写权限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { teamLab } from "./runtime-team-lab.js";

type Member = Awaited<ReturnType<typeof teamLab>>["worker"];
async function signed(member: Member, request: object) {
  const digest = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const { permit } = await member.transport.call<{ permit: string }>({ action: "taskPermit", digest });
  return { permit, request };
}

test("团队记忆只接受当前派工主体的一次性凭据，复核人可读不可写", async t => {
  const flow = await teamLab(t);
  const { id: taskId } = await flow.create("memory-1");
  const path = "runtime/memory";
  const record = {
    action: "memory.record", taskId, kind: "semantic", scope: "team",
    claim: "hypothesis", subject: "方法", content: "取样 02",
  };
  const find = { action: "memory.search", taskId, query: "方法", purpose: "review" };
  await assert.rejects(flow.api(path, await signed(flow.worker, record)), /403 .*memory_denied/);
  await flow.owner.member.teamTask(flow.url(), {
    action: "propose", taskId, requestId: randomUUID(), purpose: "测试", cost: 1,
    requirement: "核对", reviewerId: flow.reviewer.id, expiresAt: Date.now() + 60_000,
  });
  await flow.worker.member.teamTask(flow.url(), { action: "accept", taskId, requestId: randomUUID() });
  const body = await signed(flow.worker, record);
  const { item } = await flow.api(path, body);
  assert.equal(item.scope, "team");
  await assert.rejects(flow.api(path, body), /403 .*memory_denied/);
  await assert.rejects(flow.api(path, await signed(flow.reviewer, record)), /403 .*memory_denied/);
  assert.equal((await flow.api(path, await signed(flow.reviewer, find))).items[0].id, item.id);
  const stranger = await flow.node.register("旁观者", "observer", flow.owner.id);
  await assert.rejects(flow.api(path, await signed(stranger, find)), /403 .*memory_denied/);
  await assert.rejects(flow.api(path, { ...find, action: "search" }), /403 .*memory_denied/);
  const forget = { action: "memory.forget", taskId, id: item.id, expectedVersion: 1 };
  await assert.rejects(flow.api(path, await signed(flow.reviewer, forget)), /403 .*memory_denied/);
  await flow.api(path, await signed(flow.worker, forget));
  assert.deepEqual((await flow.api(path, await signed(flow.reviewer, find))).items, []);
});
