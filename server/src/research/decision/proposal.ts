/* 决策模型只能提交有限候选与估计，节点身份、状态和预算由 Runtime 管理。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { parsePresentation } from "./presentation.js";
import { parseMoves } from "./relations.js";
import { condition, record, text } from "../validation.js";
import type { Candidate, DecisionProposal } from "./types.js";
function hypothesis(raw: unknown) {
  if (raw === undefined) return;
  const item = record(raw);
  return {
    support: text(item.support, 180), refute: text(item.refute, 180),
    method: text(item.method, 180), stop: text(item.stop, 180),
    evidenceJobId: item.evidenceJobId === undefined ? undefined : text(item.evidenceJobId, 100),
  };
}

function unit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw new Error("候选评分须为 0 到 1 的有限数值");
  return value;
}
function estimate(value: unknown): Candidate["estimate"] {
  if (value === undefined) return;
  const { relation, information, novelty, risk, duration } = record(value);
  if (relation !== "direct" && relation !== "indirect" && relation !== "outside" && relation !== "conflict") {
    throw new Error("候选与目标的关系无效");
  }
  return { relation, information: unit(information), novelty: unit(novelty), risk: unit(risk), duration: unit(duration) };
}

function parseCandidate(value: unknown, index: number): Candidate {
  const row = record(value);
  if (row.kind !== "group" && row.kind !== "explore" && row.kind !== "execute") throw new Error("候选类型无效");
  return {
    key: text(row.key, 100), parent: text(row.parent, 100), objective: text(row.objective, 1000), kind: row.kind,
    hypothesis: hypothesis(row.hypothesis), estimate: estimate(row.estimate),
    presentation: row.presentation === undefined ? undefined : presentation(row.presentation, `candidates[${index}].presentation`),
    confidence: unit(row.confidence), cost: unit(row.cost), expected_gain: unit(row.expected_gain),
  };
}

function presentation(value: unknown, field: string) {
  try { return parsePresentation(value); }
  catch (error) { throw new Error(`${field} 必须为 {title,summary} 对象：${(error as Error).message}`); }
}
export function parseProposal(value: unknown): DecisionProposal {
  const item = record(value);
  if (!["select", "wait", "ask", "stop", "complete"].includes(String(item.decision)) || !Array.isArray(item.candidates) || item.candidates.length > 10) throw new Error("决策提案无效或节点过多");
  const candidates = item.candidates.map(parseCandidate);
  if (candidates.filter((n) => n.kind !== "group").length > 5 || new Set(candidates.map((n) => n.key)).size !== candidates.length) throw new Error("每轮最多 5 个任务，候选 key 不能重复");
  const paths = item.observe_paths ?? [];
  if (!Array.isArray(paths) || paths.length > 8) throw new Error("决策观察路径无效");
  return { decision: item.decision as DecisionProposal["decision"], reason: text(item.reason), candidates, ...(item.mission_presentation === undefined ? {} : { mission_presentation: presentation(item.mission_presentation, "mission_presentation") }), relations: parseMoves(item.relations), observe_paths: paths.map((p) => text(p, 500)), ...(item.mission_condition === undefined ? {} : { mission_condition: condition(item.mission_condition) }) };
}
