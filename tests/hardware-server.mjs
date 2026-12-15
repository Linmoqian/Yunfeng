// 使用临时任务目录启动真实 Server，供硬件跨栈测试使用。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function start(t, executable, station = false, seed = async () => {}, readStation, reuseHome) {
  const home = reuseHome ?? await mkdtemp(join(tmpdir(), "yf-hardware-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, YUNFENG_RUNTIME_HOME: home,
    YUNFENG_DATA_DIR: join(home, "data"), YUNFENG_AGENT_DIR: join(home, "agent") };
  await seed(env.YUNFENG_DATA_DIR);
  const args = ["--import", "tsx", "src/index.ts", "--port", "0"];
  if (executable) args.push("--hardware-bin", executable);
  if (readStation) args.push("--read-station", readStation);
  if (station) args.push("--station-home", home);
  const server = spawn(process.execPath, args, { cwd: new URL("../server/", import.meta.url),
    env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(server, "close");
  t.after(async () => {
    server.kill();
    await closed;
    if (!reuseHome) await rm(home, { recursive: true, force: true, maxRetries: 5 });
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

export async function seedTasks(root) {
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
