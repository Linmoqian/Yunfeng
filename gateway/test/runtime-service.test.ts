// 验证本机用户服务仅接受已登录移动网关按业务范围签署的真实请求。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { test, type TestContext } from "node:test";
import { serviceLab } from "../../server/test/runtime-service-lab.ts";
import { loadConfig } from "../src/config.js";
import { createQuietGateway } from "../src/gateway.js";

async function mobileService(t: TestContext) {
  const proxy = proxies(t);
  const fixture = serviceLab(t);
  const { url, child } = await fixture.start();
  const config = loadConfig(["--user-service", "--upstream", url], { YUNFENG_DATA_DIR: fixture.data });
  return { fixture, url, child, proxy, ...await proxy(config) };
}

// 先断开网关与事件流，再结束 Server，最后允许独立目录清理。
function proxies(t: TestContext) {
  const active = new Set<Server>();
  t.after(async () => {
    for (const server of active) {
      const closed = new Promise<void>(resolve => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    }
  });
  return (config: ReturnType<typeof loadConfig>) => startProxy(active, config);
}

async function startProxy(active: Set<Server>, config: ReturnType<typeof loadConfig>) {
  const gateway = createQuietGateway(config);
  const proxy = createServer((req, res) => void gateway.handle(req, res));
  active.add(proxy);
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  if (!address || typeof address === "string") throw Error("测试网关未就绪");
  const origin = "http://127.0.0.1:" + address.port;
  const api = (path: string, init: RequestInit = {}) => fetch(origin + "/api/" + path, {
    ...init, headers: { Authorization: "Bearer " + config.authToken, ...init.headers },
    signal: AbortSignal.timeout(8000),
  });
  return { origin, api };
}

test("用户服务由网关签署只读请求，移动调用者需独立登录且无管理权限", async t => {
  const flow = await mobileService(t);
  assert.equal((await fetch(flow.url + "/api/health")).status, 401);
  assert.equal((await fetch(flow.origin + "/api/tasks")).status, 401);
  const health = await (await fetch(flow.origin + "/health")).json();
  assert.equal(health.upstream.reachable, true);
  const current = await flow.api("health");
  assert.equal(current.status, 200);
  assert.ok((await current.json()).runtimeGeneration > 0);
  assert.equal((await flow.api("tasks?q=%E5%AE%A1%E6%A0%B8%20A&limit=1")).status, 200);
  assert.equal((await flow.api("runtime/service")).status, 404);
  assert.equal((await flow.api("runtime/service/stop", { method: "POST" })).status, 404);
  assert.equal((await flow.api("tasks")).status, 200);
});

test("用户服务写入与原始正文绑定，忽略移动端自带本机凭据", async t => {
  const { api, fixture } = await mobileService(t);
  const headers = { "Content-Type": "application/json", "X-Yunfeng-Service": "untrusted" };
  const create = await api("tasks", { method: "POST", headers, body: JSON.stringify({ cwd: fixture.root }, null, 2) });
  assert.equal(create.status, 200);
  const { task } = await create.json();
  assert.ok(task.id);
  const name = "移动端 核对一";
  const rename = await api("tasks/" + task.id, { method: "PATCH", headers, body: JSON.stringify({ name }) + "\n" });
  assert.equal(rename.status, 200);
  assert.equal((await rename.json()).task.title, name);
  const events = await api("tasks/" + task.id + "/events?afterSeq=0", { headers });
  assert.equal(events.status, 200);
  const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
  try {
    assert.ok((await reader.read()).value?.includes(task.id));
  } finally {
    await reader.cancel();
  }
});

test("双向隔离移动请求、本机服务签名和浏览器 Cookie", async t => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": "local=discard",
      "X-Yunfeng-Response": "private", "X-Yunfeng-Service": "private", "X-Yunfeng-Identity": "private" });
    res.end(JSON.stringify({ proof: req.headers["x-yunfeng-service"], cookie: req.headers.cookie,
      response: req.headers["x-yunfeng-response"], identity: req.headers["x-yunfeng-identity"], auth: req.headers.authorization }));
  });
  t.after(() => { server.close(); server.closeAllConnections(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const proxy = await proxies(t)(loadConfig(["--upstream", "http://127.0.0.1:" + address.port], {}));
  const result = await proxy.api("health", { headers: {
    "X-Yunfeng-Service": "untrusted", "X-Yunfeng-Response": "untrusted", "X-Yunfeng-Identity": "untrusted", Cookie: "test=private",
  } });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {});
  for (const name of ["X-Yunfeng-Service", "X-Yunfeng-Response", "X-Yunfeng-Identity", "Set-Cookie"]) {
    assert.equal(result.headers.get(name), null);
  }
});

test("本机监听方身份未核实时，只发送无参数健康探测，不得转发任务和正文", async t => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.method + " " + req.url);
    res.writeHead(200, { "Content-Type": "application/json", "X-Yunfeng-Identity": "0".repeat(64) });
    res.end(JSON.stringify({ ok: true }));
  });
  t.after(() => { server.close(); server.closeAllConnections(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const open = proxies(t);
  const fixture = serviceLab(t);
  mkdirSync(fixture.data);
  writeFileSync(join(fixture.data, "user-service.json"), JSON.stringify({
    version: 1, port: address.port, pid: process.pid, clientKey: randomBytes(32).toString("hex"),
  }), { mode: 0o600 });
  const upstream = "http://127.0.0.1:" + address.port;
  const proxy = await open(loadConfig(["--upstream", upstream, "--user-service"], { YUNFENG_DATA_DIR: fixture.data }));
  const response = await proxy.api("tasks", { method: "POST", body: JSON.stringify({ message: "不得外发" }) });
  assert.equal(response.status, 502);
  assert.deepEqual(seen, ["GET /api/health"]);
});

test("服务进程失效立即撤销在线结果，新实例按其端口与凭据重新核对", async t => {
  const flow = await mobileService(t);
  const online = async () => (await (await fetch(flow.origin + "/health")).json()).upstream.reachable;
  assert.equal(await online(), true);
  const previous = await (await flow.api("health")).json();
  const stopped = once(flow.child, "close");
  flow.child.kill("SIGKILL");
  await stopped;
  assert.equal((await flow.api("tasks")).status, 502);
  assert.equal(await online(), false);
  const replacement = await flow.fixture.start();
  const fresh = await flow.proxy(loadConfig(["--user-service", "--upstream", replacement.url], {
    YUNFENG_DATA_DIR: flow.fixture.data,
  }));
  const result = await fresh.api("health");
  assert.equal(result.status, 200);
  assert.ok((await result.json()).runtimeGeneration > previous.runtimeGeneration);
  assert.equal(result.headers.get("X-Yunfeng-Identity"), null);
  if (replacement.url !== flow.url) assert.equal((await flow.api("tasks")).status, 502);
});

test("用户服务开关只接受明确回环目标，禁止通配和拼写错误导致静默降级", () => {
  for (const args of [
    ["--upstream", "http://other.invalid:8000"],
    ["--upstream", "https://127.0.0.1:8000"],
    ["--upstream", "http://127.0.0.1:8000/prefix"],
    ["--allow-all"],
    ["unknown"],
  ]) {
    assert.throws(() => loadConfig(["--user-service", ...args], {}), /用户服务/);
  }
});

test("用户服务描述目录只接受本机绝对目录，拒绝工作区相对路径", () => {
  for (const env of [{ YUNFENG_DATA_DIR: "./current" }, { YUNFENG_RUNTIME_HOME: "./workspace" }]) {
    assert.throws(() => loadConfig(["--user-service"], env), /绝对目录/);
  }
});
