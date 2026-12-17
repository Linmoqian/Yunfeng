// 通过独立回环 Server 验证用户服务的进程身份、鉴权与生命周期。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { serviceLab } from "./runtime-service-lab.js";

test("未签名的健康检查、任务、事件流和控制请求均不能访问用户服务", async t => {
  const { url } = await serviceLab(t).start();
  for (const path of ["/health", "/api/health", "/tasks", "/api/tasks", "/api/events", "/api/runtime/service"]) {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 401, path);
    assert.equal((await res.json()).error.code, "service_auth_required");
  }
  const stop = await fetch(url + "/api/runtime/service/stop?token=forged", { method: "POST" });
  assert.equal(stop.status, 401);
});

interface Descriptor {
  version: number;
  pid: number;
  port: number;
  clientKey: string;
  controlKey: string;
}

function credentials(data: string): Descriptor {
  return JSON.parse(readFileSync(join(data, "user-service.json"), "utf8"));
}

function sign(key: string, method: string, path: string, now = Date.now(), body = "") {
  const nonce = randomBytes(16).toString("hex");
  const proof = createHmac("sha256", Buffer.from(key, "hex")).update([now, nonce, method, path].join("\n"));
  if (body) proof.update("\n").update(body);
  const mac = proof.digest("hex");
  return { "X-Yunfeng-Service": [now, nonce, mac].join(".") };
}

test("本机业务签名仅用于指定请求，拒绝改参、过期、重放和跨域", async t => {
  const fx = serviceLab(t);
  const server = await fx.start();
  const descriptor = credentials(fx.data);
  assert.equal(descriptor.version, 1);
  assert.equal(descriptor.pid, server.child.pid);
  assert.equal(server.url, "http://127.0.0.1:" + descriptor.port);
  assert.ok(!server.output.includes(descriptor.clientKey) && !server.output.includes(descriptor.controlKey));
  const path = "/api/tasks?limit=1";
  const url = server.url + path;
  const key = descriptor.clientKey;
  const headers = sign(key, "GET", path);
  assert.equal((await fetch(url + "1", { headers })).status, 401);
  assert.equal((await fetch(url, { headers, method: "POST" })).status, 401);
  assert.equal((await fetch(url, { headers: sign(key, "GET", path, Date.now() - 31_000) })).status, 401);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: "https://elsewhere.invalid" } })).status, 403);
  const accepted = await fetch(url, { headers });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).total, 0);
  assert.equal((await fetch(url, { headers })).status, 401);
});

test("业务客户端不能停服，管理入口单独验证身份并按实报告原生能力", async t => {
  const fx = serviceLab(t);
  const server = await fx.start();
  const { clientKey, controlKey, pid, port } = credentials(fx.data);
  const path = "/api/runtime/service";
  const stop = path + "/stop";
  const denied = await fetch(server.url + stop, { method: "POST", headers: sign(clientKey, "POST", stop) });
  assert.equal(denied.status, 401);
  const headers = sign(controlKey, "GET", path);
  const response = await fetch(server.url + path, { headers });
  assert.equal(response.status, 200);
  const text = await response.text();
  const proof = createHmac("sha256", Buffer.from(controlKey, "hex"))
    .update(headers["X-Yunfeng-Service"] + "\n" + text).digest("hex");
  assert.equal(response.headers.get("X-Yunfeng-Response"), proof);
  assert.deepEqual(JSON.parse(text), {
    running: true, pid, port, capabilities: { nativeWindow: "unavailable", hardware: "unknown" },
  });
  const exited = once(server.child, "exit", { signal: AbortSignal.timeout(10_000) });
  const stopped = await fetch(server.url + stop, { method: "POST", headers: sign(controlKey, "POST", stop) });
  assert.equal(stopped.status, 202);
  assert.deepEqual(await stopped.json(), { stopping: true });
  assert.equal((await exited)[0], 0);
});

test("写请求绑定原始正文，空签名加正文或替换动作都不能提交", async t => {
  const fx = serviceLab(t);
  const server = await fx.start();
  const { clientKey } = credentials(fx.data);
  const path = "/api/tasks";
  const body = JSON.stringify({ cwd: fx.root, workflow: {
    version: 1, required: ["note"], steps: [{ action: "notify", id: "note", message: "已核对" }],
  } });
  const send = (headers: Record<string, string>, text: string) =>
    fetch(server.url + path, { method: "POST", headers, body: text });
  const empty = sign(clientKey, "POST", path);
  assert.equal((await send(empty, body)).status, 401);
  const headers = sign(clientKey, "POST", path, Date.now(), body);
  assert.equal((await send(headers, body.replace("已核对", "擅自替换"))).status, 401);
  const reply = await send(headers, body);
  assert.equal(reply.ok, true);
  assert.equal((await reply.json()).task.status, "completed");
  const response = await fetch(server.url + path, { headers: sign(clientKey, "GET", path) });
  assert.equal((await response.json()).total, 1);
});

