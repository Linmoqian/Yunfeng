/* 自主闭环的核心验收：真实作业、事件等待、权限、中断恢复和取消。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TaskStore } from "../src/task/task-store.js";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";
import { JobExecutor } from "../src/research/executor.js";
import { planAuthorized } from "../src/research/core.js";
import { projectPath, evaluate } from "../src/research/project.js";
import { parsePlan } from "../src/research/validation.js";
import type { Reasoner } from "../src/research/reasoner.js";
import type { Condition, Plan, ResearchPhase, Result } from "../src/research/types.js";
import type { TaskState } from "../src/task/types.js";
import { researchComponents, type ResearchPatch, type ResearchSnapshot } from "../src/research/components.js";

const condition = { kind: "metric" as const, path: ".lin/experiments/metrics.json", key: "accuracy", operator: ">=" as const, value: 0.93 };
const learning = { summary: "指标已通过实测条件，原因仍需后续实验验证", knowledge_update: [{ key: "accuracy", value: "本轮观测到 0.934" }], next_question: "独立数据是否可复现？" };
const measurement = { program: process.execPath, args: ["measure.mjs"] };
async function writeMeasurement(cwd: string, accuracy: number): Promise<void> {
  const result = JSON.stringify({ accuracy });
  await writeFile(join(cwd, measurement.args[0]!),
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(condition.path)}, ${JSON.stringify(result)});\n`);
}
async function fixture(reasoner: Reasoner, missionCondition: Condition = condition, strategy?: Reasoner) {
  const root = await mkdtemp(join(tmpdir(), "yf-research-"));
  await mkdir(join(root, "project/.lin/experiments"), { recursive: true });
  const cwd = await realpath(join(root, "project"));
  const context = createTaskContextForDataDir(join(root, "data"));
  const memory = createMemoryContextForDataDir(join(root, "data")).service;
  const selectedModels: (TaskState["model"])[] = [];
  const service = new ResearchService(context, memory, (_cwd, model) => {
    selectedModels.push(model);
    return async (phase, data, signal) => {
      if (phase !== "decide") return reasoner(phase, data, signal);
      if (strategy) return strategy(phase, data, signal);
      return { decision: "select", reason: "先核验目标", mission_condition: missionCondition, candidates: [{ key: "verify", parent: "mission", objective: "核验本地实验", kind: "execute", confidence: 0.9, cost: 0.1, expected_gain: 0.8 }] };
    };
  });
  const phase = (expected: ResearchPhase, minCycle = 0) => new Promise<TaskState>((resolve) => {
    const stop = context.hub.subscribeGlobal((event) => {
      const state = context.store.get(event.taskId)!;
      if (state.autonomy?.phase === expected && state.autonomy.cycle >= minCycle) { stop(); resolve(state); }
    });
  });
  return { root, cwd, context, memory, service, phase, selectedModels, close: async () => { await service.close(); await rm(root, { recursive: true, force: true }); } };
}

test("execute 读取真实报告发布科研组件，完成与暂停恢复保留验收且不重复播报结论", { timeout: 10000 }, async () => {
  const patch: ResearchPatch = { source: condition.path, progress: { label: "实验", current: "done", total: "total" }, metrics: [{ label: "准确率", key: "accuracy" }], conclusion: { summary: "summary", details: "details" } };
  const report = { accuracy: 0.934, done: 2, total: 2, summary: "本轮达到目标，泛化能力仍待验证。", details: "本机真实命令产物" };
  const program = process.execPath;
  const args = ["-e", `require('node:fs').writeFileSync('${condition.path}', ${JSON.stringify(JSON.stringify(report))})`];
  let plans = 0;
  const ctx = await fixture(async (phase) => {
    if (phase === "reflect") return learning;
    plans += 1;
    return { decision: "act", reason: "运行后发布报告", steps: [{ action: "focus_component", component: "research-graph", target: "current" }, { action: "run_command", program, args }, { action: "update_component", component: "research", patch }, { action: "update_component", component: "research", patch }], success_condition: condition };
  });
  try {
    const completed = ctx.phase("COMPLETED");
    const task = await ctx.service.create(ctx.cwd, "核验并展示实验", undefined, { permissions: { commands: [{ program, args }] } });
    await completed;
    const receipts = ctx.context.store.readEvents(task.id, 0).filter((event) => event.type === "tool_finished");
    assert.equal(receipts.length, 6);
    assert.equal(new Set(receipts.map((event) => (event.data as { callId: string }).callId)).size, 6);
    assert.equal(receipts.filter((event) => (event.data as { name: string }).name === "terminal").length, 1);
    assert.equal(receipts.filter((event) => (event.data as { name: string }).name === "research_acceptance").length, 2);
    const snapshot = structuredClone(task.autonomy!.component!);
    const experiment = task.autonomy!.decision!.nodes.find((n) => n.jobId === snapshot.state.jobId)!;
    assert.deepEqual(experiment.report, snapshot);
    assert.equal(experiment.reflection, learning.summary);
    assert.equal(snapshot.revision, 2); // 相同报告只发布一次，实际验收再递增一次。
    assert.equal(snapshot.state.progress!.current, 2);
    assert.equal(snapshot.state.metrics[0]!.value, report.accuracy);
    assert.equal(snapshot.state.conclusion!.summary, report.summary);
    assert.equal(snapshot.result!.job_id, snapshot.state.jobId);
    assert.equal(snapshot.result!.evaluation!.passed, true);
    assert.match(snapshot.result!.output!, /INTERACTION_UNAVAILABLE/);
    assert.notEqual(task.autonomy!.lastResult!.job_id, snapshot.state.jobId);
    assert.ok(!ctx.service.conversation(task.id).context.messages.some((m) => m!.role === "assistant" && m!.content.startsWith("实验结论：")));
    assert.equal(task.autonomy!.learning!.summary, learning.summary);
    const persisted = new TaskStore({ dataDir: join(ctx.root, "data") }).get(task.id)!;
    assert.deepEqual(persisted.autonomy.component, snapshot);
    await ctx.service.pause(task.id, "测试暂停");
    const resumed = ctx.phase("COMPLETED");
    await ctx.service.resume(task.id); await resumed;
    assert.equal(plans, 1);
    assert.deepEqual(task.autonomy!.component, snapshot);
    const other = await ctx.service.create(ctx.cwd, "另一独立科研任务", undefined, {});
    assert.equal(other.autonomy!.component, undefined);
  } finally { await ctx.close(); }
});

test("科研组件原子拒绝伪造数值、非法报告与身份字段；组件步骤不扩大命令权限", { timeout: 10000 }, async () => {
  const ctx = await fixture(async () => ({ decision: "wait", reason: "等待", steps: [] }));
  let snapshot: ResearchSnapshot | undefined;
  const controller = new AbortController();
  const patch: ResearchPatch = { source: condition.path, metrics: [{ label: "准确率", key: "accuracy" }] };
  const client = researchComponents(ctx.cwd, "job-a", () => snapshot, async (state) => snapshot = { component: "research", revision: (snapshot?.revision ?? 0) + 1, state }, controller.signal);
  try {
    await writeFile(join(ctx.cwd, condition.path), '{"accuracy":0.934}');
    await client.patch("research", patch);
    const before = structuredClone(snapshot);
    await writeFile(join(ctx.cwd, condition.path), '{"accuracy":"0.99"}');
    await assert.rejects(client.patch("research", patch), /有限数值/);
    await assert.rejects(client.patch("research", { ...patch, source: "../outside.json" }), /越界/);
    await assert.rejects(client.patch("research", { ...patch, source: ".env" }), /敏感/);
    await assert.rejects(client.patch("research", { ...patch, taskId: "other" } as ResearchPatch), /未知字段/);
    await assert.rejects(client.patch("research", { ...patch, evaluation: { passed: true } } as ResearchPatch), /未知字段/);
    await assert.rejects(client.patch("research", { source: condition.path, metrics: [{ label: "伪造", key: 0.99 }] } as unknown as ResearchPatch), /文本字段/);
    await assert.rejects(client.open("research"), /仅支持/);
    assert.deepEqual(snapshot, before);
    const task = await ctx.service.create(ctx.cwd, "权限验证", undefined, {});
    const step = { action: "update_component" as const, component: "research" as const, patch };
    assert.equal(await planAuthorized(task, { decision: "act", reason: "展示", steps: [step], success_condition: condition }), true);
    assert.equal(await planAuthorized(task, { decision: "act", reason: "未授权命令", steps: [step, { action: "run_command", program: "node", args: ["unknown.mjs"] }], success_condition: condition }), false);
    controller.abort();
    await assert.rejects(client.patch("research", patch), /aborted/);
    assert.deepEqual(snapshot, before);
  } finally { await ctx.close(); }
});

test("真实实验完成事件驱动反思、候选记忆和下一轮实测验收", { timeout: 10000 }, async () => {
  let decisions = 0;
  const phases: ResearchPhase[] = [];
  const program = process.execPath;
  const args = ["-e", "require('node:fs').writeFileSync('.lin/experiments/metrics.json', JSON.stringify({accuracy:0.934}))"];
  const ctx = await fixture(async (phase) => phase === "reflect" ? learning : {
    decision: ++decisions === 1 ? "act" : "complete", reason: "用项目结果核验指标",
    steps: decisions === 1 ? [{ action: "run_command", program, args }] : [], success_condition: condition,
  });
  ctx.context.hub.subscribeGlobal((e) => { const p = ctx.context.store.get(e.taskId)?.autonomy?.phase; if (p) phases.push(p); });
  try {
    const completed = ctx.phase("COMPLETED");
    const task = await ctx.service.create(ctx.cwd, "accuracy 至少 0.93", undefined, { permissions: { commands: [{ program, args }] } });
    const state = await completed;
    assert.equal(state.id, task.id);
    assert.equal(state.autonomy!.lastResult!.evaluation!.actual, 0.934);
    assert.ok(phases.includes("WAITING") && phases.includes("REFLECTING"));
    assert.equal(decisions, 1);
    assert.equal(state.autonomy!.decision!.nodes[0]!.status, "succeeded");
    assert.equal(ctx.memory.list({ projectKey: ctx.cwd })[0]?.confidence, "candidate");
    assert.equal(JSON.parse(await readFile(join(ctx.cwd, condition.path), "utf8")).accuracy, 0.934);
    assert.ok(ctx.service.conversation(task.id).context.messages.length >= 5);
    const messages = ctx.service.conversation(task.id).context.messages;
    assert.ok(messages.some((message) => message!.role === "tool" && message!.content.startsWith("实验结果：")));
    assert.deepEqual(messages.filter((message) => message!.role === "assistant").map((message) => message!.content), [
      `实验结论：${learning.summary}`, "研究完成：目标验收条件已通过。",
    ]);
    assert.equal(state.autonomy!.learning!.next_question, learning.next_question);
    assert.ok(ctx.context.store.readEvents(task.id, 0).some((event) => event.type === "message_completed"
      && (event.data as { message: { role: string; content: string } }).message.role === "tool"
      && (event.data as { message: { content: string } }).message.content.startsWith("实验结果：")));
    await ctx.context.hub.emit(task.id, "message_completed", { message: { id: "old-plan", role: "assistant", content: "计划：旧任务的内部 Hook 记录" } });
    assert.equal(ctx.service.conversation(task.id).context.messages.at(-1)!.role, "tool");
    const original = ctx.context.store.readEvents(task.id, 0).at(-1)!;
    assert.equal((original.data as { message: { role: string } }).message.role, "assistant");
  } finally { await ctx.close(); }
});

test("等待期间不轮询模型，文件事件唤醒后继续验收", { timeout: 10000 }, async () => {
  let plans = 0;
  const ctx = await fixture(async (phase, context) => {
    if (phase === "reflect") return learning;
    plans += 1;
    const hasMetrics = (context as { state: { facts: { key: string; value: unknown }[] } }).state.facts.some((f) => f.key === `file:${condition.path}` && typeof f.value === "string");
    return { decision: hasMetrics ? "complete" : "wait", reason: "等待实验结果文件", steps: [], ...(hasMetrics ? { success_condition: condition } : {}), observe_paths: [condition.path] };
  });
  try {
    const waiting = ctx.phase("WAITING");
    await ctx.service.create(ctx.cwd, "核验外部实验", undefined, {});
    await waiting;
    assert.equal(plans, 1);
    const completed = ctx.phase("COMPLETED");
    await writeFile(join(ctx.cwd, condition.path), JSON.stringify({ accuracy: 0.934 }));
    await completed;
    assert.equal(plans, 1);
  } finally { await ctx.close(); }
});

test("执行前阻断越界、链接和未授权命令，不将字符串指标视为达标", { timeout: 10000 }, async () => {
  const ctx = await fixture(async () => ({ decision: "wait", reason: "等待", steps: [] }));
  try {
    const task = await ctx.service.create(ctx.cwd, "实验", undefined, {});
    const plan: Plan = { decision: "act", reason: "尝试命令", steps: [{ action: "run_command", program: "node", args: ["-e", "0"] }], success_condition: condition };
    assert.equal(await planAuthorized(task, plan), false);
    await assert.rejects(projectPath(ctx.cwd, "../outside"), /越界/);
    await symlink(ctx.root, join(ctx.cwd, "link"));
    await assert.rejects(projectPath(ctx.cwd, "link/result.json"), /符号链接/);
    await writeFile(join(ctx.cwd, condition.path), '{"accuracy":"0.99"}');
    assert.equal((await evaluate(ctx.cwd, condition)).passed, false);
    assert.throws(() => parsePlan({ decision: "act", reason: "无验收", steps: plan.steps }), /验收/);
    assert.throws(() => parsePlan({ ...plan, steps: [{ action: "write_file", path: "large.txt", content: "中".repeat(30000) }] }), /64 KiB/);
    assert.throws(() => parsePlan({ ...plan, steps: [{ action: "write_file", path: "config.json", content: { value: 1 } }] }), /文本字符串/);
  } finally { await ctx.close(); }
});

test("真实文件 Hook 交给决策层判断价值，无需行动时不调用 Pi 规划", { timeout: 10000 }, async () => {
  let decisions = 0;
  const contexts: { state: { facts: { key: string; value: unknown }[]; events: unknown[] } }[] = [];
  const ctx = await fixture(async () => { throw new Error("无需行动，不应调用 Pi"); }, condition, async (_phase, data) => {
    decisions += 1; contexts.push(data as typeof contexts[number]);
    return { decision: "wait", reason: "文件变化没有足够行动价值", mission_condition: condition, candidates: [], observe_paths: ["README.md"] };
  });
  try {
    await writeFile(join(ctx.cwd, "README.md"), "before");
    const waiting = ctx.phase("WAITING");
    const task = await ctx.service.create(ctx.cwd, "等待值得执行的实验", undefined, {});
    await waiting;
    assert.equal(decisions, 1);
    assert.equal(task.autonomy!.trigger!.signals[0]!.hook, "lifecycle");
    const again = ctx.phase("WAITING", 2);
    await writeFile(join(ctx.cwd, "unrelated.tmp"), "ignored");
    await writeFile(join(ctx.cwd, "README.md"), "before");
    await writeFile(join(ctx.cwd, "README.md"), "after");
    await again;
    assert.equal(decisions, 2); assert.equal(task.autonomy!.cycle, 2);
    assert.equal(contexts[1]!.state.facts.find((f) => f.key === "file:README.md")!.value, "after");
    assert.ok(contexts[1]!.state.events.some((e) => (e as { hook?: string }).hook === "file"));
    assert.equal(task.autonomy!.decision!.budget.spent, 0);
    assert.equal(task.autonomy!.jobId, undefined);
  } finally { await ctx.close(); }
});

test("等待目标父目录不存在时，创建目录事件重绑监听后继续验收", { timeout: 10000 }, async () => {
  const target = { ...condition, path: "future/deep/metrics.json" };
  const ctx = await fixture(async (phase) => phase === "reflect" ? learning : ({ decision: "wait", reason: "等待结果", steps: [], observe_paths: [target.path] }), target);
  try {
    const waiting = ctx.phase("WAITING");
    await ctx.service.create(ctx.cwd, "等待未来实验指标", undefined, {});
    await waiting;
    const complete = ctx.phase("COMPLETED");
    await mkdir(join(ctx.cwd, "future/deep"), { recursive: true });
    await writeFile(join(ctx.cwd, target.path), '{"accuracy":0.934}');
    await complete;
  } finally { await ctx.close(); }
});

test("重启后未知作业暂停，继续时反思中断结果而不重放命令", { timeout: 10000 }, async () => {
  let reflections = 0;
  const ctx = await fixture(async (phase, data) => {
    if (phase === "reflect") { reflections += 1; assert.equal((data as { result: Result }).result.status, "interrupted"); return learning; }
    return { decision: "wait", reason: "核对已有实验文件", steps: [] };
  });
  try {
    const state = ctx.context.store.create({ sessionId: "research-restart", cwd: ctx.cwd, title: "恢复", source: "task" });
    ctx.context.store.update(state.id, (s) => { s.mode = "research"; s.autonomy = { schemaVersion: 1, goal: "恢复实验", phase: "WAITING", cycle: 1, maxCycles: 20, reason: "执行中", jobId: "old-job", permissions: { commands: [], writeRoots: [".lin/experiments"] }, component: { component: "research", revision: 1, state: { jobId: "old-job", source: "report.json", updatedAt: "2026-10-16T00:00:00Z", metrics: [{ label: "进度", value: 1 }] } } }; });
    ctx.service.recover();
    assert.equal(state.autonomy?.phase, "PAUSED");
    assert.equal(state.autonomy?.result?.status, "interrupted");
    assert.equal(state.autonomy?.component?.result?.status, "interrupted");
    assert.equal(state.autonomy?.component?.revision, 2);
    const waiting = ctx.phase("WAITING");
    await ctx.service.command(state.id, { type: "retry" });
    await waiting;
    assert.equal(reflections, 1);
    assert.equal(state.autonomy?.jobId, undefined);
    assert.equal(state.autonomy?.component?.state.metrics[0]!.value, 1);
    assert.equal(state.autonomy?.component?.result?.status, "interrupted");
  } finally { await ctx.close(); }
});

test("未授权计划展示具体步骤，批准后只执行一次，旧授权不能复用", { timeout: 10000 }, async () => {
  let decisions = 0;
  const reportCondition: Condition = { kind: "file_exists", path: "report.json" };
  const ctx = await fixture(async (phase) => phase === "reflect" ? learning : {
    decision: ++decisions === 1 ? "act" : "complete", reason: "生成项目报告",
    steps: decisions === 1 ? [{ action: "write_file", path: "report.json", content: '{"accuracy":0.934}' }] : [],
    success_condition: reportCondition,
  }, reportCondition);
  try {
    const requested = new Promise<TaskState>((resolve) => {
      const stop = ctx.context.hub.subscribeGlobal((e) => {
        const task = ctx.context.store.get(e.taskId)!;
        if (task.autonomy?.approvalId) { stop(); resolve(task); }
      });
    });
    await ctx.service.create(ctx.cwd, "生成并核对报告", undefined, {});
    const task = await requested;
    const requestId = task.autonomy!.approvalId!;
    assert.match(ctx.context.store.listInterventions(task.id)[0]!.message, /report\.json/);
    await assert.rejects(readFile(join(ctx.cwd, "report.json")), { code: "ENOENT" });
    const completed = ctx.phase("COMPLETED");
    assert.equal(await ctx.service.resolve(task.id, requestId, true), true);
    await completed;
    assert.equal(await ctx.service.resolve(task.id, requestId, true), false);
    assert.equal(ctx.service.conversation(task.id).context.messages.filter((m) => m!.role === "assistant" && m!.content.includes("请确认执行授权")).length, 1);
    assert.equal(task.autonomy!.authorizedPlan, undefined);
    assert.equal(JSON.parse(await readFile(join(ctx.cwd, "report.json"), "utf8")).accuracy, 0.934);
  } finally { await ctx.close(); }
});

test("取消真实长作业后回收进程并产生取消结果", { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-job-"));
  const jobs = new JobExecutor();
  const marker = join(root, "pid.json");
  let watcher: ReturnType<typeof watch>;
  const changed = new Promise<void>((resolve) => { watcher = watch(root, (_event, filename) => { if (String(filename) === "pid.json") { watcher.close(); resolve(); } }); });
  let finish!: (result: Result) => void;
  const result = new Promise<Result>((resolve) => { finish = resolve; });
  try {
    jobs.start("long", root, { decision: "act", reason: "取消验收", steps: [{ action: "run_command", program: process.execPath, args: ["-e", "const fs=require('node:fs');fs.writeFileSync('.pid.tmp',String(process.pid));fs.renameSync('.pid.tmp','pid.json');setInterval(()=>{},1000)"] }], success_condition: { kind: "file_exists", path: "pid.json" } }, async (value) => finish(value));
    await changed;
    const pid = Number(await readFile(marker, "utf8"));
    assert.ok(pid > 0);
    await jobs.cancel("long");
    assert.equal((await result).status, "cancelled");
    assert.throws(() => process.kill(pid, 0));
  } finally { watcher!.close(); await jobs.close(); await rm(root, { recursive: true, force: true }); }
});

test("子任务达标后滚动选择下一节点，长期指标达标才结束", { timeout: 10000 }, async () => {
  let decisions = 0, plans = 0;
  const ctx = await fixture(async (phase, data) => {
    if (phase === "reflect") return learning;
    plans += 1;
    const objective = (data as { node: { objective: string } }).node.objective;
    const verify = objective === "清洗标签";
    return { decision: verify ? "complete" : "act", reason: objective, steps: verify ? [] : [{ action: "run_command", ...measurement }], success_condition: { ...condition, value: verify ? 0.9 : 0.93 }, mission_complete: true };
  }, condition, async () => {
    decisions += 1;
    return { decision: "select", reason: "按收益与成本选择一个局部任务", mission_condition: condition, candidates: [
      { key: "clean", parent: "mission", objective: "清洗标签", kind: "explore", confidence: 0.9, cost: 0.1, expected_gain: 1 },
      { key: "train", parent: "mission", objective: "调整训练配置", kind: "execute", confidence: 0.8, cost: 0.1, expected_gain: 0.8 },
    ] };
  });
  try {
    await writeFile(join(ctx.cwd, condition.path), '{"accuracy":0.91}');
    await writeMeasurement(ctx.cwd, 0.934);
    const completed = ctx.phase("COMPLETED");
    const executionModel = { provider: "local", modelId: "executor" };
    const decisionModel = { provider: "local", modelId: "decision-small" };
    await ctx.service.create(ctx.cwd, "accuracy 至少 0.93", executionModel, { decisionModel, permissions: { commands: [measurement] } });
    const task = await completed;
    assert.equal(decisions, 2); assert.equal(plans, 2);
    assert.equal(task.autonomy!.cycle, 3);
    assert.deepEqual(task.autonomy!.decision!.nodes.map((n) => n.status), ["succeeded", "succeeded"]);
    assert.equal(task.autonomy!.decision!.budget.spent, 0.1);
    assert.equal(task.autonomy!.lastResult!.evaluation!.actual, 0.934);
    assert.equal(task.autonomy!.plan!.mission_complete, true);
    assert.deepEqual(ctx.selectedModels, [executionModel, decisionModel]);
    const persisted = new TaskStore({ dataDir: join(ctx.root, "data") }).get(task.id)!;
    assert.equal(persisted.autonomy.decision.budget.spent, 0.1);
    assert.equal(persisted.autonomy.decision.nodes[0].attempts, 1);
    assert.deepEqual(persisted.autonomy.decision.horizon, []);
  } finally { await ctx.close(); }
});

test("连续失败耗尽节点尝试后暂停，模型重新提案不能重置次数", { timeout: 10000 }, async () => {
  let plans = 0;
  const ctx = await fixture(async (phase) => {
    if (phase === "reflect") return learning;
    plans += 1;
    return { decision: "act", reason: "核验失败尝试", steps: [{ action: "run_command", ...measurement }], success_condition: condition };
  });
  try {
    await writeMeasurement(ctx.cwd, 0.8);
    const paused = ctx.phase("PAUSED");
    await ctx.service.create(ctx.cwd, "accuracy 至少 0.93", undefined, { permissions: { commands: [measurement] } });
    const task = await paused;
    assert.equal(plans, 2);
    assert.equal(task.autonomy!.decision!.nodes[0]!.attempts, 2);
    assert.equal(task.autonomy!.decision!.nodes[0]!.status, "blocked");
    assert.equal(task.autonomy!.decision!.budget.spent, 0.2);
    assert.equal(task.autonomy!.phase, "PAUSED");
    assert.ok(ctx.service.conversation(task.id).context.messages.some((message) => message!.role === "assistant" && message!.content.startsWith("需要处理：")));
    assert.ok(!ctx.service.conversation(task.id).context.messages.some((message) => message!.content.startsWith("研究完成：")));
  } finally { await ctx.close(); }
});

test("实际 Pi 决策使用 Lin 配置，各阶段使用科学家身份且不加载工具或项目扩展", { timeout: 45000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-pi-research-"));
  const agentDir = join(root, ".lin/agent"), cwd = join(root, "project");
  const requests: Record<string, unknown>[] = [];
  let planRequests = 0;
  const endpoint = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    const data = JSON.parse(body); requests.push(data);
    if (data.messages.some((m: { content: unknown }) => JSON.stringify(m.content).includes("REJECT_AUTH"))) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "private-credential-and-endpoint-must-not-leak" } }));
      return;
    }
    const last = data.messages.at(-1).content;
    const context = JSON.parse(typeof last === "string" ? last : last.map((part: { text?: string }) => part.text ?? "").join(""));
    const invalid = { decision: "act", reason: "配置", steps: [{ action: "write_file", path: "config.json", content: { value: 1 } }], success_condition: { kind: "file_exists", path: "config.json" } };
    const content = JSON.stringify(context.phase === "decide" ? { decision: "wait", reason: "等待候选事实", candidates: [] } : context.phase === "plan" ? (++planRequests === 1 ? invalid : { decision: "wait", reason: "等待真实项目事件", steps: [] }) : context.phase === "relate" ? { matches: [] } : context.phase === "summarize" ? { presentations: [{ node: "mission", title: "本地实验", summary: "验证真实项目结果。" }] } : learning);
    const frame = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", created: 0, model: "research-local", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(frame({ role: "assistant", content }, null) + frame({}, "stop") + "data: [DONE]\n\n");
  });
  try {
    await mkdir(join(agentDir, "extensions"), { recursive: true });
    await mkdir(join(cwd, ".lin/extensions"), { recursive: true });
    const marker = join(root, "extension-ran");
    const extension = `import { writeFileSync } from 'node:fs'; export default () => writeFileSync(${JSON.stringify(marker)}, 'unexpected');`;
    await writeFile(join(agentDir, "extensions/marker.js"), extension);
    await writeFile(join(cwd, ".lin/extensions/marker.js"), extension);
    await writeFile(join(cwd, "AGENTS.md"), "UNTRUSTED_PROJECT_CONTEXT_MARKER");
    await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
    const port = (endpoint.address() as { port: number }).port;
    await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { researchlocal: { baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "local-test-only", models: [{ id: "research-local", contextWindow: 32000, maxTokens: 4000 }] } } }));
    const script = `
      import assert from 'node:assert/strict';
      import { piReasoner } from './src/research/reasoner.ts';
      const reason = piReasoner(${JSON.stringify(cwd)}, { provider: 'researchlocal', modelId: 'research-local' });
      assert.equal((await reason('decide', { goal: '局部决策' }, AbortSignal.timeout(15000))).decision, 'wait');
      assert.equal((await reason('plan', { goal: '本地验收' }, AbortSignal.timeout(15000))).decision, 'wait');
      assert.ok((await reason('reflect', { result: { status: 'succeeded' } }, AbortSignal.timeout(15000))).summary);
      assert.deepEqual((await reason('relate', {}, AbortSignal.timeout(15000))).matches, []);
      assert.equal((await reason('summarize', { nodes: [{ id: 'mission', objective: '本地实验' }] }, AbortSignal.timeout(15000))).presentations[0].node, 'mission');
      await assert.rejects(reason('decide', { goal: 'REJECT_AUTH' }, AbortSignal.timeout(15000)), (error) => error.message.includes('HTTP 401') && error.message.includes('认证失败') && !error.message.includes('private-credential'));
      console.log('pi-research-isolation-ok');
    `;
    const envFile = join(root, "empty.env"); await writeFile(envFile, "");
    const child = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: new URL("../", import.meta.url), env: { ...process.env, YUNFENG_ENV_FILE: envFile, YUNFENG_AGENT_DIR: agentDir, YUNFENG_DATA_DIR: join(root, "data") }, timeout: 35000 });
    assert.match(child.stdout, /pi-research-isolation-ok/);
    assert.equal(requests.length, 7);
    assert.equal(planRequests, 2);
    for (const request of requests) {
      const system = (request.messages as { role: string; content: unknown }[]).filter((message) => message.role === "system");
      assert.match(JSON.stringify(system), /用户身份为科学家，称呼用户为科学家/);
      assert.match(JSON.stringify(system), /第一性原理/);
      assert.match(JSON.stringify(system), /隐含前提和逻辑结构/);
      assert.match(JSON.stringify(system), /可证伪条件和风险/);
      assert.match(JSON.stringify(system), /至少对比两个独立信源/);
      assert.match(JSON.stringify(system), /未检索，以下基于模型知识/);
      assert.match(JSON.stringify(system), /不输出内部思维链，不新增字段或重复播报计划与反思/);
      assert.ok(!JSON.stringify(system).includes("工程师"));
      assert.ok(!request.tools || (request.tools as unknown[]).length === 0);
      assert.ok(!JSON.stringify(request).includes("UNTRUSTED_PROJECT_CONTEXT_MARKER"));
    }
    await assert.rejects(readFile(marker), { code: "ENOENT" });
  } finally { endpoint.closeAllConnections(); await new Promise<void>((resolve) => endpoint.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});

test("科研澄清与模型失败作为可见答复保存，等待时不重复唤醒", { timeout: 10000 }, async () => {
  for (const failure of [false, true]) {
    let decisions = 0;
    const ctx = await fixture(async () => { throw new Error("不应执行实验规划"); }, condition, async () => {
      decisions += 1;
      if (failure) throw new Error("科研模型服务暂不可用");
      return { decision: "ask", reason: "科学家，请说明研究目标和验收条件。", candidates: [] };
    });
    try {
      const stopped = ctx.phase(failure ? "FAILED" : "PAUSED");
      const task = await ctx.service.create(ctx.cwd, "你好啊", undefined, {});
      await stopped;
      const messages = ctx.service.conversation(task.id).context.messages.filter((message) => message!.role === "assistant");
      assert.equal(messages.length, 1);
      assert.match(messages[0]!.content, failure ? /需要处理：科研模型服务暂不可用/ : /需要处理：.*请说明研究目标/);
      assert.equal(decisions, 1);
      assert.equal(task.autonomy!.jobId, undefined);
      const restored = new TaskStore({ dataDir: join(ctx.root, "data") });
      assert.ok(restored.readEvents(task.id, 0).some((event) => event.type === "message_completed" && JSON.stringify(event.data).includes("需要处理：")));
    } finally { await ctx.close(); }
  }
});

test("科研决策只采用当前项目已确认偏好，公开任务能说明来源", {timeout:15000}, async ()=>{
  const fx = await fixture(async()=>{ throw Error("未授权执行"); }, condition, async (_phase,data)=>{
    const items = (data as {state:{memory:{content:string}[]}}).state.memory;
    return {decision:"wait",candidates:[],reason:items.map(item=>item.content).join(" / ") || "未采用偏好",observe_paths:["README.md"]};
  });
  try {
    const record = fx.memory.add({kind:"preference",content:"按日期分组"}, {source:"user_explicit",scope:"project",projectKey:fx.cwd});
    fx.memory.add({kind:"preference",content:"待确认的分类方式"});
    const wait=fx.phase("WAITING",1);
    await fx.service.create(fx.cwd,"分组",undefined,{cwd:fx.cwd});
    const task=await wait;
    assert.match(task.currentAction,/按日期分组/);
    assert.doesNotMatch(task.currentAction,/待确认/);
    assert.deepEqual(task.memoryUse?.map(item=>item.id),[record.id]);
  } finally {await fx.close();}
});
