/* 验证科研执行器在派发前检查指标验收来源及正常产物写入。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MemoryService } from "../src/plugins/memory/service.js";
import { MemoryStore } from "../src/plugins/memory/store.js";
import { ProjectCore } from "../src/research/core.js";
import { createDecision } from "../src/research/decision/engine.js";
import { JobExecutor } from "../src/research/executor.js";
import type { Condition, Plan, Result, Step } from "../src/research/types.js";
import { TaskStore } from "../src/task/task-store.js";

const metric: Condition = { kind: "metric", path: "reports/metrics.json", key: "accuracy", operator: ">=", value: 0.93 };

test("作业在执行任何步骤前拦截对指标文件的覆盖或精确修改", async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-metric-evidence-"));
  const jobs = new JobExecutor();
  try {
    const initial = '{"accuracy":0.8}';
    const metrics = join(root, metric.path);
    await mkdir(join(root, "reports"));
    await writeFile(metrics, initial);
    const changes: Step[] = [
      { action: "write_file", path: metric.path, content: '{"accuracy":0.99}' },
      { action: "write_file", path: "./reports/metrics.json", content: '{"accuracy":0.99}' },
      { action: "patch_file", path: "reports/temporary/../metrics.json", old_text: "0.8", new_text: "0.99" },
    ];
    if (process.platform === "win32") changes.push({ action: "write_file", path: "REPORTS\\METRICS.JSON", content: '{"accuracy":0.99}' });
    for (const [index, change] of changes.entries()) {
      const plan: Plan = { decision: "act", reason: "尝试写入验收指标",
        steps: [{ action: "write_file", path: "unrelated.txt", content: "未派发" }, change], success_condition: metric };
      const result = await new Promise<Result>((resolve) => jobs.start(`blocked-${index}`, root, plan, async (value) => resolve(value)));
      assert.equal(result.status, "failed");
      assert.match(result.output ?? "", /指标验收文件/);
      assert.equal(result.evaluation, undefined);
      assert.equal(await readFile(metrics, "utf8"), initial);
      await assert.rejects(readFile(join(root, "unrelated.txt")), { code: "ENOENT" });
    }

    const delivery: Plan = { decision: "act", reason: "保存普通产物",
      steps: [{ action: "write_file", path: metric.path, content: initial }], success_condition: { kind: "file_exists", path: metric.path } };
    const delivered = await new Promise<Result>((resolve) => jobs.start("file-delivery", root, delivery, async (value) => resolve(value)));
    assert.equal(delivered.status, "succeeded");
    assert.equal(delivered.evaluation?.passed, true);

    const sibling = "reports/metrics.json.bak";
    const separate: Plan = { decision: "act", reason: "保存另一个文件",
      steps: [{ action: "write_file", path: sibling, content: "参考数据" }], success_condition: metric };
    const evaluated = await new Promise<Result>((resolve) => jobs.start("sibling-output", root, separate, async (value) => resolve(value)));
    assert.equal(evaluated.status, "failed");
    assert.equal(evaluated.evaluation?.actual, 0.8);
    assert.equal(await readFile(join(root, sibling), "utf8"), "参考数据");
  } finally {
    await jobs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("科研执行在子任务为普通文件验收时仍保护长期指标来源", async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-mission-evidence-"));
  const jobs = new JobExecutor();
  try {
    const cwd = join(root, "project");
    const dataDir = join(root, "data");
    await mkdir(join(cwd, "reports"), { recursive: true });
    const store = new TaskStore({ dataDir });
    const task = store.create({ sessionId: "research-evidence", cwd, title: "核验长期指标", source: "task" });
    const tree = createDecision(task.title);
    tree.mission.condition = metric;
    store.update(task.id, (state) => {
      state.mode = "research";
      state.autonomy = {
        schemaVersion: 1, goal: task.title, phase: "EXECUTING", cycle: 0, maxCycles: 20, reason: "执行",
        permissions: { commands: [], writeRoots: ["reports"] }, decision: tree, jobId: "mission-guard",
      };
    });
    const plan: Plan = { decision: "act", reason: "普通报告交付",
      steps: [{ action: "write_file", path: "./reports/metrics.json", content: '{"accuracy":0.99}' },
        { action: "write_file", path: "reports/delivery.txt", content: "交付" }],
      success_condition: { kind: "file_exists", path: "reports/delivery.txt" },
    };
    const result = await new Promise<Result>((resolve, reject) => {
      const core = new ProjectCore(() => task, async () => { throw new Error("验收无需调用模型"); },
        new MemoryService(new MemoryStore({ dataDir })), jobs, new AbortController().signal, async (value) => resolve(value));
      void core.execute(plan).catch(reject);
    });
    assert.equal(result.status, "failed");
    assert.match(result.output ?? "", /指标验收文件/);
    await assert.rejects(readFile(join(cwd, metric.path)), { code: "ENOENT" });
    await assert.rejects(readFile(join(cwd, "reports/delivery.txt")), { code: "ENOENT" });
  } finally {
    await jobs.close();
    await rm(root, { recursive: true, force: true });
  }
});
