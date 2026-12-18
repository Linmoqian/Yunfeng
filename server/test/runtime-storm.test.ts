// 从科研公开入口复放重复信号、真实作业终态和并行控制操作。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";
import { readBudget } from "../src/runtime/storage/budget.js";
import { selection, until, wait } from "./runtime-inference-lab.js";

const data = "README.md";
const report = "report.json";
const request = {
  decision: "act", reason: "基线必须由工程师批准一次",
  steps: [{ action: "write_file", path: report, content: "measured" }],
  success_condition: { kind: "file_exists", path: report },
};
const learning = { summary: "核验原报告", next_question: "等待新数据", knowledge_update: [] };

function memory() {
  const { rss, heapUsed } = process.memoryUsage();
  return { rss, heapUsed };
}

test("重复文件信号与作业回执不能覆盖并行暂停、重复审批或造成二次计费", { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "yunfeng-storm-"));
  const cwd = join(root, "project");
  await mkdir(cwd);
  await writeFile(join(cwd, data), "first");
  const context = createTaskContextForDataDir(join(root, "data"));
  const memories = createMemoryContextForDataDir(join(root, "data")).service;
  let pauses = 0, decisions = 0;
  const service = new ResearchService(context, memories, () => async (phase, input, signal) => {
    if (phase === "plan") return request;
    if (phase === "reflect") return learning;
    if (JSON.stringify(input).includes("暂停对照")) {
      pauses++;
      await new Promise<void>(done => signal.addEventListener("abort", () => done(), { once: true }));
      return selection;
    }
    if (++decisions === 1) return selection;
    return { ...wait, observe_paths: [data], candidates: [] };
  });
  t.after(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const main = await service.create(cwd, "只写一份报告", undefined, { maxCycles: 6, permissions: { writeRoots: [] } });
  const other = await service.create(cwd, "暂停对照", undefined, {});
  await until(() => pauses === 1 && !!main.autonomy?.approvalId);
  const approval = main.autonomy!.approvalId!;
  const stopping = service.command(other.id, { type: "abort" });
  const votes = await Promise.all(Array.from({ length: 16 }, () => service.resolve(main.id, approval, true)));
  await stopping;
  assert.equal(votes.filter(Boolean).length, 1);
  await until(() => main.autonomy?.phase === "WAITING" && !!main.autonomy.lastResult && !main.autonomy.jobId);
  assert.equal(main.autonomy?.observation?.facts.find(f => f.key === "file:" + data)?.value, "first");
  const result = main.autonomy!.lastResult!;
  const previous = readBudget(context.store.checkpoints, main);
  const calls = decisions;
  const started = performance.now();
  const checkpoint = JSON.stringify(main.autonomy);
  globalThis.gc?.();
  const samples = [memory()];
  for (let wave = 0; wave < 10; wave++) {
    for (let n = 0; n < 1000; n++) assert.equal(service.notify(main.id, [data]), true);
    const replies = await Promise.all(Array.from({ length: 100 }, () => service.receiveJob(main.id, result)));
    assert.ok(replies.every(saved => !saved));
    samples.push(memory());
    await delay(5);
  }
  await delay(300);
  assert.equal(decisions, calls);
  assert.equal(JSON.stringify(main.autonomy), checkpoint, "重复信号和终态不得追加检查点历史");
  globalThis.gc?.();
  const drained = memory();
  await writeFile(join(cwd, data), "second");
  assert.ok(service.notify(main.id, [data]));
  await until(() => decisions === calls + 1 && main.autonomy?.phase === "WAITING");
  assert.equal(await service.receiveJob(other.id, result), false);
  assert.equal(await service.receiveJob(main.id, { ...result, job_id: "earlier" }), false);
  assert.equal(other.autonomy?.phase, "PAUSED");
  assert.equal(other.autonomy?.jobActivities, undefined);
  assert.equal(other.autonomy?.lastResult, undefined);
  assert.equal(main.autonomy?.lastResult?.job_id, result.job_id);
  assert.equal(await readFile(join(cwd, report), "utf8"), "measured");
  const current = readBudget(context.store.checkpoints, main);
  assert.equal(current.experiments.used, 1);
  assert.deepEqual(current.entries, previous.entries);
  assert.equal(current.decision.spent, previous.decision.spent);
  if (globalThis.gc) assert.ok(drained.heapUsed - samples[0]!.heapUsed < 64 * 1024 * 1024);
  t.diagnostic(JSON.stringify({ signals: 10000, receipts: 1000, decisions, ms: performance.now() - started, drained, samples }));
});
