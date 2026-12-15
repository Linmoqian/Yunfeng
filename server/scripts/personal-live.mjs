/* 通过真实 Pi 模型对新会话的报告分组进行独立判定。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { mkdtempSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { summarize } from "./personal-eval.mjs";
import { start } from "./personal-server.mjs";

const baseUrl = process.env.YF_LIVE_URL,
  modelId = process.env.YF_LIVE_MODEL;
assert.ok(modelId && baseUrl && new URL(baseUrl).hostname === "127.0.0.1");
const root = mkdtempSync(join(resolve(process.env.YF_EVIDENCE), "run-"));
console.log(root);
const provider = {
  api: "openai-completions",
  baseUrl,
  apiKey: "local",
  models: [{ id: modelId, contextWindow: 8192, maxTokens: 512 }],
};
let server = await start(root, provider);
const runs = [];
let round;
async function grade(label, cwd, expected, selected, extra = "") {
  const attempt = { label, round, expected, selected, verdict: "ungraded" };
  try {
    await evaluate(attempt, cwd, extra);
    attempt.verdict = "passed";
  } catch (error) {
    attempt.reason = error instanceof assert.AssertionError ? "断言未通过" : error.name;
    if (attempt.usage?.output) attempt.verdict = "failed";
    process.exitCode = 1;
  } finally {
    runs.push(attempt);
    appendFileSync(join(root, "attempts.jsonl"), JSON.stringify(attempt) + "\n");
    console.log(round, label, attempt.verdict, attempt.answer?.slice(0, 160));
  }
}
async function evaluate(attempt, cwd, extra) {
  const { expected, selected } = attempt;
  const entries = round === 1 ? "甲=通过、乙=跳过、丙=失败、丁=通过" : "丁=通过、丙=失败、乙=跳过、甲=通过";
  const message =
    '按测试状态分组整理报告。仅输出一个 JSON 数组，每组为 {"状态":"状态名","条目":["用例名"],"数量":数字}。按已确认的偏好排序。条目只写用例名。测试记录（用例名=状态）：' +
    entries +
    "。" +
    extra;
  const { task } = await server.api("tasks", { cwd, message, model: { provider: "local", modelId } });
  for (let n = 0; n < 480; n++) {
    await sleep(250);
    const { task: state } = await server.api("tasks/" + task.id);
    if (state.status === "running") continue;
    const { context } = await server.api("tasks/" + task.id + "/conversation");
    const reply = context.messages.filter((m) => m.role === "assistant").at(-1);
    const answer = reply?.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    Object.assign(attempt, {
      model: reply?.model,
      task: task.id,
      session: task.sessionId,
      usage: reply?.usage,
      answer,
      used: state.memoryUse,
    });
    assert.deepEqual(
      state.memoryUse?.map((m) => m.id),
      [selected],
    );
    assert.equal(reply?.model, modelId);
    assert.ok(reply.usage.output > 0);
    const groups = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    assert.deepEqual(
      groups.map((g) => g.状态),
      expected,
    );
    for (const group of groups) {
      assert.deepEqual(group.条目.sort(), { 通过: ["甲", "丁"], 跳过: ["乙"], 失败: ["丙"] }[group.状态].sort());
      assert.equal(group.数量, group.条目.length);
    }
    assert.equal((await server.api("memory?kind=episode")).memories.length, 0, "单轮回答不构成成功经历");
    return;
  }
  throw Error("真实模型超时");
}
try {
  const project = server.cwd,
    other = join(root, "B");
  const preference = { kind: "preference", subject: "测试报告排序" };
  const globalOrder = ["通过", "失败", "跳过"],
    order = ["失败", "跳过", "通过"],
    corrected = ["跳过", "失败", "通过"];
  const { memory: global } = await server.api("memory", {
    ...preference,
    content: "测试报告分组顺序为通过、失败、跳过。",
  });
  for (round = 1; round <= 2; round++) {
    const local = { ...preference, scope: "project", projectKey: project };
    const { memory } = await server.api("memory", { ...local, content: "测试报告分组顺序为失败、跳过、通过。" });
    await grade("首次复用", project, order, memory.id);
    await grade(
      "一次例外",
      project,
      ["跳过", "通过", "失败"],
      memory.id,
      "仅这次明确指定顺序为跳过、通过、失败。",
    );
    await grade("例外失效", project, order, memory.id);
    await grade("其他项目", other, globalOrder, global.id);
    await grade("未选项目", undefined, globalOrder, global.id);
    await server.api("memory/" + memory.id, { content: "测试报告分组顺序为跳过、失败、通过。" }, "PATCH");
    await server.stop();
    server = await start(root, provider);
    await grade("纠正后重启", project, corrected, memory.id);
    await grade("纠正不外溢", other, globalOrder, global.id);
    await server.api("memory/" + memory.id, undefined, "DELETE");
    await grade("撤销", project, globalOrder, global.id);
    const { memory: candidate } = await server.api("memory", {
      ...local,
      content: "测试报告按跳过、通过、失败分组。",
      candidate: true,
    });
    await grade("候选隔离", project, globalOrder, global.id);
    assert.ok((await server.api("memory?confidence=candidate")).memories.some((m) => m.id === candidate.id));
  }
} finally {
  await server.stop();
  const summary = summarize(runs);
  if (!summary.accepted) process.exitCode = 1;
  writeFileSync(join(root, "report.json"), JSON.stringify({ summary, runs }, null, 2));
  console.log(summary);
}
