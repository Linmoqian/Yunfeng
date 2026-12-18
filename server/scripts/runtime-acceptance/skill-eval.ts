// 在独立服务预演或显式运行六次上限的 Pi 对照，不加载真实项目，不发布技能。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const [mode, directory, provider, modelId] = process.argv.slice(2);
if (!directory || !provider || !modelId || !["--preview", "--authorize-6"].includes(mode!)) {
  throw Error("参数为 --preview 或 --authorize-6、全新证据目录、已批准的提供方和模型标识");
}
const live = mode === "--authorize-6";
if (live && !process.env.YUNFENG_AGENT_DIR) throw Error("需显式指定已配置的只读模型目录");
const root = resolve(directory);
mkdirSync(root, { mode: 0o700 });
const cwd = join(root, "project");
const agent = live ? resolve(process.env.YUNFENG_AGENT_DIR!) : join(root, "agent");
if (!live) mkdirSync(agent);
assert.ok(statSync(agent).isDirectory());
mkdirSync(cwd);
const envFile = join(root, "empty.env");
writeFileSync(envFile, "");
const method = "先确认读数是否已撤回，再交叉检查批次与来源编号，最后检查有效值是否缺失。";
const name = "isolated-reading-review";

function launch() {
  const entry = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
  const locks = ["auth.json", "settings.json", "models.json"].map(item => "--allow-fs-write=" + join(agent, item + ".lock"));
  return spawn(process.execPath, [
    "--permission", "--allow-fs-read=*", "--allow-fs-write=" + root, ...locks,
    "--allow-worker", "--allow-child-process", "--allow-addons",
    "--import", import.meta.resolve("tsx"), entry, "--port", "0",
  ], {
    cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, TMPDIR: root, TEMP: root, TMP: root, YUNFENG_RUNTIME_HOME: root, YUNFENG_ENV_FILE: envFile,
      YUNFENG_DATA_DIR: join(root, "data"), YUNFENG_AGENT_DIR: agent,
    },
  });
}

function ready(child: ChildProcess) {
  return new Promise<number>((accept, reject) => {
    const timer = setTimeout(() => reject(Error("隔离服务启动超时")), 45_000);
    let response = "", denied = false;
    child.stderr!.on("data", chunk => { denied ||= String(chunk).includes("ERR_ACCESS_DENIED"); });
    child.once("error", () => { clearTimeout(timer); reject(Error("启动隔离服务失败")); });
    child.once("close", () => { clearTimeout(timer); reject(Error(denied ? "隔离文件权限阻止服务启动" : "隔离服务未就绪")); });
    child.stdout!.on("data", chunk => {
      response = (response + String(chunk)).slice(-4096);
      const port = response.match(/PI_SERVER_READY (\d+)\r?\n/);
      if (port) { clearTimeout(timer); accept(Number(port[1])); }
    });
  });
}

function client(port: number) {
  return async (path: string, body?: object) => {
    const response = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
      method: body ? "POST" : "GET", body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(130_000),
    });
    if (!response.ok) throw Error("隔离验收请求未成功，HTTP " + response.status);
    return response.json();
  };
}

async function paused(api: ReturnType<typeof client>, id: string) {
  const limit = Date.now() + 30_000;
  while (Date.now() < limit) {
    const { task } = await api("tasks/" + id);
    if (task.autonomy.phase === "PAUSED") return task.autonomy.modelActivities ?? [];
    await delay(75);
  }
  throw Error("未取得暂停中的隔离任务");
}

async function run(port: number) {
  const api = client(port);
  assert.equal((await api("tasks")).total, 0);
  const { task } = await api("tasks", {
    mode: "research", message: "仅用于合成读数对照，保持暂停", cwd, maxCycles: 1,
    model: { provider: "unset-" + randomUUID(), modelId: "unused" },
    budget: { requests: 6, retries: 0, experiments: 0, concurrency: 1 },
  });
  const taskId = task.id;
  assert.equal((await paused(api, taskId)).length, 0);
  await api("tasks/" + taskId + "/commands", { type: "setModel", provider, modelId });
  const manage = (action: string, fields: object) => api("runtime/skills", { action, name, taskId, ...fields });
  const { pin, version } = await manage("draft", { method, expectedVersion: 0 });
  const input = { digest: pin.digest, expectedVersion: version };
  const preview = await manage("preview", input);
  assert.equal(preview.requests, 0);
  const report = live ? (await manage("evaluate", { ...input, maxRequests: 6 })).assessment : preview;
  const rows = await paused(api, taskId);
  assert.equal(rows.length, report.requests);
  assert.ok(rows.length <= 6);
  assert.equal((await manage("inspect", {})).active, undefined);
  const receipts = rows.map(({ status, usage }: { status: string; usage?: object }) => ({ status, usage }));
  const result = { ...report, provider, modelId, source: "synthetic", digest: pin.digest, published: false, receipts };
  writeFileSync(join(root, "assessment.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

const child = launch();
try { await run(await ready(child)); }
finally {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, "exit");
    child.kill("SIGTERM");
    await stopped;
  }
}
