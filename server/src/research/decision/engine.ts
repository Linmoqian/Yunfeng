/* 有界目标树、确定性评分、滚动选择和执行预算；无模型调用或系统副作用。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { recordTrial } from "./experiments.js";
import { moveRelations } from "./relations.js";
import { createHash } from "node:crypto";
import type { Plan, ResearchCheckpoint, Result } from "../types.js";
import type { DecisionProposal, DecisionState, TaskNode } from "./types.js";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identity = (objective: string) => objective.trim().replace(/\s+/g, " ").toLowerCase();
/** 每个任务最多尝试两次；历史保留在有界树内，模型不可重置。 */
export function createDecision(goal: string, budget = 10): DecisionState {
  return { mission: { id: "mission", objective: goal }, nodes: [], horizon: [], budget: { limit: budget, spent: 0 }, reason: "等待局部决策" };
}
export function score(node: Pick<TaskNode, "expected_gain" | "confidence" | "cost">): number {
  return Number((node.expected_gain * 0.5 + node.confidence * 0.3 - node.cost * 0.2).toFixed(6));
}
function priority(node: TaskNode, stalled = 0) {
  const base = score(node);
  if (!node.estimate) return base;
  const { information, risk, novelty, duration } = node.estimate;
  const noveltyWeight = stalled > 0 ? 0.2 : 0.1;
  return Number((base + noveltyWeight * (information + novelty) - 0.3 * risk - 0.1 * duration).toFixed(6));
}

function restriction(state: DecisionState, node: TaskNode) {
  const relation = node.estimate?.relation;
  if (relation === "conflict") return "与目标约束冲突，停止该方案";
  if (relation === "outside") return "方案越出授权范围，请核对目标";
  if (relation === "indirect") {
    const budget = state.exploration;
    if (!budget || node.cost <= 0 || budget.spent + node.cost > budget.limit + 1e-9) return "需要独立探索额度和有效成本";
  }
  if (node.cost + state.budget.spent > state.budget.limit + 1e-9) return "决策预算不足，请调整预算或方案";
}

function eligible(state: DecisionState, node: TaskNode) {
  if (node.kind === "group" || !["pending", "failed"].includes(node.status)) return false;
  node.priority = priority(node, state.experiments?.stalled);
  node.deferred = restriction(state, node);
  if (node.attempts >= 2) node.deferred = "该方案已达尝试上限";
  else if (node.priority <= 0) node.deferred ??= "预期收益不足，请补充新证据";
  return !node.deferred;
}

function rateCandidate(state: DecisionState, node: TaskNode, candidate: DecisionProposal["candidates"][number]) {
  if (!["pending", "failed"].includes(node.status)) return;
  const prior = candidate.hypothesis?.evidenceJobId;
  if (prior && !state.experiments?.rounds.some(r => r.jobId === prior)) {
    throw new DecisionBlocked("假设引用了未核实的作业，请核对当前任务的历史实验");
  }
  if (candidate.hypothesis) node.hypothesis = candidate.hypothesis;
  Object.assign(node, { confidence: candidate.confidence, cost: candidate.cost, expected_gain: candidate.expected_gain });
  if (candidate.estimate) node.estimate = candidate.estimate;
}
function depth(state: DecisionState, id: string): number {
  const visited = new Set<string>();
  while (id !== "mission") {
    if (visited.has(id) || visited.size >= 4) throw new Error("目标树存在循环或超过四层");
    visited.add(id);
    const parent = state.nodes.find((n) => n.id === id);
    if (!parent || parent.kind !== "group") throw new Error("父节点必须是已知目标分组");
    id = parent.parent;
  }
  return visited.size;
}
/** 合并时保留尝试次数、结果与身份，按收益评分生成最多五个待选节点。 */
export function decide(previous: DecisionState, proposal: DecisionProposal): DecisionState {
  let state = structuredClone(previous);
  state.reason = proposal.reason;
  if (proposal.mission_presentation) state.mission.presentation = proposal.mission_presentation;
  state.selectedId = undefined;
  if (proposal.mission_condition) {
    if (state.mission.condition && JSON.stringify(state.mission.condition) !== JSON.stringify(proposal.mission_condition)) throw new Error("长期目标验收条件已锁定，模型不能更换");
    state.mission.condition ??= proposal.mission_condition;
  }
  const aliases = new Map<string, string>([["mission", "mission"], ...state.nodes.map((n) => [n.id, n.id] as [string, string])]);
  for (const candidate of proposal.candidates) {
    const parent = aliases.get(candidate.parent);
    if (!parent || depth(state, parent) >= 4) throw new Error("候选父节点无效或目标树过深");
    // 已有 ID 是稳定身份；滚动提案可重述说明，但不能借此新建节点或重置结果。
    const existing = state.nodes.find((n) => n.id === candidate.key)
      ?? state.nodes.find((n) => identity(n.objective) === identity(candidate.objective));
    if (existing && (existing.parent !== parent || existing.kind !== candidate.kind)) throw new Error("重复目标不能换父节点或类型来重置任务");
    const node: TaskNode = existing ?? { id: digest([state.mission.objective, identity(candidate.objective)]).slice(0, 24), parent, objective: candidate.objective, kind: candidate.kind, priority: 0, confidence: 0, cost: 0, expected_gain: 0, status: "pending", attempts: 0 };
    if (aliases.has(candidate.key) && aliases.get(candidate.key) !== node.id) throw new Error("候选 key 不能覆盖目标或已有节点身份");
    aliases.set(candidate.key, node.id);
    if (!existing) {
      if (state.nodes.length >= 100) throw new DecisionBlocked("目标树已达到 100 个节点上限，请科学家缩小范围");
      state.nodes.push(node);
    }
    if (candidate.presentation) node.presentation = candidate.presentation;
    rateCandidate(state, node, candidate);
  }
  state = moveRelations(state, proposal.relations ?? []);
  state.horizon = state.nodes.filter(node => eligible(state, node)).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id)).slice(0, 5).map((n) => n.id);
  if (proposal.decision === "select") {
    state.selectedId = state.horizon[0];
    if (!state.selectedId) state.reason = blockedReason(state);
  }
  return state;
}
function blockedReason(state: DecisionState) {
  const reasons = [...new Set(state.nodes.map(node => node.deferred).filter(Boolean))];
  return "没有可执行候选：" + (reasons.slice(0, 3).join("，") || "请补充可验证的替代方案或新数据");
}
export class DecisionBlocked extends Error {}
function planFingerprint(checkpoint: ResearchCheckpoint, plan: Plan) {
  const input = checkpoint.decision?.assessment?.inputSha256;
  if (input) return digest({ steps: plan.steps, input });
  const facts = (checkpoint.observation?.facts ?? [])
    .filter(f => f.key === "git.status" || f.key.startsWith("file:"))
    .map(f => [f.key, f.value]).sort(([a], [b]) => String(a).localeCompare(String(b)));
  return digest({ steps: plan.steps, facts });
}

