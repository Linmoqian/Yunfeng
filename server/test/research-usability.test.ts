/* 科研易用性核心回归：补充指令保留目标树、审批信任范围与细分运行态。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";
import type { Reasoner } from "../src/research/reasoner.js";
import type { ResearchPhase } from "../src/research/types.js";
import type { TaskState } from "../src/task/types.js";

async function setup(reasoner: Reasoner) {
  const root = await mkdtemp(join(tmpdir(), "yf-research-ux-"));
  const cwd = join(root, "project");
  await mkdir(join(cwd, ".lin/experiments"), { recursive: true });
  const context = createTaskContextForDataDir(join(root, "data"));
  const memory = createMemoryContextForDataDir(join(root, "data")).service;
  const service = new ResearchService(context, memory, () => reasoner);
  const waitPhase = (expected: ResearchPhase, predicate: (task: TaskState) => boolean = () => true) => new Promise<TaskState>((resolve) => {
    const stop = context.hub.subscribeGlobal((event) => {
      if (event.type !== "task_updated") return;
      const state = event.data as TaskState;
      if (state?.autonomy?.phase === expected && predicate(state)) { stop(); resolve(state); }
    });
  });
  return { cwd, service, waitPhase, close: async () => { await service.close(); await rm(root, { recursive: true, force: true }); } };
}

test("切片1：补充指令保留已有目标树、节点进度与锁定验收条件，并将引导注入后续 decide/plan 上下文", { timeout: 10000 }, async () => {
  let decides = 0;
  let seenDecideGuidance: unknown;
  let seenPlanGuidance: unknown;
  const missionCondition = { kind: "file_exists" as const, path: ".lin/experiments/final.json" };
  const ctx = await setup(async (phase, input) => {
    const payload = input as Record<string, unknown>;
    if (phase === "decide") {
      decides += 1;
      if (decides === 1) {
        return {
          decision: "select",
          reason: "先跑基线",
          mission_condition: missionCondition,
          candidates: [
            { key: "baseline", parent: "mission", objective: "生成基线配置", kind: "execute", confidence: 0.9, cost: 0.2, expected_gain: 0.9 },
            { key: "tune", parent: "mission", objective: "调优超参", kind: "execute", confidence: 0.8, cost: 0.2, expected_gain: 0.8 },
          ],
        };
      }
      if (decides === 2) return { decision: "wait", reason: "等待科学家进一步指令", candidates: [] };
      seenDecideGuidance = (payload.state as { constraints: string[] }).constraints;
      return { decision: "select", reason: "按补充约束继续调优", candidates: [] };
    }
    if (phase === "plan") {
      if (decides === 1) {
        return { decision: "act", reason: "写基线文件", steps: [{ action: "write_file", path: ".lin/experiments/base.json", content: '{"ok":true}' }], success_condition: { kind: "file_exists", path: ".lin/experiments/base.json" } };
      }
      seenPlanGuidance = (payload.state as { constraints: string[] }).constraints;
      return { decision: "wait", reason: "已接收约束，暂不执行", steps: [], observe_paths: [] };
    }
    return { summary: "基线完成", knowledge_update: [], next_question: "继续调优" };
  });
  try {
    const firstWait = ctx.waitPhase("WAITING", (s) => s.autonomy!.cycle >= 2 && !s.autonomy!.jobId);
    const task = await ctx.service.create(ctx.cwd, "优化训练收敛速度", undefined, {});
    const before = await firstWait;
    const baselineId = before.autonomy!.decision!.nodes.find((n) => n.objective === "生成基线配置")!.id;
    assert.equal(before.autonomy!.decision!.nodes.find((n) => n.id === baselineId)!.status, "succeeded");
    assert.equal(before.autonomy!.decision!.budget.spent, 0.2);

    const afterWait = ctx.waitPhase("WAITING", (s) => s.autonomy!.cycle >= 3 && !s.autonomy!.jobId);
    await ctx.service.command(task.id, { type: "prompt", message: "将批大小限制在 16 以内" });
    const after = await afterWait;

    assert.equal(after.autonomy!.goal, "优化训练收敛速度");
    assert.deepEqual(after.autonomy!.revisions?.map(row => row.message), ["将批大小限制在 16 以内"]);
    assert.equal(after.autonomy!.decision!.nodes.find((n) => n.id === baselineId)?.status, "succeeded");
    assert.deepEqual(after.autonomy!.decision!.mission.condition, missionCondition);
    assert.equal(after.autonomy!.decision!.budget.spent, 0.2);
    assert.ok(Array.isArray(seenDecideGuidance) && seenDecideGuidance.includes("工程师补充：将批大小限制在 16 以内"));
    assert.ok(Array.isArray(seenPlanGuidance) && seenPlanGuidance.includes("工程师补充：将批大小限制在 16 以内"));
  } finally {
    await ctx.close();
  }
});

test("切片2（后端）：旧版无界信任不能扩大授权，后续计划仍要单独批准", { timeout: 10000 }, async () => {
  let plans = 0;
  const program = process.execPath;
  const args = ["-e", "require('node:fs').writeFileSync('exp_out/run.json', '{\"ok\":true}')"];
  const ctx = await setup(async (phase) => {
    if (phase === "decide") {
      return {
        decision: "select",
        reason: "分两步写入并运行脚本",
        mission_condition: { kind: "file_exists", path: "exp_out/done.json" },
        candidates: [
          { key: "step1", parent: "mission", objective: "写首轮产物并运行脚本", kind: "execute", confidence: 0.9, cost: 0.1, expected_gain: 0.9 },
          { key: "step2", parent: "mission", objective: "同目录写终态产物并复用命令", kind: "execute", confidence: 0.9, cost: 0.1, expected_gain: 0.8 },
        ],
      };
    }
    if (phase === "plan") {
      plans += 1;
      if (plans === 1) {
        return {
          decision: "act",
          reason: "写 exp_out/a.json 并运行校验命令",
          steps: [
            { action: "write_file", path: "exp_out/a.json", content: '{"step":1}' },
            { action: "run_command", program, args },
          ],
          success_condition: { kind: "file_exists", path: "exp_out/run.json" },
        };
      }
      return {
        decision: "act",
        reason: "复用同一目录和命令写入终态",
        steps: [
          { action: "write_file", path: "exp_out/done.json", content: '{"step":2}' },
          { action: "run_command", program, args },
        ],
        success_condition: { kind: "file_exists", path: "exp_out/done.json" },
      };
    }
    return { summary: "本轮执行完成", knowledge_update: [], next_question: "继续" };
  });
  try {
    const waitingApproval = ctx.waitPhase("WAITING", (s) => Boolean(s.autonomy!.approvalId));
    const task = await ctx.service.create(ctx.cwd, "完成双阶段目录实验", undefined, {});
    const pending = await waitingApproval;
    const reqId = pending.autonomy!.approvalId!;

    assert.equal(await ctx.service.resolve(task.id, reqId, true, "trust_plan_scope"), false);
    const second = ctx.waitPhase("WAITING", s => Boolean(s.autonomy!.approvalId && s.autonomy!.approvalId !== reqId));
    assert.equal(await ctx.service.resolve(task.id, reqId, true), true);
    const next = await second;
    const completed = ctx.waitPhase("COMPLETED");
    assert.equal(await ctx.service.resolve(task.id, next.autonomy!.approvalId!, true), true);
    const done = await completed;
    assert.equal(plans, 2);
    assert.ok(!done.autonomy!.permissions.writeRoots.includes("exp_out"));
    assert.ok(!done.autonomy!.permissions.commands.some(c => c.program === program));
  } finally {
    await ctx.close();
  }
});
