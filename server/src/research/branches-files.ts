// 只在已授权的实验范围内为每个分支独占创建空目录，后续按实际文件身份复核。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { DecisionBlocked } from "./decision/engine.js";
import { inside } from "./continuation.js";
import { digest } from "./job-activities.js";
import { projectPath, readProjectText } from "./project.js";
import type { Branch, BranchBatch, ChildBranch } from "./branches.js";
import type { TaskState } from "../task/types.js";

async function identity(folder: string) {
  const stat = await lstat(folder, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(folder) !== folder) throw Error("分支目录不可信");
  return String(stat.dev) + ":" + stat.ino;
}

export async function verifyBranchFolder(task: TaskState) {
  const origin = task.autonomy?.origin;
  if (origin?.kind !== "branch") return;
  const current = await identity(task.cwd).catch(() => undefined);
  if (!current || current !== origin.folderId) throw new DecisionBlocked("分支目录已变化，请核对原件和权限");
}

export async function prepareBatch(task: TaskState, proposals: Branch[], budget: ChildBranch["budget"]): Promise<BranchBatch> {
  const parent = await projectPath(task.cwd, ".lin/experiments/branches");
  const roots = await Promise.all(task.autonomy!.permissions.writeRoots.map(path => projectPath(task.cwd, path)));
  if (!roots.some(root => root === parent || inside(root, parent))) throw Error("缺少分支写入授权");
  const id = randomUUID();
  await mkdir(parent, { recursive: true });
  const base = ".lin/experiments/branches/" + id;
  await mkdir(await projectPath(task.cwd, base));
  const branches: ChildBranch[] = [];
  for (const proposal of proposals) {
    const directory = base + "/" + (branches.length + 1);
    const folder = await projectPath(task.cwd, directory);
    await mkdir(folder);
    branches.push({ ...proposal, budget, directory, folderId: await identity(folder) });
  }
  return { id, branches, status: "active", merged: [] };
}

export async function branchDirectory(task: TaskState, row: ChildBranch) {
  const path = await projectPath(task.cwd, row.directory);
  if (await identity(path) !== row.folderId) throw Error("分支目录已更换");
  return path;
}

export async function emptyBranch(parent: TaskState, row: ChildBranch) {
  const folder = await branchDirectory(parent, row);
  if ((await readdir(folder)).length) throw Error("目录不再为空");
  return folder;
}

function verification(child: TaskState, row: ChildBranch) {
  const state = child.autonomy!;
  const last = state.lastResult;
  if (state.termination?.kind !== "verified" || last?.status !== "succeeded" || !last.evaluation?.passed) return;
  const trial = state.decision?.experiments?.rounds.at(-1);
  if (!trial?.passed || trial.criterion.path !== row.artifact) return;
  const entries = state.jobActivities?.filter(entry => entry.jobId === trial.jobId && entry.status === "succeeded");
  if (!entries?.some(entry => entry.kind === "job")) return;
  const receipt = entries.find(entry => entry.kind === "file")?.receipt;
  if (receipt) return { receipt, jobId: trial.jobId, verificationJobId: last.job_id, evaluation: last.evaluation };
}

/** 只引用核验过的原产物，人工关闭、同名替换或缺少实验作业均不能替代回执。 */
export async function readReceipt(parent: TaskState, row: ChildBranch, child: TaskState) {
  const evidence = verification(child, row);
  if (!evidence || child.autonomy?.origin?.parentTaskId !== parent.id) return;
  const cwd = await branchDirectory(parent, row);
  if (child.cwd !== cwd) return;
  const target = await projectPath(cwd, row.artifact);
  const stat = await lstat(target);
  if (!stat.isFile() || stat.nlink !== 1) return;
  const hash = digest(await readProjectText(cwd, row.artifact));
  if (hash !== evidence.receipt) return;
  return {
    key: row.key, childTaskId: child.id, path: row.directory + "/" + row.artifact,
    digest: hash, jobId: evidence.jobId, verificationJobId: evidence.verificationJobId, evaluation: evidence.evaluation,
  };
}
