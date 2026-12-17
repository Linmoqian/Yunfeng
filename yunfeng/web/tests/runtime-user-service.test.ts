// 从工作台公开任务操作核对桌面鉴权和浏览器兼容，不访问真实用户配置。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

function mainWindow(t: TestContext) {
  const original = Object.getOwnPropertyDescriptors(globalThis);
  const page = new URL("http://localhost:5173/");
  for (const [key, value] of Object.entries({ window: globalThis, isTauri: true, location: page })) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  mockWindows("main");
  t.after(() => {
    clearMocks();
    for (const name of ["window", "isTauri", "location", "fetch"]) {
      if (original[name]) Object.defineProperty(globalThis, name, original[name]);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
}

test("主窗口创建任务时按实际方法路径和中文正文申请一次证明，只发给回环服务", async t => {
  mainWindow(t);
  const requests: Request[] = [];
  const calls: unknown[] = [];
  mockIPC((name, args) => {
    calls.push({ name, args });
    return { port: 3345, proof: "request-proof" };
  });
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? new URL(input, location.href) : input;
    requests.push(new Request(url, init));
    return Response.json({ task: { id: "demo" }, sessionId: "test" });
  };
  const { installUserService } = await import("../src/services/userService.ts");
  const detach = installUserService();
  assert.ok(detach);
  const { createConversation } = await import("../src/services/taskService.ts");
  await createConversation(null, "新任务");
  const expected = JSON.stringify({ message: "新任务" });
  assert.deepEqual(calls, [{ name: "service_proof", args: { method: "POST", path: "/api/tasks", body: expected } }]);
  assert.equal(requests[0].url, "http://127.0.0.1:3345/api/tasks");
  assert.equal(await requests[0].text(), expected);
  assert.equal(requests[0].headers.get("x-yunfeng-service"), "request-proof");
  assert.equal(requests[0].redirect, "error");
  assert.equal(requests[0].credentials, "omit");
  await fetch("https://example.invalid/api/tasks");
  assert.equal(calls.length, 1);
  assert.equal(requests[1].headers.get("x-yunfeng-service"), null);
  detach();
});

test("主窗口订阅原任务流时用单次请求头传递证明，保留游标且不把凭据写入地址", async t => {
  mainWindow(t);
  let request: Request | undefined;
  mockIPC((name, args) => {
    assert.equal(name, "service_proof");
    assert.deepEqual(args, { method: "GET", path: "/api/tasks/t/events?afterSeq=6", body: "" });
    return { port: 3345, proof: "stream-proof" };
  });
  globalThis.fetch = async (input, init) => {
    request = new Request(input, init);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('id: 7\ndata: {"type":"task_updated","seq":7}\n\n'));
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  };
  const { installUserService } = await import("../src/services/userService.ts");
  const { subscribeTaskEvents } = await import("../src/services/taskService.ts");
  const detach = installUserService();
  assert.ok(detach);
  const seen = Promise.withResolvers<number>();
  const timer = setTimeout(() => seen.reject(new Error("未收到任务流")), 1500);
  try {
    const end = subscribeTaskEvents("t", event => seen.resolve(event.seq), undefined, 6);
    try {
      assert.equal(await seen.promise, 7);
      assert.equal(request?.url, "http://127.0.0.1:3345/api/tasks/t/events?afterSeq=6");
      assert.equal(request?.headers.get("x-yunfeng-service"), "stream-proof");
    } finally { end(); }
  } finally {
    clearTimeout(timer);
    detach();
  }
});
