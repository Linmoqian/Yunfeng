// 按相同输入版本与指标汇总历史最佳，并在连续无进展时要求复核。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import type { Condition, ResearchCheckpoint, Result } from "../types.js";
import type { Experiments, Trial, TaskNode } from "./types.js";

function inputVersion(state: ResearchCheckpoint, path: string) {
  const confirmed = state.decision?.assessment?.inputSha256;
  if (confirmed) return confirmed;
  const facts = (state.observation?.facts ?? [])
    .filter(f => f.key.startsWith("file:") && f.key !== "file:" + path && typeof f.value === "string")
    .map(f => [f.key, f.value]).sort(([a], [b]) => String(a).localeCompare(String(b)));
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex");
}

function improves(criterion: Extract<Condition, { kind: "metric" }>, actual: number, prior: number) {
  if (criterion.operator === "==") return Math.abs(criterion.value - actual) < Math.abs(criterion.value - prior);
  return criterion.operator.startsWith(">") ? actual > prior : actual < prior;
}

function recordBest(history: Experiments, trial: Trial) {
  if (trial.criterion.kind !== "metric" || trial.actual === undefined) return;
  const index = history.best.findIndex(other => trial.inputVersion === other.inputVersion
    && JSON.stringify(trial.criterion) === JSON.stringify(other.criterion));
  const previous = history.best[index]?.actual;
  if (previous !== undefined && !improves(trial.criterion, trial.actual, previous)) return;
  if (index < 0) history.best.push(trial);
  else history.best[index] = trial;
  trial.progress.push("metric");
}

/** 只在接收匹配的作业终态时登记一轮，空步骤的整体验收和模型自报不记为实验。 */
export function recordTrial(state: ResearchCheckpoint, node: TaskNode, result: Result) {
  const criterion = state.plan?.success_condition;
  if (!criterion || !state.plan?.steps.length || !state.decision) return;
  const history = state.decision.experiments ??= { rounds: [], best: [], stalled: 0 };
  if (history.rounds.some(row => row.jobId === result.job_id)) return;
  const actual = result.evaluation?.actual;
  const trial: Trial = {
    nodeId: node.id, jobId: result.job_id, fingerprint: node.fingerprint, criterion, inputVersion: inputVersion(state, criterion.path),
    actual: typeof actual === "number" ? actual : undefined, passed: node.status === "succeeded", progress: [],
  };
  recordBest(history, trial);
  if (trial.passed) trial.progress.push("acceptance");
  history.rounds.push(trial);
  history.stalled = trial.progress.length ? 0 : history.stalled + 1;
  if (history.stalled >= 2) {
    state.phase = "PAUSED";
    state.reason = "连续两次没有可核对的进展，请复核反证、数据或替代方案";
  }
}
