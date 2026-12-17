// 仅对发送给模型的科研材料做阶段筛选，完整事实与授权校验仍归宿主。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import type { Reasoner } from "./reasoner.js";

type Phase = Parameters<Reasoner>[0];
type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);
const items = (value: unknown): Item[] => Array.isArray(value) ? value.filter(isItem) : [];
const hash = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex");

function relevantTerms(goal: string) {
  const words = new Set<string>();
  for (const match of goal.toLowerCase().matchAll(/[a-z\d_-]{3,}|(?=([\p{Script=Han}]{2}))/gu)) {
    words.add(match[1] ?? match[0]);
    if (words.size === 32) break;
  }
  return [...words];
}

/** 过长材料先按目标词筛选完整句子，无法定位时只保留文件引用。 */
function excerpt(text: string, terms: string[], limit: number) {
  if (text.length <= limit) return text;
  const kept = new Set<string>();
  let remaining = limit;
  for (const fragment of text.split(/\r?\n|(?<=[。！？])/u)) {
    const line = fragment.trim();
    if (!line || line.length > remaining || kept.has(line)) continue;
    const lower = line.toLowerCase();
    if (!terms.some(word => lower.includes(word))) continue;
    kept.add(line);
    remaining -= line.length + 1;
  }
  return [...kept].join("\n") || "仅保留引用，需读取相关片段";
}

function fileState(value: unknown) {
  const error = isItem(value) ? value.unavailable : undefined;
  return typeof error === "string" && error.startsWith("ENOENT:") ? { missing: true } : { unavailable: true };
}

function fileEvidence(key: string, value: unknown, goal: string, terms: string[], limit: number) {
  if (typeof value !== "string") return { key, value: fileState(value) };
  const version = hash(value);
  if (value.trim().length >= 80 && goal.includes(value.trim())) return { key, version, includedIn: "goal" };
  return { key, version, value: excerpt(value, terms, limit), excerpt: value.length > limit };
}

function factForModel(fact: Item, goal: string, terms: string[], limit: number) {
  const { key, value } = fact;
  if (typeof key !== "string") return;
  if (key.startsWith("file:")) return fileEvidence(key, value, goal, terms, limit);
  if (key === "hardware.sequence" || key === "component.research-graph") return { key, value };
  if (key === "git.status" && typeof value === "string") return { key, value: excerpt(value, terms, 300) };
  if (key === "project.files" && Array.isArray(value)) return { key, value: value.slice(0, 20) };
}

function resultEvidence(result: unknown, terms: string[]) {
  if (!isItem(result)) return;
  const { status, evaluation, output } = result;
  const source = hash(JSON.stringify(result));
  return {
    status, evaluation, version: source,
    output: typeof output === "string" ? excerpt(output, terms, 800) : undefined,
  };
}

/** 反思只使用执行事实和约定的验收条件。审批、补交记录与完整动作参数留在本地。 */
function reflection(context: Item) {
  const { goal, plan, result, literature } = context;
  const terms = relevantTerms(String(goal ?? ""));
  return {
    goal, literature, discovery: context.discovery,
    plan: isItem(plan) ? { decision: plan.decision, success_condition: plan.success_condition } : undefined,
    result: resultEvidence(result, terms),
  };
}

/** 宿主已按主体、项目、确认状态和相关性筛选。这里仅保留命中的摘要与引用。 */
function memorySummary(memory: unknown, terms: string[]) {
  return items(memory).map(({ id, source, kind, confidence, content }) => ({
    id, source, kind, confidence,
    content: typeof content === "string" ? excerpt(content, terms, 240) : undefined,
    version: hash(JSON.stringify([id, kind, source, content])),
  }));
}

function eventSummary(item: Item, terms: string[]) {
  if (!isItem(item.event)) return resultEvidence(item, terms);
  const { kind, action, paths, status } = item.event;
  return { kind, action, paths, status };
}