test("只有主窗口受信来源可预检签名业务并订阅 SSE，管理入口始终不向浏览器开放", async t => {
  const fx = serviceLab(t);
  const { url } = await fx.start();
  const { clientKey } = credentials(fx.data);
  const path = "/api/tasks/events";
  const origin = "http://tauri.localhost";
  const options = (origin: string, route = path) => fetch(url + route, {
    method: "OPTIONS", headers: {
      Origin: origin, "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "x-yunfeng-service, last-event-id",
    },
  });
  const reply = await options(origin);
  assert.equal(reply.status, 204);
  assert.equal(reply.headers.get("access-control-allow-origin"), origin);
  assert.match(reply.headers.get("access-control-allow-headers") ?? "", /x-yunfeng-service/i);
  assert.equal((await options("http://localhost:5173")).status, 204);
  for (const denied of [await options("http://localhost:8159"), await options(origin, "/api/runtime/service/stop")]) {
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  }
  const stream = await fetch(url + path, {
    headers: { ...sign(clientKey, "GET", path), Origin: origin }, signal: AbortSignal.timeout(5000),
  });
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("access-control-allow-origin"), origin);
  assert.match(stream.headers.get("content-type") ?? "", /event-stream/);
  await stream.body?.cancel();
});

test("网关先用一次性挑战核对健康响应及监听进程，进程重启后旧凭据失效", async t => {
  const fx = serviceLab(t);
  const first = await fx.start();
  const prior = credentials(fx.data);
  const path = "/api/health";
  const headers = sign(prior.clientKey, "GET", path);
  const response = await fetch(first.url + path, { headers });
  const proof = createHmac("sha256", Buffer.from(prior.clientKey, "hex"))
    .update([headers["X-Yunfeng-Service"], prior.pid, prior.port].join("\n")).digest("hex");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("x-yunfeng-identity") === proof);
  const done = once(first.child, "close");
  first.child.kill("SIGKILL");
  await done;
  const second = await fx.start();
  const current = credentials(fx.data);
  assert.notEqual(current.pid, prior.pid);
  const stale = sign(prior.clientKey, "GET", path);
  assert.equal((await fetch(second.url + path, { headers: stale })).status, 401);
  assert.equal((await fetch(second.url + path, { headers: sign(current.clientKey, "GET", path) })).status, 200);
});

test("切换隔离调试端口只允许显式配置的新本机前端", async t => {
  const { url } = await serviceLab(t, "52436").start();
  const preflight = (port: number) => fetch(url + "/api/tasks", {
    method: "OPTIONS", headers: {
      Origin: "http://localhost:" + port, "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,x-yunfeng-service",
    },
  });
  assert.equal((await preflight(52436)).status, 204);
  assert.equal((await preflight(5173)).status, 403);
});


test("无法确认旧作业回收时停服请求仍可受理，退出码不得报告清理成功", async t => {
  const fx = serviceLab(t);
  const folder = join(fx.data, "tasks", "interrupted");
  mkdirSync(folder, { recursive: true });
  const createdAt = "2026-10-16T00:00:00Z";
  writeFileSync(join(folder, "state.json"), JSON.stringify({
    schemaVersion: 1, id: "interrupted", sessionId: "old-session", cwd: fx.root, source: "task",
    title: "待核对", mode: "research", status: "running", phase: "implementing", currentAction: "",
    lastEventSeq: 0, pendingApprovalIds: [], activeToolNames: [], createdAt, updatedAt: createdAt,
    autonomy: {
      schemaVersion: 1, goal: "旧实验", reason: "执行中", phase: "EXECUTING", cycle: 1, maxCycles: 3,
      permissions: { commands: [], writeRoots: [] }, jobId: "old-job",
    },
  }));
  const server = await fx.start({ offlineTerminal: true });
  const { controlKey, clientKey } = credentials(fx.data);
  const path = "/api/tasks/interrupted";
  const read = await fetch(server.url + path, { headers: sign(clientKey, "GET", path) });
  const state = (await read.json()).task;
  assert.equal(state?.autonomy.phase, "PAUSED");
  assert.match(state.autonomy.reason, /TERMINAL_CLEANUP_FAILED/);
  const stop = "/api/runtime/service/stop";
  const exited = once(server.child, "exit", { signal: AbortSignal.timeout(10_000) });
  const response = await fetch(server.url + stop, { method: "POST", headers: sign(controlKey, "POST", stop) });
  assert.equal(response.status, 202);
  assert.equal((await exited)[0], 1);
  assert.equal(existsSync(join(fx.data, "user-service.json")), false);
});
