// 验证议题工作流的并发、子任务依赖、产物和停止语义。
// Created on 2026-12-02
// @author: https://github.com/Linmoqian

import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createWorkflowRuns, type WorkflowIssue } from "../src/features/taskboard/workflow/runner.ts";

const issues: WorkflowIssue[] = [
  { id: "one", identifier: "#1", title: "归档入口", status: "todo" },
  { id: "two", identifier: "#2", title: "偏好设置", status: "in_progress" },
  { id: "three", identifier: "#3", title: "通知列表", status: "todo" },
];
const input = { projectId: "example", projectName: "示例", cwd: "example", issues, concurrency: 2 };

function terminalRun(runs: ReturnType<typeof createWorkflowRuns>) {
  return new Promise<NonNullable<ReturnType<typeof runs.get>>>((resolve) => {
    const unsubscribe = runs.subscribe(() => {
      const run = runs.get(input.projectId);
      if (!run?.finishedAt) return;
      unsubscribe();
      resolve(run);
    });
  });
}

test("限制并发并把各议题的真实方案传给对应的独立审阅", async () => {
  let active = 0;
  let peak = 0;
  const calls: string[] = [];
  const runs = createWorkflowRuns(async ({ title, prompt, onTask }) => {
    const review = title.startsWith("独立审阅");
    const name = title.split(" · ")[1];
    calls.push(title);
    onTask(`agent-${calls.length}`);
    if (review) assert.match(prompt, new RegExp(`完成 ${name} 的方案`));
    active += 1;
    peak = Math.max(peak, active);
    await nextTurn();
    active -= 1;
    return { text: review ? `审阅 ${name}` : `完成 ${name} 的方案`, tokens: 9 };
  });
  const done = terminalRun(runs);
  runs.start(input);
  assert.throws(() => runs.start(input), /已有工作流/);
  assert.equal(runs.get("other"), null);
  const run = await done;
  assert.equal(run.status, "completed");
  assert.equal(peak, 2);
  assert.ok(calls.slice(0, 3).every((title) => title.startsWith("实施规划")));
  assert.equal(run.stages.find((stage) => stage.id === "review")?.items[2].tokens, 9);
  assert.match(run.artifacts[0].content, /待办事项 2 条/);
  assert.match(run.artifacts[0].content, /审阅 通知列表/);
});

test("保留部分失败的阶段和报告，继续审阅取得方案的议题", async () => {
  const runs = createWorkflowRuns(async ({ title }) => {
    if (title === "实施规划 · 归档入口") throw new Error("模型暂不可用");
    return { text: `结果 ${title}` };
  });
  const done = terminalRun(runs);
  runs.start(input);
  const run = await done;
  assert.equal(run.status, "failed");
  assert.equal(run.stages.find((stage) => stage.id === "review")?.items[0].status, "cancelled");
  assert.match(run.artifacts[0].content, /模型暂不可用/);
  assert.match(run.artifacts[0].content, /独立审阅 · 偏好设置/);
});

test("停止会等待进行中的代理，并且不会调度排队的议题", async () => {
  let calls = 0;
  const runs = createWorkflowRuns(async ({ signal }) => {
    calls += 1;
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    await nextTurn();
    signal.throwIfAborted();
    return { text: "未停止" };
  });
  const done = terminalRun(runs);
  runs.start({ ...input, concurrency: 1 });
  runs.stop(input.projectId);
  assert.equal(runs.get(input.projectId)?.status, "stopping");
  assert.throws(() => runs.start(input), /已有工作流/);
  const run = await done;
  assert.equal(calls, 1);
  assert.equal(run.status, "cancelled");
  assert.deepEqual(run.stages.find((stage) => stage.id === "plan")?.items.map((item) => item.status), Array(3).fill("cancelled"));
  assert.equal(run.artifacts.length, 0);
});

test("停止请求失败时保留代理标识和真实错误", async () => {
  const runs = createWorkflowRuns(async ({ signal, onTask }) => {
    onTask("active-task");
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    throw new Error("无法确认会话已停止");
  });
  const done = terminalRun(runs);
  runs.start({ ...input, concurrency: 1 });
  runs.stop(input.projectId);
  const run = await done;
  assert.equal(run.status, "failed");
  assert.equal(run.error, "无法确认会话已停止");
  assert.equal(run.stages.find((stage) => stage.id === "plan")?.items[0].taskId, "active-task");
});
