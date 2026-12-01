/* 将服务端目标树从左到右分组排布，保留缺少有效关系的节点。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { ResearchDecisionState } from "../../services/taskService";

export const researchNodeStatus = { pending: "待执行", running: "进行中", succeeded: "验收通过", failed: "未通过", blocked: "受阻" };
export type ResearchGraphItem = {
  presentation?: import("../../services/taskService").NodePresentation;
  id: string; parent?: string; objective: string;
  kind: "mission" | "group" | "explore" | "execute";
  status: keyof typeof researchNodeStatus; current: boolean;
  position: { x: number; y: number };
};

type DecisionNode = ResearchDecisionState["nodes"][number];
type ResearchBranch = { node: DecisionNode; children: ResearchBranch[]; rows: number };

/** 展示数据库中的 Agent 摘要；旧节点等待生成，不在前端截取操作指令。 */
export function researchNodeText(item: Pick<ResearchGraphItem, "objective" | "kind" | "presentation">) {
  return item.presentation ?? { title: { mission: "研究目标", group: "目标分组", explore: "探索任务", execute: "实验任务" }[item.kind], summary: "等待 Agent 总结" };
}

/** 仅 parent 构成关系；horizon 和 selectedId 用于标记，不推断任务依赖。 */
export function layoutResearchGraph(decision: ResearchDecisionState): { items: ResearchGraphItem[]; disconnected: number } {
  // 同一时间展开一个节点。行距为两行实验胶囊预留空间。
  const rowHeight = 168;
  const columnWidth = 340;
  const branchGap = 56;
  const items: ResearchGraphItem[] = [{
    id: "mission", presentation: decision.mission.presentation, objective: decision.mission.objective,
    kind: "mission", status: "pending", current: false, position: { x: 0, y: 0 },
  }];
  const byParent = new Map<string, DecisionNode[]>();
  for (const node of decision.nodes) {
    if (!node.parent) continue;
    const siblings = byParent.get(node.parent);
    if (siblings) siblings.push(node);
    else byParent.set(node.parent, [node]);
  }

  const visited = new Set(["mission"]);
  function buildBranches(parent: string): ResearchBranch[] {
    const branches: ResearchBranch[] = [];
    for (const node of byParent.get(parent) ?? []) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      const children = buildBranches(node.id);
      const rows = Math.max(1, children.reduce((sum, child) => sum + child.rows, 0));
      branches.push({ node, children, rows });
    }
    return branches;
  }

  function place(branch: ResearchBranch, depth: number, top: number) {
    const { node, children, rows } = branch;
    items.push({
      id: node.id, presentation: node.presentation, parent: node.parent, objective: node.objective, kind: node.kind,
      status: node.status, current: node.id === decision.selectedId,
      position: { x: depth * columnWidth, y: top + (rows - 1) * rowHeight / 2 },
    });
    let cursor = top;
    for (const child of children) {
      place(child, depth + 1, cursor);
      cursor += child.rows * rowHeight;
    }
  }

  const roots = buildBranches("mission");
  const height = roots.reduce((sum, branch) => sum + branch.rows * rowHeight, 0) + Math.max(0, roots.length - 1) * branchGap;
  let top = (rowHeight - height) / 2;
  for (const branch of roots) {
    place(branch, 1, top);
    top += branch.rows * rowHeight + branchGap;
  }
  const missing = decision.nodes.filter((node) => !visited.has(node.id));
  const bottom = items.reduce((max, item) => Math.max(max, item.position.y), 0);
  missing.forEach((node, index) => items.push({
    id: node.id, presentation: node.presentation, objective: node.objective, kind: node.kind,
    status: node.status, current: node.id === decision.selectedId,
    position: { x: columnWidth, y: (index + 1) * rowHeight + bottom },
  }));
  return { items, disconnected: missing.length };
}
