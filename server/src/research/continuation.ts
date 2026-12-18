// 仅在最终验收反思时收集获准的后续目标，限制目录、额度、次数与期限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { dirname, isAbsolute, relative, sep } from "node:path";
import { projectPath } from "./project.js";
import { record, text } from "./values.js";
import type { Continuation, Learning, ResearchCheckpoint, Result } from "./types.js";

function positive(value: unknown, maximum: number, integer = true): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > maximum
      || (integer && !Number.isSafeInteger(value))) throw Error("后续运行必须明确指定有限额度");
  return value;
}

function perRun(value: unknown) {
  const raw = record(value);
  if (Object.keys(raw).length !== 4) throw Error("后续运行额度字段无效");
  return {
    maxCycles: positive(raw.maxCycles, 1000), decisionBudget: positive(raw.decisionBudget, 1000, false),
    requests: positive(raw.requests, 1000), experiments: positive(raw.experiments, 1000),
  };
}

export function inside(directory: string, file: string) {
  const rel = relative(directory, file);
  return !!rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

async function workRoot(cwd: string, state: ResearchCheckpoint, value: unknown) {
  const path = text(value, 280);
  const folder = await projectPath(cwd, path);
  const roots = await Promise.all(state.permissions.writeRoots.map(p => projectPath(cwd, p)));
  if (!roots.some(root => inside(root, folder))) throw Error("后续目录必须位于已批准写入的子目录");
  return relative(cwd, folder).split(sep).join("/");
}

async function scope(cwd: string, state: ResearchCheckpoint, data: Record<string, unknown>) {
  if (data.mode === "maintain") {
    const spec = state.decision?.acceptance;
    if (!spec || Object.keys(data).length !== 4) throw Error("维持目标须绑定已确认的验收指标");
    const report = await workRoot(cwd, state, spec.report);
    if (!report.startsWith(".lin/experiments/")) throw Error("维护报告须在已授权的实验目录");
    return dirname(report).split(sep).join("/");
  }
  if (Object.keys(data).length !== 5) throw Error("后续目标授权参数无效");
  return workRoot(cwd, state, data.directory);
}

export async function continuationFor(cwd: string, state: ResearchCheckpoint, raw: unknown): Promise<Continuation | undefined> {
  if (raw === undefined) return;
  const input = record(raw);
  const { mode, expiresAt } = input;
  if (mode !== "suggest" && mode !== "explore" && mode !== "maintain") throw Error("后续目标授权参数无效");
  if (mode !== "suggest" && !["L4", "L5"].includes(state.authority?.level ?? "")) throw Error("持续运行须单独授予 L4 或 L5");
  if (typeof expiresAt !== "string" || !(Date.parse(expiresAt) > Date.now())) throw Error("后续目标授权需要未来的到期时间");
  const directory = await scope(cwd, state, input);
  return { mode, status: "active", expiresAt, directory, perRun: perRun(input.perRun), maxRuns: positive(input.maxRuns, 100) };
}

export function discoveryFor(state: ResearchCheckpoint, result: Result) {
  const config = state.continuation;
  if (!config || config.mode === "maintain" || config.status !== "active") return;
  if (!state.plan?.mission_complete || !result.evaluation?.passed) return;
  const ordinal = (state.origin?.ordinal ?? 0) + 1;
  if (ordinal > config.maxRuns || Date.parse(config.expiresAt) <= Date.now()) return;
  return { writeRoot: config.directory + "/" + ordinal, decisionBudget: config.perRun.decisionBudget };
}

export function saveSuggestion(state: ResearchCheckpoint, result: Result, learning: Learning) {
  const next = learning.next_goal;
  const discovery = discoveryFor(state, result);
  if (!next || !discovery || !state.plan?.success_condition) return;
  const source = state.plan.success_condition.path;
  const item = { ...next, source, evidenceJobId: result.job_id, at: new Date().toISOString() };
  state.suggestion = item;
  if (next.objective.trim() === state.goal.trim()) state.suggestion.reason = "不能重复创建原目标";
  else if (next.cost > discovery.decisionBudget) state.suggestion.reason = "新目标超过单次额度";
  else if (!inside(discovery.writeRoot, next.condition.path)) state.suggestion.reason = "目标验收超出授权目录";
  delete learning.next_goal;
}
