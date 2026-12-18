/* 标签关闭与恢复的原子状态转换，批量关闭只计算一次后继标签。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
export interface WorkspaceTab {
  draftMode?: "research";
  id: string; title: string; kind: "task" | "session" | "draft" | "utility";
  entityId?: string; group?: string; renamed?: boolean;
}
export interface WorkspaceTabsState {
  items: WorkspaceTab[]; active: string; closed: WorkspaceTab[]; collapsedGroups: string[];
}
export const EMPTY_TABS: WorkspaceTabsState = { items: [], active: "home", closed: [], collapsedGroups: [] };
/** 按实际分组渲染顺序导航，避免非相邻成员造成焦点与激活标签不一致。 */
export function visibleWorkspaceTabs(items: WorkspaceTab[], collapsed: string[]): WorkspaceTab[] {
  const seen = new Set<string>();
  return items.flatMap((tab) => {
    if (!tab.group) return [tab];
    if (seen.has(tab.group)) return [];
    seen.add(tab.group);
    return collapsed.includes(tab.group) ? [] : items.filter((member) => member.group === tab.group);
  });
}
export function closeWorkspaceTabs(state: WorkspaceTabsState, ids: string[]): WorkspaceTabsState {
  const removed = state.items.filter((tab) => ids.includes(tab.id));
  const items = state.items.filter((tab) => !ids.includes(tab.id));
  const index = state.items.findIndex((tab) => tab.id === state.active);
  const active = ids.includes(state.active) ? items[Math.min(index, items.length - 1)]?.id ?? "home" : state.active;
  const group = items.find((tab) => tab.id === active)?.group;
  return { ...state, items, active, closed: [...state.closed, ...removed].slice(-20),
    collapsedGroups: group ? state.collapsedGroups.filter((value) => value !== group) : state.collapsedGroups };
}

/** 将标签放到目标前或后；分组只在明确要求时创建。 */
export function reorderWorkspaceTabs(state: WorkspaceTabsState, id: string, targetId: string, after: boolean, groupName?: string): WorkspaceTabsState {
  const moving = state.items.find((item) => item.id === id);
  const target = state.items.find((item) => item.id === targetId);
  if (!moving || !target || id === targetId) return state;
  const items = state.items.filter((item) => item.id !== id);
  const index = items.findIndex((item) => item.id === targetId);
  const group = groupName ?? target.group;
  if (groupName) items[index] = { ...target, group };
  items.splice(index + (after ? 1 : 0), 0, { ...moving, group });
  return { ...state, items };
}
