/* 云枫官网跨设备交互演示
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
export const labels = ["待审批", "运行中", "已完成", "已拒绝"];
export type Scene = { research: boolean; phase: 0 | 1 | 2 | 3; desktop: boolean };
export type Action = "开发" | "科研" | "同意" | "拒绝" | "完成" | "重播" | "电脑" | "手机";
export function update(state: Scene, a: Action): Scene {
  switch (a) {
    case "开发":
    case "科研":
    case "重播":
      return { research: a === "重播" ? state.research : a === "科研", phase: 0, desktop: false };
    case "电脑":
    case "手机":
      return { ...state, desktop: a === "电脑" };
    case "同意":
    case "拒绝":
      return state.phase ? state : { ...state, phase: a === "同意" ? 1 : 3, desktop: a === "同意" };
    case "完成":
      return state.phase === 1 ? { ...state, phase: 2 } : state;
  }
}
