// 校验科研目标树的必要关系，旧快照读取与业务写入共用相同边界。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

interface RelationNode { id: string; parent: string; kind: string }

function identified(node: object): node is RelationNode {
  return "id" in node && typeof node.id === "string" && node.id.trim().length > 0
    && "parent" in node && typeof node.parent === "string"
    && "kind" in node && typeof node.kind === "string";
}

function validatePath(node: RelationNode, nodes: ReadonlyMap<string, RelationNode>) {
  const seen = new Set([node.id]);
  let parent = node.parent;
  while (parent !== "mission") {
    if (seen.has(parent) || seen.size >= 4) throw new Error("目标树存在循环或超过四层");
    seen.add(parent);
    const group = nodes.get(parent);
    if (!group || group.kind !== "group") throw new Error("父节点必须是已知目标分组");
    parent = group.parent;
  }
}

/** 每个非根节点只属于一个分组，目标根节点固定，最多四层。 */
export function validateRelations({ nodes }: { nodes: readonly object[] }): void {
  if (nodes.length > 100 || !nodes.every(identified)) throw new Error("目标树节点身份无效或超过上限");
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (byId.size !== nodes.length || byId.has("mission")) throw new Error("目标树节点身份无效或超过上限");
  for (const node of nodes) validatePath(node, byId);
}
