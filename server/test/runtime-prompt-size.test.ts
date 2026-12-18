// 从模型端点和任务账目验证科研请求的注入上限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { lab, wait, until } from "./runtime-inference-lab.js";

const large = { contextWindow: 130000, maxTokens: 4096 };

test("大窗口也拒绝整段注入，保留原目标和末尾约束，不预留模型请求", async t => {
  const message = Array.from({ length: 610 }, (_, i) => "待核材料" + i + "必须独立核实。").join("") + "禁止写入。";
  assert.ok(Buffer.byteLength(message) > 16 * 1024 && message.length <= 10000);
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { message, budget: { requests: 2 } }, undefined, undefined, large);
  await until(async () => ["PAUSED", "WAITING"].includes((await flow.read()).autonomy.phase));
  assert.deepEqual(flow.calls, []);
  const saved = await flow.read();
  assert.equal(saved.autonomy.phase, "PAUSED");
  assert.match(saved.autonomy.reason, /16 KiB.*精简/);
  assert.equal(saved.autonomy.goal, message);
  const { requests } = await flow.api("runtime/" + flow.path + "/budget");
  assert.equal(requests.used, 0);
  assert.equal(requests.remaining, 2);
});

test("连续补充完整约束时，决策只接收一份，原修订和权限仍可核对", async t => {
  const replies: string[] = [];
  const flow = await lab(t, (_phase, context) => {
    replies.push(JSON.stringify(context));
    return { ...wait, candidates: [] };
  }, { maxCycles: 4, budget: { requests: 4 } });
  const settled = async (round: number) => until(async () =>
    replies.length === round && (await flow.read()).autonomy.phase === "WAITING");
  await settled(1);
  const block = "原始样本只读，禁止联网。";
  const added = "新报告只列总数。";
  const combined = block + "\n" + added;
  await flow.api(flow.path + "/commands", { type: "steer", message: block });
  await settled(2);
  await flow.api(flow.path + "/commands", { type: "steer", message: combined });
  await settled(3);
  assert.equal(replies[2]!.split(block).length - 1, 1);
  assert.ok(replies[2]!.includes(added));
  const saved = (await flow.read()).autonomy;
  assert.deepEqual(saved.revisions.map((entry: { message: string }) => entry.message), [block, combined]);
  assert.equal(saved.maxCycles, 4);
  assert.deepEqual(saved.permissions.commands, []);
});
