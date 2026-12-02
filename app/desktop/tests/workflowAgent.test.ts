// 验证工作流代理通过真实任务协议组织模型轮次及取消顺序。
// Created on 2026-12-02
// @author: https://github.com/Linmoqian

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runWorkflowAgent, WorkflowAgentStopError } from "../src/features/taskboard/workflow/agent.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

function harness(context: TestContext) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const createRequest = deferred<void>();
  const promptRequest = deferred<void>();
  const controller = new AbortController();
  const linkedTasks: string[] = [];
  const streams: TestEventSource[] = [];

  class TestEventSource {
    closed = false;
    readonly url: string;
    onmessage?: (event: { data: string; lastEventId: string }) => void;
    constructor(url: string) {
      this.url = url;
      streams.push(this);
    }
    emit(type: string, data: unknown) {
      if (!this.closed) this.onmessage?.({ data: JSON.stringify({ type, data }), lastEventId: "6" });
    }
    close() { this.closed = true; }
  }

  const controls = {
    createResponse: Promise.resolve(json({ task: { id: "agent", lastEventSeq: 4 }, sessionId: "turn" })),
    promptResponse: Promise.resolve(json({ ok: true })),
    abortResponse: Promise.resolve(json({ ok: true })),
    capabilities: { tools: [{ name: "write", active: false }], activeTools: [] as string[] },
    messages: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "归类完成" }], usage: { totalTokens: 12 }, model: "model-effective" }],
  };

  context.mock.method(globalThis, "fetch", async (input, init) => {
    const path = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    calls.push({ path, body });
    if (path === "/api/tasks") {
      createRequest.resolve();
      return controls.createResponse;
    }
    if (path.endsWith("/capabilities")) return json({ capabilities: controls.capabilities });
    if (path.endsWith("/conversation?deferMedia")) return json({ context: { messages: controls.messages } });
    if (body.type === "prompt") {
      promptRequest.resolve();
      return controls.promptResponse;
    }
    if (body.type === "abort") return controls.abortResponse;
    return json({ ok: true, task: { id: "agent" } });
  });

  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { value: TestEventSource, configurable: true, writable: true });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "EventSource", original);
    else Reflect.deleteProperty(globalThis, "EventSource");
  });

  const run = () => runWorkflowAgent({
    cwd: "D:/project/example", title: "工作流 · 归类", prompt: "归类候选议题",
    model: { provider: "local", modelId: "selected" },
    signal: controller.signal, onTask: (taskId) => { linkedTasks.push(taskId); },
  });
  return { run, controller, controls, calls, linkedTasks, streams, createRequest, promptRequest };
}

test("用空白会话配置单任务模型和禁用工具，并读取事件对应的真实结果", async (context) => {
  const { run, calls, linkedTasks, streams, promptRequest } = harness(context);
  const result = run();
  await promptRequest.promise;
  assert.deepEqual(linkedTasks, ["agent"]);
  assert.deepEqual(calls.map(({ body }) => body), [
    { cwd: "D:/project/example" },
    { name: "工作流 · 归类" },
    { type: "setModel", provider: "local", modelId: "selected" },
    { type: "setTools", toolNames: [] },
    {},
    { type: "prompt", message: "归类候选议题" },
  ]);
  assert.equal(streams[0].url, "/api/tasks/agent/events?afterSeq=4");
  streams[0].emit("run_settled", { reason: "agent_settled" });
  assert.deepEqual(await result, { text: "归类完成", tokens: 12, model: "model-effective" });
  assert.equal(streams[0].closed, true);
});

test("工具状况无法确认时不发起模型运行", async (context) => {
  const { run, controls, calls, streams } = harness(context);
  controls.capabilities.tools = [];
  await assert.rejects(run(), /无法确认代理工具已关闭/);
  assert.equal(calls.some(({ body }) => body.type === "prompt"), false);
  assert.equal(streams.length, 0);
});

test("创建空白会话期间停止，不发起模型运行", async (context) => {
  const { run, controller, controls, createRequest, calls, linkedTasks } = harness(context);
  const creating = deferred<Response>();
  controls.createResponse = creating.promise;
  const result = run();
  const rejected = assert.rejects(result, (error) => error === controller.signal.reason);
  await createRequest.promise;
  controller.abort();
  creating.resolve(json({ task: { id: "agent", lastEventSeq: 4 }, sessionId: "turn" }));
  await rejected;
  assert.deepEqual(calls.map(({ path }) => path), ["/api/tasks"]);
  assert.deepEqual(linkedTasks, ["agent"]);
});

test("发起请求尚未返回时，等待其结束才中止并回收运行订阅", async (context) => {
  const { run, controller, controls, promptRequest, streams, calls } = harness(context);
  const prompting = deferred<Response>();
  controls.promptResponse = prompting.promise;
  const result = run();
  const rejected = assert.rejects(result, (error) => error === controller.signal.reason);
  await promptRequest.promise;
  controller.abort();
  assert.equal(streams[0].closed, true);
  assert.equal(calls.some(({ body }) => body.type === "abort"), false);
  prompting.resolve(json({ ok: true }));
  await rejected;
  assert.deepEqual(calls.slice(-2).map(({ body }) => body.type), ["prompt", "abort"]);
});

test("中止回执失败时保留可核查的错误", async (context) => {
  const { run, controller, controls, promptRequest } = harness(context);
  controls.abortResponse = Promise.resolve(json({ error: "连接已断开" }, 503));
  const result = run();
  const rejected = assert.rejects(result, (error) => error instanceof WorkflowAgentStopError
    && /无法确认代理任务 agent 已停止：连接已断开/.test(error.message));
  await promptRequest.promise;
  controller.abort();
  await rejected;
});

test("会话稳定结束时，模型失败也不能成为工作流产物", async (context) => {
  const { run, controls, promptRequest, streams } = harness(context);
  controls.messages[0].stopReason = "error";
  const result = run();
  const rejected = assert.rejects(result, /代理未正常生成完整结果/);
  await promptRequest.promise;
  streams[0].emit("run_settled", { reason: "agent_settled" });
  await rejected;
  assert.equal(streams[0].closed, true);
});
