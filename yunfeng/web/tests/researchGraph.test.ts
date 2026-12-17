/* 关系图只使用真实父子关系，状态更新不会改变布局或伪造依赖。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import test from "node:test";
import { layoutResearchGraph, researchNodeText } from "../src/features/workbench/researchGraph.ts";
import type { ResearchDecisionState } from "../src/services/taskService.ts";
const node = (id: string, parent = "mission", kind: "group" | "execute" = "execute"): ResearchDecisionState["nodes"][number] => ({ id, parent, kind, objective: id, priority: 0.7, confidence: 0.8, cost: 0.1, expected_gain: 0.9, status: "pending", attempts: 0 });
const decision = (nodes: ResearchDecisionState["nodes"]): ResearchDecisionState => ({ mission: { id: "mission", objective: "研究目标" }, nodes, horizon: [], budget: { limit: 10, spent: 1 }, reason: "" });

test("父子关系向右展开，根分支纵向分组，状态更新不重排", () => {
  const state = decision([
    node("first", "mission", "group"), node("a", "first"), node("second", "mission", "group"),
    node("c", "second"), node("b", "first"), node("d", "second"), node("direct"),
  ]);
  state.selectedId = "a";
  const graph = layoutResearchGraph(state);
  const get = (id: string) => graph.items.find((item) => item.id === id)!;
  assert.deepEqual(get("mission").position, { x: 0, y: 0 });
  for (const item of graph.items) {
    if (item.parent) assert.ok(item.position.x > get(item.parent).position.x);
  }
  assert.equal(get("a").parent, "first");
  assert.equal(get("direct").parent, "mission");
  // 节点高 80，同一时间展开一组实验胶囊。
  const branchRowHeight = get("b").position.y - get("a").position.y;
  assert.ok(branchRowHeight >= 160);
  assert.ok(get("c").position.y - get("b").position.y > branchRowHeight);
  assert.ok(get("direct").position.y - get("d").position.y > branchRowHeight);
  assert.equal(get("a").current, true);
  state.nodes[1].status = "succeeded";
  state.selectedId = "b";
  const updated = layoutResearchGraph(state);
  assert.deepEqual(updated.items.map((item) => item.position), graph.items.map((item) => item.position));
  assert.equal(updated.items.find((item) => item.id === "a")?.status, "succeeded");
});

test("缺失父节点或循环关系不补造连线，节点仍可查看", () => {
  const graph = layoutResearchGraph(decision([node("orphan", "absent"), node("a", "b", "group"), node("b", "a", "group")]));
  assert.equal(graph.items.length, 4);
  assert.equal(graph.disconnected, 3);
  assert.ok(graph.items.every((item) => !item.parent));
  assert.equal(new Set(graph.items.map((item) => item.position.y)).size, 4);
});

test("节点展示 Agent 总结，生成前不拆分或截取执行指令", () => {
  const presentation = { title: "压缩参数优化", summary: "比较压缩级别，验证体积与解压一致性。" };
  const state = decision([{ ...node("exp"), objective: "先写 config.json，再运行脚本，必须遵守完整权限约束", presentation }]);
  assert.deepEqual(researchNodeText(layoutResearchGraph(state).items.find((item) => item.id === "exp")!), presentation);
  assert.deepEqual(researchNodeText({ kind: "execute", objective: "压缩实验：长操作指令不可用于摘要" }), { title: "实验任务", summary: "等待 Agent 总结" });
});
