/* 有界关系调整：节点身份、实测结果和预算保持连续，禁止循环与运行中改挂。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { invalidateRelevance } from "../relevance/source.js";
import type { DecisionState } from "./types.js";
import { record, text } from "../values.js";
import { validateRelations } from "../../runtime/relations.js";
export { validateRelations };
export interface RelationMove { node: string; parent: string }
export function parseMoves(value: unknown): RelationMove[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) throw new Error("每轮最多调整十条节点关系");
  const moves = value.map((value) => {
    const row = record(value);
    if (Object.keys(row).some((key) => !["node", "parent"].includes(key))) throw new Error("关系调整仅接受 node 和 parent");
    return { node: text(row.node, 100), parent: text(row.parent, 100) };
  });
  if (new Set(moves.map((move) => move.node)).size !== moves.length) throw new Error("同一节点不能重复调整");
  return moves;
}
export function moveRelations(previous: DecisionState, moves: RelationMove[]): DecisionState {
  const state = structuredClone(previous);
  for (const move of moves) {
    const node = state.nodes.find((n) => n.id === move.node);
    if (!node) throw new Error("待调整节点不存在");
    if (node.parent === move.parent) continue;
    const subtree = new Set([node.id]);
    for (let i = 0; i < state.nodes.length; i++) for (const child of state.nodes) if (subtree.has(child.parent)) subtree.add(child.id);
    if (state.nodes.some((n) => subtree.has(n.id) && n.status === "running")) throw new Error("运行中的节点及其分组不能调整关系");
    node.parent = move.parent;
  }
  validateRelations(state);
  invalidateRelevance(state);
  return state;
}
