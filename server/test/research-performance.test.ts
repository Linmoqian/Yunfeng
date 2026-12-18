/* 科研性能核心回归：并行 relate/plan、决策上下文瘦身、只读探测免重反思与 skill 缓存失效。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ProjectCore } from "../src/research/core.js";
import { JobExecutor } from "../src/research/executor.js";
import { ResearchService } from "../src/research/service.js";
import { decisionState } from "../src/research/context.js";
import { researchResources, type ResearchResources } from "../src/research/resources.js";
import type { Reasoner } from "../src/research/reasoner.js";
import type { DecisionState } from "../src/research/decision/types.js";
import type { State } from "../src/research/types.js";

test("relate 与 plan 并行启动，不阻塞本轮规划并保留节点相关性结果", async () => {
  const dir = await mkdtemp(join(tmpdir(), "yf-perf-relate-"));
  const context = createTaskContextForDataDir(join(dir, "data"));
  const memory = createMemoryContextForDataDir(join(dir, "data")).service;
  const jobs = new JobExecutor();
  try {
    const task = context.store.create({ cwd: dir, sessionId: "perf-relate", title: "并行测试", source: "task" });
    context.store.update(task.id, (s) => {
      s.mode = "research";
      s.autonomy = { schemaVersion: 1, goal: "提升性能", phase: "PLANNING", cycle: 1, maxCycles: 20, reason: "规划", permissions: { commands: [], writeRoots: [".lin/experiments"] } };
    });
    let planStartedWhileRelatePending = false;
    let releaseRelate!: () => void;
    const relateHold = new Promise<void>((resolve) => { releaseRelate = resolve; });
    let relateFinished = false;
    const reason: Reasoner = async (phase) => {
      if (phase === "decide") {
        return { decision: "select", reason: "选择实验", mission_condition: { kind: "file_exists", path: "done.txt" }, candidates: [{ key: "exp", parent: "mission", objective: "运行基准", kind: "execute", confidence: 0.9, cost: 0.1, expected_gain: 0.9 }] };
      }
      if (phase === "plan") {
        planStartedWhileRelatePending = !relateFinished;
        releaseRelate();
        return { decision: "wait", reason: "等待数据", steps: [], observe_paths: [] };
      }
      throw new Error(`unexpected ${phase}`);
    };
    const relate = async (tree: DecisionState, nodeId: string): Promise<DecisionState> => {
      await relateHold;
      relateFinished = true;
      const next = structuredClone(tree);
      const target = next.nodes.find((n) => n.id === nodeId);
      if (target) target.relevance = { status: "ready", source: "s", space: "p", model: "m", matches: [] };
      return next;
    };
    const core = new ProjectCore(() => context.store.get(task.id)!, reason, memory, jobs, new AbortController().signal, async () => {}, reason, undefined, undefined, undefined, relate);
    const state: State = { facts: [], events: [], memory: [], constraints: [] };
    await core.plan(state);
    assert.equal(planStartedWhileRelatePending, true);
    assert.equal(core.decision!.nodes[0]!.relevance?.status, "ready");
  } finally {
    await jobs.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("decisionState 对超长观察文件做有界头尾摘要，保留短文件与结构化事实，plan 仍获全文", async () => {
  const large = `HEAD_MARKER\n${"a".repeat(8000)}\nTAIL_MARKER`;
  const short = '{"accuracy":0.91}';
  const full: State = {
    facts: [
      { key: "project.cwd", value: "/proj", timestamp: "2026-12-17T00:00:00Z", source: "fs" },
      { key: "file:large.txt", value: large, timestamp: "2026-12-17T00:00:00Z", source: "fs" },
      { key: "file:metrics.json", value: short, timestamp: "2026-12-17T00:00:00Z", source: "fs" },
    ],
    events: [],
    memory: [],
    constraints: [],
  };
  const compact = decisionState(full);
  const compactLarge = compact.facts.find((f) => f.key === "file:large.txt")!.value as string;
  assert.ok(compactLarge.length < 2500);
  assert.ok(compactLarge.includes("HEAD_MARKER"));
  assert.ok(compactLarge.includes("TAIL_MARKER"));
  assert.equal(compact.facts.find((f) => f.key === "file:metrics.json")!.value, short);
  assert.equal(full.facts.find((f) => f.key === "file:large.txt")!.value, large);
});

test("纯只读探索成功完成跳过重型 reflect 模型调用，写文件或失败仍执行完整反思", { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-perf-scout-"));
  const project = join(root, "project");
  await mkdir(join(project, ".lin/experiments"), { recursive: true });
  await writeFile(join(project, "notes.txt"), "experiment baseline note\n");
  const context = createTaskContextForDataDir(join(root, "data"));
  const memory = createMemoryContextForDataDir(join(root, "data")).service;
  let reflectCalls = 0;
  let reflectCallsBeforeSecondPlan = -1;
  let planCalls = 0;
  const reason: Reasoner = async (phase) => {
    if (phase === "decide") {
      return {
        decision: "select",
        reason: "先只读探索再决策",
        mission_condition: { kind: "file_exists", path: ".lin/experiments/done.json" },
        candidates: [
          { key: "scout", parent: "mission", objective: "读取项目说明", kind: "explore", confidence: 0.9, cost: 0.1, expected_gain: 0.9 },
          { key: "finish", parent: "mission", objective: "写入完成产物", kind: "execute", confidence: 0.9, cost: 0.1, expected_gain: 0.8 },
        ],
      };
    }
    if (phase === "plan") {
      planCalls += 1;
      if (planCalls === 1) {
        return { decision: "act", reason: "只读 notes.txt", steps: [{ action: "read_file", path: "notes.txt" }], success_condition: { kind: "file_exists", path: "notes.txt" } };
      }
      reflectCallsBeforeSecondPlan = reflectCalls;
      return { decision: "act", reason: "写入结果", steps: [{ action: "write_file", path: ".lin/experiments/done.json", content: '{"ok":true}' }], success_condition: { kind: "file_exists", path: ".lin/experiments/done.json" } };
    }
    reflectCalls += 1;
    return { summary: "已写入产物", knowledge_update: [], next_question: "完成" };
  };
  const service = new ResearchService(context, memory, () => reason);
  try {
    const done = new Promise<void>((resolve) => {
      const stop = context.hub.subscribeGlobal((event) => {
        if (context.store.get(event.taskId)?.autonomy?.phase === "COMPLETED") { stop(); resolve(); }
      });
    });
    await service.create(project, "探索后完成实验", undefined, {});
    await done;
    assert.equal(planCalls, 2);
    // 第 1 轮纯 read_file 跳过 reflect；第 2 轮 write_file 与最终 complete 各执行 1 次 reflect
    assert.equal(reflectCallsBeforeSecondPlan, 0);
    assert.equal(reflectCalls, 2);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("任务内复用 skill 资源解析缓存，磁盘修改或删除立即失效重验", async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-perf-skills-"));
  const skillDir = join(root, ".lin/skills/demo-skill");
  await mkdir(skillDir, { recursive: true });
  const skillPath = join(skillDir, "SKILL.md");
  await writeFile(skillPath, "---\nname: demo-skill\ndescription: first\n---\nVERSION_ONE\n");
  try {
    const options: ResearchResources = { skills: ["demo-skill"] };
    const first = await researchResources(root, join(root, ".agent"), "decide", "contract", options);
    assert.ok(first.getAppendSystemPrompt().join("\n").includes("VERSION_ONE"));
    const second = await researchResources(root, join(root, ".agent"), "plan", "contract", options);
    assert.ok(second.getAppendSystemPrompt().join("\n").includes("VERSION_ONE"));
    await writeFile(skillPath, "---\nname: demo-skill\ndescription: updated\n---\nVERSION_TWO_LONGER\n");
    const third = await researchResources(root, join(root, ".agent"), "reflect", "contract", options);
    assert.ok(third.getAppendSystemPrompt().join("\n").includes("VERSION_TWO_LONGER"));
    await rm(skillPath);
    await assert.rejects(researchResources(root, join(root, ".agent"), "plan", "contract", options), /不存在/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
