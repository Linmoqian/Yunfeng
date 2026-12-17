// 兼容既有科研命令和写入清单，创建任务时验证数据用途和路径。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { isAbsolute, relative } from "node:path";
import type { TaskState } from "../task/types.js";
import type { Plan, Step } from "./types.js";
import { DecisionBlocked } from "./decision/engine.js";
import { projectPath } from "./project.js";
import { record, step, text } from "./validation.js";
import { matchingTrust } from "./authority-grants.js";
import { checkExport, checkUse } from "./data-use.js";
import { separateHighRisk, stepRisk } from "./risk.js";
import { parseAuthority } from "./authority.js";

export async function researchPermissions(root: string, options: Record<string, unknown>) {
  const authority = parseAuthority(options.authority);
  const permissions = options.permissions === undefined ? {} : record(options.permissions);
  const commands = permissions.commands ?? [];
  const roots = permissions.writeRoots ?? [".lin/experiments"];
  if (!Array.isArray(commands) || commands.length > 20 || !Array.isArray(roots) || roots.length > 8) throw new Error("科研权限清单无效");
  const parsedCommands = commands.map((cmd) => {
    const row = step({ ...record(cmd), action: "run_command" });
    if (row.action !== "run_command") throw new Error("命令清单无效");
    return { program: row.program, args: row.args };
  });
  const writeRoots = roots.map((value) => text(value, 500));
  for (const path of writeRoots) await projectPath(root, path);
  return { permissions: { commands: parsedCommands, writeRoots }, authority };
}

async function writeAllowed(task: TaskState, path: string) {
  const target = await projectPath(task.cwd, path);
  checkExport(task.autonomy!.authority, task.cwd, target);
  const roots = await Promise.all(task.autonomy!.permissions.writeRoots.map(root => projectPath(task.cwd, root)));
  return roots.some(root => {
    const rel = relative(root, target);
    return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
  });
}

async function stepAllowed(task: TaskState, step: Step) {
  if (step.action === "hardware") return false;
  if (step.action === "read_horizon") {
    if (step.query === undefined) return true;
    await projectPath(task.cwd, step.path!);
    return false;
  }
  if (step.action === "write_file" || step.action === "patch_file") return writeAllowed(task, step.path);
  if (step.action === "read_file") await projectPath(task.cwd, step.path);
  if (step.action === "update_component") await projectPath(task.cwd, step.patch.source);
  if (step.action !== "run_command") return true;
  return task.autonomy!.permissions.commands.some(cmd =>
    cmd.program === step.program && JSON.stringify(cmd.args) === JSON.stringify(step.args));
}

export async function executionPermission(task: TaskState, plan: Plan) {
  const level = task.autonomy!.authority?.level;
  if (level === "L0" || level === "L1") throw new DecisionBlocked(level + " 只保留建议，请在本机核对计划");
  if (level) separateHighRisk(plan);
  let allowed = level !== "L2";
  // 即使计划需要整单授权，也须先核对每一步的实际路径。
  for (const step of plan.steps) {
    checkUse(task.autonomy!.authority, step);
    if (!await stepAllowed(task, step)) allowed = false;
    if (level && stepRisk(step) >= "R3") allowed = false;
  }
  if (allowed || task.autonomy!.authorizedPlan === JSON.stringify(plan)) return true;
  return matchingTrust(task, plan);
}

export async function planAuthorized(task: TaskState, plan: Plan): Promise<boolean> {
  return Boolean(await executionPermission(task, plan));
}
