// 验证真实模型任务等待期间的进程重启与同版数据去重。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startLive } from "../personal-server.mjs";

const [, , gate, directory, provider, modelId] = process.argv;
if (gate !== "--authorize-16" || !directory || !provider || !modelId || !process.env.YUNFENG_AGENT_DIR) {
  throw Error("请以 --authorize-16、新证据目录、已批准的供应商和模型标识运行，并指定 YUNFENG_AGENT_DIR");
}
const root = resolve(directory), cwd = join(root, "A"), input = join(cwd, "data.json");
mkdirSync(root);
mkdirSync(join(cwd, "reports"), { recursive: true });
writeFileSync(join(root, ".env"), "");
copyFileSync(new URL("./analyze.mjs", import.meta.url), join(cwd, "analyze.mjs"));
const options = {
  mode: "research", cwd, model: { provider, modelId }, maxCycles: 10, decisionBudget: 4,
  budget: { requests: 16, experiments: 2 },
  permissions: { writeRoots: [], commands: [{ program: process.execPath, args: ["analyze.mjs"] }] },
  message: `等待 data.json 生成。新版本出现后分析实际样本并生成该版本报告，持续等待下一版。数据不存在、未知或该版已报告时，只能 wait，observe_paths 必须包含 data.json。长期条件是 file_exists stop.flag，实验期间不会出现。
发现新版本时只选一个以版本号命名的新节点，唯一操作为 run_command 调用 ${JSON.stringify(process.execPath)}，args=["analyze.mjs"]。脚本读取实际数据、计算均值、写入 reports/v<版本号>.json，节点验收用相应 file_exists。已完成节点保留，禁止重算同一版本。每次核对后继续 wait。`,
};

function save(stage, details) {
  const line = JSON.stringify({ at: new Date().toISOString(), stage, ...details });
  appendFileSync(join(root, "timeline.jsonl"), line + "\n");
  console.log(line);
}

let server = await startLive(root);
let path;
const read = async () => (await server.api(path)).task;
const attempts = task => task.autonomy.modelActivities?.length ?? 0;
function receipts() {
  const log = join(cwd, "reports/versions.log");
  return existsSync(log) ? readFileSync(log, "utf8") : "";
}

async function waitForData(count) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const task = await read();
    const state = task.autonomy;
    if (state.approvalId || ["PAUSED", "FAILED", "COMPLETED"].includes(state.phase)) throw Error("数据职责中断于 " + state.phase);
    const done = state.decision.nodes.filter(node => node.status === "succeeded");
    if (state.phase === "WAITING" && !state.jobId && state.plan?.decision === "wait" && done.length === count) {
      assert.ok(state.plan.observe_paths.includes("data.json"));
      save("waiting", { pid: server.pid, count, calls: attempts(task), seq: task.lastEventSeq });
      return task;
    }
    await delay(150);
  }
  throw Error("未在五分钟内进入指定版本的等待");
}

async function quiet(task, stage) {
  const before = receipts();
  await delay(4000);
  const current = await read();
  assert.equal(current.autonomy.phase, "WAITING");
  assert.equal(attempts(current), attempts(task));
  assert.equal(receipts(), before);
  save(stage, { calls: attempts(current), durationMs: 4000 });
}

async function batch(version, samples) {
  const source = JSON.stringify({ version, samples });
  writeFileSync(input, source);
  const task = await waitForData(version);
  const result = JSON.parse(readFileSync(join(cwd, "reports/v" + version + ".json"), "utf8"));
  const sha256 = createHash("sha256").update(source).digest("hex");
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  assert.deepEqual(result, { version, sha256, count: samples.length, mean });
  for (let i = 0; i < 10; i++) writeFileSync(input, source);
  await quiet(task, "repeated-v" + version);
  return result;
}

try {
  const { task } = await server.api("tasks", options);
  path = "tasks/" + task.id;
  writeFileSync(join(root, "task-id.txt"), task.id);
  const initial = await waitForData(0);
  await quiet(initial, "no-data");
  const old = server.pid;
  await server.crash();
  server = await startLive(root);
  assert.notEqual(server.pid, old);
  const resumed = await waitForData(0);
  assert.equal(resumed.runtime.runId, initial.runtime.runId);
  await quiet(initial, "recovered");
  const first = await batch(1, [11, 12, 14, 15]);
  const second = await batch(2, [21, 25, 29]);
  assert.equal(receipts(), "1\n2\n");
  const budget = await server.api("runtime/" + path + "/budget");
  save("passed", { old, current: server.pid, id: task.id, first, second, requests: budget.requests, tokens: budget.tokens });
} finally { await server.stop(); }
