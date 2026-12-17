// 科研分支保持单一父任务，依赖关系单独排序。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { BudgetPolicy } from "../runtime/budget.js";
import { record, text } from "./values.js";

export interface Branch {
  key: string;
  goal: string;
  artifact: string;
  decisionBudget: number;
  dependsOn: string[];
}

export interface ChildBranch extends Branch {
  budget: BudgetPolicy;
  childTaskId?: string;
  blocked?: string;
  directory: string;
  folderId: string;
}

export interface BranchReceipt {
  key: string;
  childTaskId: string;
  path: string;
  digest: string;
  jobId: string;
  verificationJobId: string;
  evaluation: { passed: boolean; reason: string; actual?: unknown };
}

export interface BranchBatch {
  merged: BranchReceipt[];
  id: string;
  status: "active" | "completed" | "cancelling" | "cancelled";
  branches: ChildBranch[];
}

export function branchResumeBlocked(state?: { branches?: BranchBatch; origin?: { kind: string }; termination?: object }) {
  if (state?.origin?.kind === "branch") return !!state.termination;
  return state?.branches?.status === "active" || state?.branches?.status === "cancelling";
}

interface BranchPlan {
  steps: readonly { action: string; path?: string }[];
  success_condition?: { path: string };
}

/** 子任务不继承可执行程序、普通发布或共享写入许可。 */
export function branchViolation(state: { origin?: { kind: string; artifact?: string } }, plan: BranchPlan) {
  if (state.origin?.kind !== "branch") return;
  const artifact = state.origin.artifact;
  const writes = plan.steps.filter(step => step.action !== "read_file");
  if (!artifact || writes.length > 1 || writes.some(step => step.action !== "write_file" || step.path !== artifact)) {
    return "分支只可在自己的目录读取文件并写入声明的单一产物，请核对计划";
  }
  if (writes.length && plan.success_condition?.path !== artifact) return "分支需要直接验收声明的产物";
}

function key(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(value)) throw Error("无效分支编号");
  return value;
}

function artifactPath(value: unknown) {
  const artifact = text(value, 150);
  const match = /^\.lin\/experiments\/([\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.(?:txt|json|md|csv))$/u.exec(artifact);
  const reserved = /^(?:(?:con|prn|aux|nul|(?:com|lpt)[0-9¹²³])\.|credentials|(?:auth|models)\.json$)/i;
  if (!match || reserved.test(match[1]!)) throw Error("无效的分支产物路径");
  return artifact;
}

function parse(value: unknown): Branch {
  const row = record(value);
  if (Object.keys(row).some(field => !["key", "goal", "dependsOn", "decisionBudget", "artifact"].includes(field))) {
    throw Error("分支字段不受支持");
  }
  const dependencies = row.dependsOn ?? [];
  if (!Array.isArray(dependencies) || dependencies.length > 3) throw Error("无效的前置依赖");
  const dependsOn = dependencies.map(key);
  if (new Set(dependsOn).size !== dependsOn.length) throw Error("不能重复依赖同一分支");
  const decisionBudget = row.decisionBudget;
  if (typeof decisionBudget !== "number" || !(decisionBudget > 0 && decisionBudget <= 1000)) throw Error("无效分支预算");
  if (Number(decisionBudget.toFixed(6)) !== decisionBudget) throw Error("分支决策成本最多保留六位小数");
  const artifact = artifactPath(row.artifact);
  return { key: key(row.key), goal: text(row.goal, 500), decisionBudget, dependsOn, artifact };
}

export function parseBranches(value: unknown): Branch[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) throw Error("每批需要 2 到 4 个分支");
  const pending = value.map(parse);
  if (new Set(pending.map(row => row.key)).size !== pending.length) throw Error("分支编号重复");
  const sorted: Branch[] = [];
  const available = new Set<string>();
  while (pending.length) {
    const index = pending.findIndex(row => row.dependsOn.every(id => available.has(id)));
    if (index < 0) throw Error("依赖缺失或存在环");
    const next = pending.splice(index, 1)[0]!;
    sorted.push(next);
    available.add(next.key);
  }
  return sorted;
}
