// 为本机、桌面和移动入口验收分配一次性用户服务进程。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

export function serviceLab(t: TestContext, devPort = "5173") {
  const root = mkdtempSync(join(tmpdir(), "yf-service-"));
  const data = join(root, "data");
  const env = { ...process.env, YUNFENG_DESKTOP_DEV_PORT: devPort, YUNFENG_RUNTIME_HOME: root, YUNFENG_DATA_DIR: data, YUNFENG_AGENT_DIR: join(root, "agent") };
  const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
  const children = new Set<ReturnType<typeof spawn>>();
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const done = once(child, "close");
      child.kill("SIGKILL");
      await done;
    }
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  async function start(options: { offlineTerminal?: boolean } = {}) {
    const isolated = { ...env };
    if (options.offlineTerminal) {
      Object.assign(isolated, { YUNFENG_RESEARCH_NATIVE: "3", YUNFENG_TERMINAL_PORT: undefined, YUNFENG_TERMINAL_TOKEN: undefined });
    }
    const args = ["--import", import.meta.resolve("tsx"), entry, "--user-service", "--port", "0"];
    const child = spawn(process.execPath, args, { cwd: root, windowsHide: true, env: isolated });
    children.add(child);
    child.stderr.resume();
    let output = "";
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("服务启动超时")), 40_000);
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("服务未就绪")); });
      child.stdout.on("data", data => {
        output += String(data);
        const match = output.match(/PI_SERVER_READY (\d+)\r?\n/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
    });
    return { child, output, url: "http://127.0.0.1:" + port };
  }
  return { root, data, start };
}
