// 把科研批准绑定到任务、计划版本、参数、规范化路径及审批时文件内容。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import { relative, sep } from "node:path";
import type { TaskState } from "../task/types.js";
import type { Plan, Step } from "./types.js";
import { DecisionBlocked } from "./decision/engine.js";
import { digest } from "./job-activities.js";
import { projectPath } from "./project.js";

interface Target { path: string; content: string }
export interface ApprovalScope {
  digest: string;
  batchKey?: string;
  risk: "R0" | "R1" | "R2" | "R3" | "R4";
  planVersion?: number;
  requested?: import("./authority-grants.js").TrustRequest;
  objects: Target[];
}

function targets(step: Step): string[] {
  if ("path" in step && step.path) return [step.path];
  if (step.action === "update_component") return [step.patch.source];
  if (step.action !== "run_command") return [];
  const scripts = step.args.filter(arg => /^[^-].*\.(?:[cm]?[jt]s|py|rb|sh|ps1|cmd|bat)$/i.test(arg));
  if (/^\.\.?[\\/]/.test(step.program)) scripts.unshift(step.program);
  return scripts;
}

function pushes(step: Step) {
  return step.action === "run_command" && /(?:^|[\\/])git(?:\.exe)?$/i.test(step.program)
    && step.args.some(arg => arg.toLowerCase() === "push");
}

export function stepRisk(step: Step): ApprovalScope["risk"] {
  if (step.action === "hardware" || pushes(step)) return "R4";
  if (step.action === "read_horizon" && step.query) return "R3";
  if (step.action === "run_command") return "R3";
  if (step.action === "read_file") return "R0";
  if (step.action === "write_file" || step.action === "patch_file") return "R2";
  return "R1";
}

/** 远程提交由既有推送流程核对仓库和提交摘要，科研命令不承接这项授权。 */
export function separateHighRisk(plan: Plan) {
  if (plan.steps.some(pushes)) throw new DecisionBlocked("请单独走远程推送审批，硬件清单也须另行确认");
  if (plan.steps.length > 1 && plan.steps.some(step => stepRisk(step) >= "R3")) {
    throw new DecisionBlocked("请单独申请高风险步骤，推送、命令、联网和硬件清单需分别确认");
  }
}

/** 这里也在工具授权回调内使用，不能递归调用需要同一把锁的工具。 */
async function content(file: string) {
  try {
    if (!(await lstat(file)).isFile()) throw Error();
    const handle = await open(file, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 65536) throw Error();
      return "sha256:" + createHash("sha256").update(await handle.readFile()).digest("hex");
    } finally { await handle.close(); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw new DecisionBlocked("授权对象无法核对，请提供不超过 64 KiB 的普通项目文件");
  }
}

async function object(cwd: string, path: string): Promise<Target> {
  const file = await projectPath(cwd, path);
  return { path: relative(cwd, file).split(sep).join("/"), content: await content(file) };
}

/** 仅用于同范围低风险请求的分组提示。授权仍须逐任务核对原摘要与版本。 */
function batchKey(task: TaskState, plan: Plan, risk: ApprovalScope["risk"], objects: Target[]) {
  if (risk >= "R3" || !task.runtime || !objects.length) return;
  const state = task.autonomy!;
  const purpose = [state.goal, state.decision?.mission.brief, state.revisions?.map(r => r.message)];
  return digest(JSON.stringify([task.runtime.agentId, task.cwd, purpose, state.permissions, state.authority,
    risk, plan.steps, plan.success_condition, objects]));
}

export async function approvalScope(task: TaskState, plan: Plan): Promise<ApprovalScope> {
  const state = task.autonomy!;
  const paths = plan.steps.flatMap(targets);
  const risk = plan.steps.map(stepRisk).sort().at(-1) ?? "R0";
  const objects = await Promise.all(paths.map(path => object(task.cwd, path)));
  const boundary = [1, task.id, task.runtime?.agentId, task.cwd, state.goal, state.revisions?.length, state.permissions,
    state.authority?.level, state.authority?.uses, task.model, state.decisionModel, state.skillPins];
  return { digest: digest(JSON.stringify([boundary, plan, objects])), planVersion: state.planVersion, objects, risk, batchKey: batchKey(task, plan, risk, objects) };
}

export async function verifyObjects(task: TaskState, plan: Plan) {
  const scope = task.autonomy!.approvalScope;
  const current = await approvalScope(task, plan);
  if (scope?.digest !== current.digest || scope.planVersion !== current.planVersion) {
    throw new DecisionBlocked("批准的对象或计划已变化，请重新核对并授权");
  }
}

export function approvalPrompt(plan: Plan, scope: ApprovalScope) {
  const summary = { steps: plan.steps, success_condition: plan.success_condition, ...scope };
  const impact = scope.risk >= "R3" ? "仅限单次授权，请核对本机权限、脚本与参数" : "请核对文件内容、路径与执行参数";
  return {
    kind: "confirm" as const, title: "执行科研计划", message: plan.reason + "\n\n" + JSON.stringify(summary, null, 2),
    impact: scope.risk + " " + impact,
  };
}

export function refusalReason(plan: Plan) {
  const hardware = plan.steps.find(step => step.action === "hardware");
  if (hardware) return "已拒绝硬件清单 " + hardware.id + "，保留研究目标。可改用模拟数据核对方案";
  const actions = plan.steps.map(step => targets(step).join("、") || step.action);
  return "已拒绝本次计划中的 " + actions.join("、") + "，保留原目标。可提交只读方案或继续其他任务分支";
}