function nodeSummary(node: unknown) {
  if (!isItem(node)) return;
  const { id, parent, objective, kind, priority, cost, status, attempts, relevance, result } = node;
  return {
    id, parent, objective, kind, priority, cost, status, attempts,
    hypothesis: node.hypothesis, matches: isItem(relevance) ? relevance.matches : undefined,
    evaluation: isItem(result) ? result.evaluation : undefined,
  };
}

function acceptanceSummary(scope: Item) {
  if (!isItem(scope.acceptance)) return;
  const { metrics, input, report, output, reduction } = scope.acceptance;
  const result = isItem(scope.assessment) ? scope.assessment : {};
  const remaining = items(result.checks).filter(row => row.gap !== 0)
    .map(({ key, actual, gap }) => ({ key, actual, gap }));
  return { metrics, input, report, output, reduction, status: result.status, remaining };
}

export function missionReview(context: unknown) {
  if (!isItem(context) || !isItem(context.tree)) return;
  if (context.tree.acceptance) return "confirmed";
  const mission = context.tree.mission;
  if (isItem(mission)) return mission.review;
}

function missionSummary(mission: unknown, goal: unknown, acceptance?: unknown) {
  if (!isItem(mission)) return;
  const objective = mission.objective === goal ? undefined : mission.objective;
  return { id: mission.id, brief: mission.brief, review: mission.review, objective, condition: acceptance ? undefined : mission.condition };
}

function recentLearning(previous: unknown, terms: string[]) {
  if (!isItem(previous)) return;
  const { summary, next_question } = previous;
  return {
    summary: typeof summary === "string" ? excerpt(summary, terms, 480) : undefined,
    next_question: typeof next_question === "string" ? excerpt(next_question, terms, 180) : undefined,
    version: hash(JSON.stringify(previous)),
  };
}

function experimentsSummary(raw: unknown) {
  if (!isItem(raw)) return;
  const last = items(raw.rounds).at(-1);
  if (!last) return;
  const best = items(raw.best).find(trial => trial.inputVersion === last.inputVersion
    && JSON.stringify(trial.criterion) === JSON.stringify(last.criterion));
  const { jobId, criterion, actual, passed } = last;
  return { latest: { jobId, criterion, actual, passed }, best: best?.actual, stalled: raw.stalled };
}

function treeSummary(tree: unknown, goal: unknown) {
  if (!isItem(tree)) return;
  const { horizon, budget, mission } = tree;
  const nodes = items(tree.nodes);
  const active = nodes.filter(n => Array.isArray(horizon) && horizon.includes(n.id));
  const recent = nodes.filter(n => n.status !== "pending").slice(-4);
  return {
    experiments: experimentsSummary(tree.experiments),
    mission: missionSummary(mission, goal, tree.acceptance), acceptance: acceptanceSummary(tree), budget, horizon,
    nodes: [...new Set([...active, ...recent])].map(nodeSummary), total: nodes.length,
  };
}

export function promptContext(phase: Phase, context: unknown, fileLimit: number): unknown {
  if (!isItem(context)) return context;
  if (phase === "reflect") return reflection(context);
  if (!isItem(context.state) || !Array.isArray(context.state.facts)) return context;
  if (phase !== "plan" && phase !== "decide") return context;
  const objective = String(context.goal ?? "");
  const terms = relevantTerms(objective);
  const { goal, permissions, source, node, mission, tree } = context;
  const acceptance = acceptanceSummary(isItem(tree) ? tree : context);
  const facts = context.state.facts.filter(isItem)
    .filter(fact => !acceptance || fact.key !== "file:" + acceptance.report)
    .map(fact => factForModel(fact, objective, terms, fileLimit)).filter(Boolean);
  const previous = recentLearning(context.previous, terms);
  const memory = memorySummary(context.state.memory, terms);
  const { constraints } = context.state;
  const events = items(context.state.events).slice(-3).map(item => eventSummary(item, terms));
  const state = { facts, events, memory, constraints };
  if (phase === "plan") return { goal, source, node: nodeSummary(node), mission: missionSummary(mission, goal, acceptance), acceptance, permissions, previous, state };
  return { goal, tree: treeSummary(tree, goal), previous, state };
}
