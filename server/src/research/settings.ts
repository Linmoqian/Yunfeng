// 在登记科研任务前核对目录、技能、预算、主体及暂停控制。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { realpath, stat } from "node:fs/promises";
import { parseResearchSkills } from "./skills.js";
import { researchPermissions } from "./permission.js";
import { record, text } from "./validation.js";
import { acceptanceFor } from "./acceptance.js";
import { createDecision } from "./decision/engine.js";
import { AuthorityError } from "./authority.js";
import { continuationFor } from "./continuation.js";
import { setBrief } from "./goals.js";
import { projectAgent } from "../runtime/storage/profiles.js";
import { parseBudget } from "../runtime/budget.js";
import { invalidatePlan } from "./recovery.js";
import { pinSkills } from "./skill-guard.js";
import { getAgentDir } from "../agent/sdk.js";
import { controlBlock } from "../runtime/storage/control.js";
import type { RuntimeCheckpoints } from "../runtime/storage/checkpoints.js";
import { CommandRejectedError } from "../task/task-runtime.js";
import type { ResearchCheckpoint } from "./types.js";

function limits(options: Record<string, unknown>) {
  const maxCycles = options.maxCycles ?? 20;
  if (!Number.isInteger(maxCycles) || Number(maxCycles) < 1 || Number(maxCycles) > 1000) throw new Error("轮次预算必须在 1 到 1000 之间");
  const decisionBudget = options.decisionBudget ?? 10;
  if (typeof decisionBudget !== "number" || !Number.isFinite(decisionBudget) || decisionBudget <= 0 || decisionBudget > 1000) throw new Error("决策成本预算必须在 0 到 1000 之间");
  return { maxCycles: Number(maxCycles), decisionBudget };
}

function exploration(limit: unknown, total: number) {
  if (limit === undefined || limit === 0) return;
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0 || limit > total) {
    throw new Error("探索额度须在零和总决策预算之间");
  }
  return { limit, spent: 0 };
}

function modelFor(value: unknown) {
  if (value === undefined) return;
  const model = record(value);
  return { provider: text(model.provider, 200), modelId: text(model.modelId, 200) };
}

export async function researchSettings(checkpoints: RuntimeCheckpoints, cwd: string, goal: string, options: Record<string, unknown>, branchProject?: string) {
  text(goal, 10000);
  const root = await realpath(cwd);
  if (!(await stat(root)).isDirectory()) throw new Error("科研范围必须是项目目录");
  const rights = await researchPermissions(root, options);
  const skills = parseResearchSkills(options.skills);
  const skillPins = await pinSkills(root, getAgentDir(), skills, checkpoints, options.agentId);
  const { maxCycles, decisionBudget } = limits(options);
  const budget = parseBudget(options.budget);
  const acceptance = await acceptanceFor(root, options.acceptance);
  const strategyModel = modelFor(options.decisionModel);
  const agentId = projectAgent(checkpoints, options.agentId, branchProject ?? root);
  const blocked = controlBlock(checkpoints, { runtime: { agentId: agentId ?? "local" } });
  if (blocked) throw new CommandRejectedError("control_held", blocked);
  const decision = {
    ...createDecision(goal, decisionBudget), acceptance,
  };
  const autonomy: ResearchCheckpoint = {
    schemaVersion: 1, goal, budget, phase: "OBSERVING", cycle: 0, maxCycles, reason: "开始观察项目",
    ...(skills.length ? { skills, skillPins } : {}), ...rights, decision,
    ...(strategyModel ? { decisionModel: strategyModel } : {}),
  };
  try {
    setBrief(decision, options.brief);
    autonomy.decision!.exploration = exploration(options.explorationBudget, decisionBudget);
    autonomy.continuation = await continuationFor(root, autonomy, options.continuation);
  } catch (error) {
    throw new AuthorityError(error instanceof Error ? error.message : "请核对目标与授权范围");
  }
  return { root, agentId, autonomy };
}

/** 人工归还控制只恢复观察，不追加轮次或重复旧计划。 */
export function returnToObservation(state: ResearchCheckpoint) {
  invalidatePlan(state);
  state.phase = "OBSERVING";
  delete state.approvalScope;
}
