// 通过实际 Server HTTP 与独立 Rust 进程验证硬件服务生命周期。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const binary = resolve(process.env.CARGO_TARGET_DIR ?? fileURLToPath(new URL("../hardware-service/target", import.meta.url)),
  "debug", process.platform === "win32" ? "yunfeng-hardware.exe" : "yunfeng-hardware");

async function start(t, executable) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(done => probe.close(done));
  const home = await mkdtemp(join(tmpdir(), "yf-hardware-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, YUNFENG_RUNTIME_HOME: home,
    YUNFENG_DATA_DIR: join(home, "data"), YUNFENG_AGENT_DIR: join(home, "agent") };
  const args = ["--import", "tsx", "src/index.ts", "--port", String(port)];
  if (executable) args.push("--hardware-bin", executable);
  const server = spawn(process.execPath, args, { cwd: new URL("../server/", import.meta.url),
    env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(server, "close");
  t.after(async () => {
    server.kill();
    await closed;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  server.stderr.resume();
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("Server 启动超时")), 30_000);
    server.on("exit", () => { clearTimeout(timer); fail(new Error("Server 提前退出")); });
    server.stdout.on("data", chunk => {
      if (chunk.toString().includes("PI_SERVER_READY")) { clearTimeout(timer); done(); }
    });
  });
  return (options = {}) => fetch(`http://127.0.0.1:${port}/api/hardware/status`,
    { signal: AbortSignal.timeout(8000), ...options });
}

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
