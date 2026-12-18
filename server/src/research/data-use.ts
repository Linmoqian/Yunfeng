// 按科研工具的实际作用逐项裁定数据用途，不能由模型请求扩大范围。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { relative, sep } from "node:path";
import type { Authority } from "./authority.js";
import type { Step } from "./types.js";
import { DecisionBlocked } from "./decision/engine.js";

export function checkUse(policy: Authority | undefined, step: Step) {
  if (!policy) return;
  if (step.action === "run_command") checkCommand(policy);
  if (step.action === "update_component" && !policy.uses.includes("publish")) {
    throw new DecisionBlocked("未获准发布科研报告，请在本机读取报告文件");
  }
  if (step.action === "read_horizon" && step.query && !policy.uses.includes("share")) {
    throw new DecisionBlocked("文献查询未获准对外共享，请在本机核对已有文献");
  }
}

export function checkExport(policy: Authority | undefined, cwd: string, target: string) {
  if (!policy || policy.uses.includes("export")) return;
  const path = relative(cwd, target).split(sep).join("/");
  if (!path.startsWith(".lin/experiments/")) throw new DecisionBlocked("未获准将结果导出，请保存到项目实验目录");
}

/** 本机进程没有用途级沙箱。授权不足时只提供受控工具，不能靠命令描述宣称安全。 */
function checkCommand(policy: Authority) {
  const unrestricted = policy.uses.includes("share") && policy.uses.includes("export") && policy.uses.includes("publish");
  if (!unrestricted) throw new DecisionBlocked("普通命令无法隔离共享、导出和发布，请改用受控的只读文件工具");
}