function checkedNode(state: DecisionState, id: string) {
  const node = state.nodes.find(n => n.id === id);
  if (!node || state.selectedId !== id || !["pending", "failed"].includes(node.status) || node.attempts >= 2) {
    throw new DecisionBlocked("当前任务节点不可再次执行");
  }
  return node;
}

function attempted(state: DecisionState, fingerprint: string) {
  return state.nodes.some(n => n.fingerprint === fingerprint)
    || state.experiments?.rounds.some(round => round.fingerprint === fingerprint);
}

/** 先预留估计预算并记录身份，再允许执行；重启不退还已预留成本。 */
export function reserveExecution(checkpoint: ResearchCheckpoint, plan: Plan, jobId: string): void {
  if (!plan.node_id) return;
  const state = checkpoint.decision;
  if (!state) throw new DecisionBlocked("缺少决策记录，无法执行");
  const node = checkedNode(state, plan.node_id);
  // 修改验收阈值、结果文件或候选名称都不能重置同一输入下的尝试。
  const fingerprint = planFingerprint(checkpoint, plan);
  if (plan.decision === "act" && attempted(state, fingerprint)) {
    node.status = "blocked";
    throw new DecisionBlocked("相同项目事实下已尝试相同计划，暂停以避免无效重复");
  }
  const blocked = restriction(state, node);
  if (blocked) throw new DecisionBlocked(blocked);
  const cost = plan.decision === "act" ? node.cost : 0;
  if (state.exploration && node.estimate?.relation === "indirect") {
    state.exploration.spent = Number((state.exploration.spent + cost).toFixed(6));
  }
  state.budget.spent = Number((state.budget.spent + cost).toFixed(6));
  node.attempts += 1;
  node.status = "running";
  node.jobId = jobId;
  delete node.reflection;
  node.fingerprint = fingerprint;
}
/** 仅实测验收通过才将节点标为成功，反思文本不能修改验收状态。 */
export function feedback(checkpoint: ResearchCheckpoint, result: Result): void {
  const node = checkpoint.decision?.nodes.find((n) => n.id === checkpoint.plan?.node_id);
  if (!node || node.jobId !== result.job_id || node.result?.job_id === result.job_id) return;
  node.result = { job_id: result.job_id, status: result.status, evaluation: result.evaluation, completedAt: result.completedAt };
  node.status = result.status === "succeeded" && result.evaluation?.passed ? "succeeded" : node.attempts >= 2 ? "blocked" : "failed";
  recordTrial(checkpoint, node, result);
}
