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
import type { CoreTool } from "./tool-arbiter.js";
import { currentDeviation } from "./maintenance.js";
import { branchViolation } from "./branches.js";
import { verifyBranchFolder } from "./branches-files.js";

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

function checkChild(task: TaskState, step: Step, allowed: boolean) {
  const origin = task.autonomy!.origin;
  if (!origin || origin.kind === "branch") return;
  if (!allowed) throw new DecisionBlocked("后续任务不允许扩大授权目录或操作范围");
  if (origin.kind !== "maintenance") return;
  if (step.action !== "write_file" && step.action !== "patch_file") return;
  if (step.path !== task.autonomy!.decision!.acceptance!.report) throw new DecisionBlocked("维护任务只能更新已登记的报告");
}

async function checkDeviation(task: TaskState, plan: Plan) {
  const state = task.autonomy!;
  if (state.origin?.kind !== "maintenance") return;
  const writes = plan.steps.filter(s => s.action === "write_file" || s.action === "patch_file");
  if (!writes.length) return;
  if (writes.length !== 1 || writes[0] !== plan.steps.at(-1)) {
    throw new DecisionBlocked("一次偏差只能在末步交付一份维护报告");
  }
  const actual = await currentDeviation(task).catch(() => undefined);
  if (!actual || actual !== state.origin.deviation) {
    throw new DecisionBlocked("维护证据已变化，请重新核对偏差和原报告");
  }
}

function checkPolicy(task: TaskState, plan: Plan) {
  const violation = branchViolation(task.autonomy!, plan);
  if (violation) throw new DecisionBlocked(violation);
  const level = task.autonomy!.authority?.level;
  if (level === "L0" || level === "L1") throw new DecisionBlocked(level + " 只保留建议，请在本机核对计划");
  if (level) separateHighRisk(plan);
  return level;
}

export async function executionPermission(task: TaskState, plan: Plan, tool?: CoreTool) {
  const level = checkPolicy(task, plan);
  await verifyBranchFolder(task);
  if (!tool || tool === "modify") await checkDeviation(task, plan);
  let allowed = level !== "L2";
  // 即使计划需要整单授权，也须先核对每一步的实际路径。
  for (const step of plan.steps) {
    checkUse(task.autonomy!.authority, step);
    const permitted = await stepAllowed(task, step);
    checkChild(task, step, permitted);
    if (!permitted) allowed = false;
    if (level && stepRisk(step) >= "R3") allowed = false;
  }
  if (allowed || task.autonomy!.authorizedPlan === JSON.stringify(plan)) return true;
  return matchingTrust(task, plan);
}

export async function planAuthorized(task: TaskState, plan: Plan, tool?: CoreTool): Promise<boolean> {
  return Boolean(await executionPermission(task, plan, tool));
}
