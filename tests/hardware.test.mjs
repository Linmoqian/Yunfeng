// 通过实际 Server HTTP 与独立 Rust 进程验证硬件服务生命周期。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const binary = resolve(process.env.CARGO_TARGET_DIR ?? fileURLToPath(new URL("../hardware-service/target", import.meta.url)),
  "debug", process.platform === "win32" ? "yunfeng-hardware.exe" : "yunfeng-hardware");

async function start(t, executable, station = false, seed = async () => {}) {
  const home = await mkdtemp(join(tmpdir(), "yf-hardware-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, YUNFENG_RUNTIME_HOME: home,
    YUNFENG_DATA_DIR: join(home, "data"), YUNFENG_AGENT_DIR: join(home, "agent") };
  await seed(env.YUNFENG_DATA_DIR);
  const args = ["--import", "tsx", "src/index.ts", "--port", "0"];
  if (executable) args.push("--hardware-bin", executable);
  if (station) args.push("--station-home", home);
  const server = spawn(process.execPath, args, { cwd: new URL("../server/", import.meta.url),
    env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(server, "close");
  t.after(async () => {
    server.kill();
    await closed;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  server.stderr.resume();
  const port = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("Server 启动超时")), 30_000);
    server.on("exit", () => { clearTimeout(timer); fail(new Error("Server 提前退出")); });
    let received = "";
    server.stdout.on("data", chunk => {
      received = (received + chunk.toString()).slice(-4096);
      const ready = received.match(/PI_SERVER_READY (\d+)\r?\n/);
      if (ready) { clearTimeout(timer); done(Number(ready[1])); }
    });
  });
  assert.ok(port > 0 && port <= 65535, "应报告已绑定的真实端口");
  return (options = {}, path = "/hardware/status") => fetch(`http://127.0.0.1:${port}/api${path}`,
    { signal: AbortSignal.timeout(8000), ...options });
}

test("设备站禁止未验证的管理查询，不提供通用任务和文件服务", async t => {
  const get = await start(t, binary, true);
  assert.equal((await get({}, "/hardware/delegations")).status, 403);
  assert.equal((await get({ headers: { Authorization: "Bearer invalid" } }, "/hardware/delegations")).status, 403);
  assert.equal((await get({}, "/tasks")).status, 404);
  assert.equal((await get({}, "/files")).status, 404);
  assert.equal((await get({}, "/health")).status, 200);
});

test("Server 经私有标准流获得实际硬件服务版本和能力", async t => {
  const get = await start(t, binary);
  const response = await get();
  assert.equal(response.status, 200);
  const { protocol, version, capabilities } = await response.json();
  assert.equal(protocol, 1);
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.ok(Array.isArray(capabilities));
  const denied = await get({ headers: { Origin: "https://example.org" } });
  assert.equal(denied.status, 403);
});

test("程序缺失时不泄露路径，补装后同一 Server 能重新握手", async t => {
  const root = await mkdtemp(join(tmpdir(), "yf-restore-"));
  const local = join(root, process.platform === "win32" ? "host.exe" : "host");
  const get = await start(t, local);
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const absent = await get();
  assert.equal(absent.status, 503);
  assert.deepEqual(await absent.json(), { error: "HARDWARE_UNAVAILABLE" });
  await copyFile(binary, local);
  const restored = await get();
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).protocol, 1);
});

const nodeA = "11111111-1111-4111-8111-111111111111";
const nodeB = "22222222-2222-4222-8222-222222222222";
const memberId = "33333333-3333-4333-8333-333333333333";
const linkHeaders = { "content-type": "application/json" };

async function seedTasks(root) {
  for (const id of ["dev", "other", "archived"]) {
    const dir = join(root, "tasks", id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "state.json"), JSON.stringify({
      schemaVersion: 1, id, title: id, cwd: root, sessionId: id, source: "task",
      status: id === "archived" ? id : "completed", phase: "done", lastEventSeq: 0,
      pendingApprovalIds: [], activeToolNames: [], currentAction: "",
      createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
    }));
  }
}

test("任务按宿主和成员关联程序，重复关联幂等，解除后两个方向都不可见", async t => {
  const get = await start(t, undefined, false, seedTasks);
  const task = "/hardware/workspaces/dev";
  const instance = "/" + nodeA + "/" + memberId;
  const post = { method: "POST", headers: linkHeaders };
  const read = async path => {
    const response = await get({}, path);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await read(task), { version: 1, programs: [] });
  for (let index = 0; index < 2; index++) assert.equal((await get(post, task + instance)).status, 200);
  assert.deepEqual(await read(task), { version: 1, programs: [{ nodeId: nodeA, memberId }] });
  assert.deepEqual(await read("/hardware/related" + instance), { taskIds: ["dev"] });
  assert.deepEqual(await read("/hardware/related/" + nodeB + "/" + memberId), { taskIds: [] });
  assert.equal((await get({ ...post, method: "DELETE" }, task + instance)).status, 200);
  assert.deepEqual(await read("/hardware/related" + instance), { taskIds: [] });
  assert.deepEqual(await read(task), { version: 1, programs: [] });
});

test("未知版本的工作台保留原记录，不能阻断其他任务或被旧客户端写入", async t => {
  const get = await start(t, undefined, false, async root => {
    await seedTasks(root);
    const dir = join(root, "tasks", "other", "embedded");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "programs.json"), JSON.stringify({ version: 2, programs: [] }));
  });
  const instance = "/" + nodeA + "/" + memberId;
  const post = { method: "POST", headers: linkHeaders };
  const task = "/hardware/workspaces/dev" + instance;
  assert.equal((await get(post, "/hardware/workspaces/other" + instance)).status, 409);
  assert.equal((await get(post, "/hardware/workspaces/archived" + instance)).status, 404);
  assert.equal((await get(post, "/hardware/workspaces/unknown" + instance)).status, 404);
  assert.equal((await get({ ...post, headers: { ...linkHeaders, Origin: "https://example.org" } }, task)).status, 403);
  assert.equal((await get(post, task)).status, 200);
  assert.deepEqual(await (await get({}, "/hardware/related" + instance)).json(), { taskIds: ["dev"], incomplete: true });
});
