/* 核验科研模型请求的输入限额、事实保留和超限时的阻断行为。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { assertResearchRetryFits, boundedResearchPrompt, researchInputBudget } from "../src/research/context-budget.js";
import { DecisionBlocked } from "../src/research/decision/engine.js";

test("超出软上限时仅省略可选历史，当前事实和授权完整保留", () => {
  const budget = researchInputBudget({ contextWindow: 4600, maxTokens: 512 }, "科研规则");
  const context = {
    goal: "原始目标",
    state: {
      facts: [{ key: "现状", value: "事实未知", source: "TaskStore" }],
      constraints: ["需确认"],
      events: [{ result: { status: "failed", reason: "验收失败" } }],
      memory: [{ name: "较早记忆", value: "陈旧".repeat(500) }],
    },
    permissions: { writeRoots: [".lin/experiments"], commands: [] },
    previous: { summary: "过去的推断".repeat(400) },
    tree: {
      mission: { id: "mission", condition: { kind: "file_exists", path: "results.json" } },
      budget: { limit: 10, spent: 5 },
      selectedId: "current",
      nodes: [
        { id: "old", status: "succeeded", attempts: 1, report: { source: "evidence.json" }, reflection: "旧推断".repeat(500) },
        { id: "current", status: "running", attempts: 0, reflection: "当前推断" },
      ],
    },
  };
  const prompt = boundedResearchPrompt("decide", context, budget);
  const result = JSON.parse(prompt);

  assert.deepEqual(result.omitted, { memory: 1, previous: true, reflections: 1 });
  assert.deepEqual(result.context.state, { ...context.state, memory: [] });
  assert.deepEqual(result.context.permissions, context.permissions);
  assert.equal(result.context.goal, context.goal);
  assert.deepEqual(result.context.tree.mission, context.tree.mission);
  assert.deepEqual(result.context.tree.budget, context.tree.budget);
  assert.deepEqual(result.context.tree.nodes, [
    { id: "old", status: "succeeded", attempts: 1, report: { source: "evidence.json" } },
    context.tree.nodes[1],
  ]);
  assert.ok(context.tree.nodes[0]?.reflection.length);
  assert.ok(context.state.memory.length);
  assert.ok(Buffer.byteLength(prompt) <= budget.compactTo);
});

test("中文输入按实际字节估算，必需当前证据与重试上下文超限时阻断", () => {
  const budget = researchInputBudget({ contextWindow: 4100, maxTokens: 1000 }, "科研规则");
  const currentFact = "当前评估".repeat(200);

  assert.throws(() => boundedResearchPrompt("plan", { state: { facts: [currentFact] } }, budget), DecisionBlocked);
  assert.throws(() => boundedResearchPrompt("reflect", { literature: currentFact }, budget), DecisionBlocked);
  assert.throws(() => researchInputBudget({ contextWindow: 4100, maxTokens: 1000 }, currentFact), DecisionBlocked);
  const prompt = boundedResearchPrompt("decide", { goal: "回查结果" }, budget);
  assert.doesNotThrow(() => assertResearchRetryFits(prompt, [{ role: "assistant" }], budget));
  const messages = [{ role: "assistant", content: currentFact }];
  assert.throws(() => assertResearchRetryFits(prompt, messages, budget), DecisionBlocked);
});

test("真实 Pi 适配器对超限当前事实和超限纠错请求均不发出模型调用", { timeout: 30_000 }, async () => {
  const fixture = await mkdtemp(join(tmpdir(), "yf-research-context-"));
  const agentDir = join(fixture, "agent"), cwd = join(fixture, "project");
  const requests: unknown[] = [];
  const endpoint = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    const last = payload.messages.at(-1).content;
    const data = JSON.parse(typeof last === "string" ? last : last.map((part: { text?: string }) => part.text ?? "").join(""));
    requests.push(data);
    const content = data.context.goal === "invalid" ? "z".repeat(34_000)
      : JSON.stringify({ decision: "wait", reason: "等待事实回执", steps: [] });
    const frame = (delta: object, finish_reason: "stop" | null = null) =>
      `data: ${JSON.stringify({ id: "context-stub", object: "chat.completion.chunk", model: "fixture", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(frame({ role: "assistant", content }) + frame({}, "stop") + "data: [DONE]\n\n");
  });
  try {
    await Promise.all([mkdir(agentDir), mkdir(cwd)]);
    await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
    const port = (endpoint.address() as { port: number }).port;
    const settings = JSON.stringify({ compaction: { enabled: true }, cacheWarming: "idle" });
    const settingsPath = join(agentDir, "settings.json");
    const envFile = join(fixture, "fixture.env");
    await Promise.all([
      writeFile(settingsPath, settings),
      writeFile(envFile, ""),
      writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { localfixture: {
        baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "fixture-only",
        models: [{ id: "fixture", contextWindow: 32_000, maxTokens: 4000 }],
      } } })),
    ]);
    const script = `
      import assert from "node:assert/strict";
      import { piReasoner } from "./src/research/reasoner.ts";
      const reason = piReasoner(${JSON.stringify(cwd)}, { provider: "localfixture", modelId: "fixture" });
      const signal = () => AbortSignal.timeout(8000);
      await assert.rejects(reason("plan", { goal: "oversize", state: { facts: ["事实".repeat(20000)] } }, signal()), /必需上下文超过/);
      assert.equal((await reason("plan", { goal: "current", state: { facts: ["kept"], memory: ["陈旧".repeat(20000)] } }, signal())).decision, "wait");
      await assert.rejects(reason("plan", { goal: "invalid" }, signal()), /纠错请求超过/);
    `;
    await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      cwd: new URL("../", import.meta.url),
      env: { ...process.env, YUNFENG_ENV_FILE: envFile, YUNFENG_AGENT_DIR: agentDir, YUNFENG_DATA_DIR: join(fixture, "data") },
      timeout: 24_000,
    });
    assert.deepEqual(requests, [
      { phase: "plan", context: { goal: "current", state: { facts: ["kept"], memory: [] } }, omitted: { memory: 1 } },
      { phase: "plan", context: { goal: "invalid" } },
    ]);
    assert.equal(await readFile(settingsPath, "utf8"), settings);
  } finally {
    endpoint.closeAllConnections();
    await new Promise<void>((resolve) => endpoint.close(() => resolve()));
    await rm(fixture, { recursive: true, force: true });
  }
});
