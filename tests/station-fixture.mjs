// 在临时目录内运行独立站点，供 CLI 与桌面跨进程测试复用。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { promisify } from "node:util";

const cli = resolve("app/cli/packages/cli/dist/index.js");
export const ext = process.platform === "win32" ? ".exe" : "";
export const components = [
  "--server", resolve("server/dist/index.js"),
  "--node-bin", process.env.YUNFENG_TEST_TEAM_BIN ?? resolve("team-service/target/debug/yunfeng-team-node" + ext),
  "--hardware-bin", resolve("hardware-service/target/debug/yunfeng-hardware" + ext),
];

export async function station(t) {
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

export async function launch(device) {
  const proc = spawn(process.execPath, device.args("start"), { windowsHide: true,
    env: { ...process.env, YUNFENG_TEAM_TLS_BIND: "127.0.0.1:0" } });
  const exited = once(proc, "close");
  const errors = [];
  proc.stderr.on("data", chunk => {
    const code = chunk.toString().match(/"error":"([A-Z_]+)"/);
    if (code) errors.push(code[1]);
  });
  const lines = createInterface({ input: proc.stdout });
  const ready = once(lines, "line", { signal: AbortSignal.timeout(45000) });
  const result = await Promise.race([ready, exited]);
  lines.close();
  assert.equal(typeof result[0], "string", "设备端应输出就绪状态并保持运行 " + errors.join(", "));
  assert.equal(JSON.parse(result[0]).running, true);
  return { exit: exited.then(([code]) => code) };
}
