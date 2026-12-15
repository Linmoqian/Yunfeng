// 验证构建后的无窗口设备端 CLI，仅使用临时安装目录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const cli = resolve("app/cli/packages/cli/dist/index.js");
const ext = process.platform === "win32" ? ".exe" : "";
const components = [
  "--server", resolve("server/dist/index.js"),
  "--node-bin", resolve("team-service/target/debug/yunfeng-team-node" + ext),
  "--hardware-bin", resolve("hardware-service/target/debug/yunfeng-hardware" + ext),
];

async function station(t) {
  const home = await mkdtemp(join(tmpdir(), "station-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const args = action => [cli, "hardware", action, "--home", home];
  async function run(action, ...options) {
    const { stdout } = await promisify(execFile)(process.execPath, [...args(action), ...options],
      { windowsHide: true, timeout: 20000 });
    assert.ok(stdout.trim(), "设备管理命令应返回 JSON");
    return JSON.parse(stdout);
  }
  return { home, run, args };
}

test("无窗口安装记录组件，独立自检能识别可用组件和未配置工具", async t => {
  const { run } = await station(t);
  const installed = await run("install", ...components);
  assert.equal(installed.installed, true);
  const check = await run("doctor");
  assert.equal(check.installed, true);
  for (const component of ["server", "node", "hardware"]) {
    assert.equal(check.components[component].state, "verified");
  }
  assert.equal(check.components.hardware.protocol, 1);
  assert.equal(check.tools.openocd.state, "unconfigured");
  assert.equal(check.tools.esptool.state, "unconfigured");
  assert.equal(check.tools.pcan.state, "unconfigured");
});

async function launch(device) {
  const proc = spawn(process.execPath, device.args("start"), { windowsHide: true });
  const exited = once(proc, "close");
  const lines = createInterface({ input: proc.stdout });
  const ready = once(lines, "line", { signal: AbortSignal.timeout(45000) });
  const result = await Promise.race([ready, exited]);
  lines.close();
  assert.equal(typeof result[0], "string", "设备端应输出就绪状态并保持运行");
  assert.equal(JSON.parse(result[0]).running, true);
  return { exit: exited.then(([code]) => code) };
}

test("前台启动无窗口节点，另一个终端查询三个进程并停止", { timeout: 70000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    const status = await device.run("status");
    assert.equal(status.running, true);
    assert.equal(status.server.version, "0.1.0");
    assert.equal(status.hardware.protocol, 1);
    assert.match(status.node.id, /^[0-9a-f-]{36}$/);
    assert.doesNotMatch(JSON.stringify(status), /token|secret|credential/i);
  } finally {
    const stopping = await device.run("stop");
    assert.equal(stopping.stopping, true);
    assert.equal(await exit, 0);
  }
  assert.equal((await device.run("status")).running, false);
});

test("卸载只解除安装登记，保留设备端数据并允许重新安装", async t => {
  const { home, run } = await station(t);
  await run("install", ...components);
  const { readFile, writeFile } = await import("node:fs/promises");
  await writeFile(join(home, "audit.log"), "retained");
  assert.deepEqual(await run("uninstall"), { installed: false });
  assert.equal((await run("doctor")).installed, false);
  assert.equal(await readFile(join(home, "audit.log"), "utf8"), "retained");
  assert.equal((await run("install", ...components)).installed, true);
});

test("组件登记后被替换，自检指出受影响组件且启动被拒", async t => {
  const { home, run } = await station(t);
  const { copyFile, appendFile } = await import("node:fs/promises");
  const local = join(home, "probe" + ext);
  await copyFile(components.at(-1), local);
  await run("install", ...components.slice(0, -1), local);
  await appendFile(local, "changed");
  const check = await run("doctor");
  assert.equal(check.components.hardware.state, "changed");
  assert.equal(check.components.hardware.protocol, undefined);
  await assert.rejects(run("start"), /COMPONENT_CHANGED/);
  await assert.rejects(run("install", ...components), /ALREADY_INSTALLED/);
});
