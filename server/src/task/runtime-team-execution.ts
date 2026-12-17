// 固定协作流程只处理授权材料的独立副本，拒绝外部路径、脚本和自报实测值。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conflict, deny, TeamError, type Input } from "../runtime/team-policy.js";
import { installCopy, MergeUnconfirmed } from "../runtime/storage/team-target.js";
import { releaseProject } from "../runtime/storage/team-locks.js";
import { getYunfengDataDir } from "./task-store.js";
import { loadMaterial, materialHash } from "../runtime/storage/team-materials.js";
import type { RuntimeCheckpoints } from "../runtime/storage/checkpoints.js";
import type { TeamAssignment, TeamReceipt, TeamResult } from "../runtime/assignment.js";

export function verifyOffer(order: TeamAssignment, request: Input) {
  if ("target" in request) deny();
  if (!order.target) return;
  const { resource, reviewerId } = order.proposal!;
  if (!reviewerId || resource?.mode !== "write" || !resource.isolated) deny();
  const materials = request.materials;
  if (!Array.isArray(materials) || materials.length !== 1) deny();
  const content: unknown = materials[0]?.text;
  if (typeof content !== "string" || materialHash(content) !== order.target.resultSha256) deny();
}

function verifyCopy(id: string, content: string) {
  const work = mkdtempSync(join(tmpdir(), "yunfeng-material-"));
  const file = join(work, "sample.txt");
  try {
    writeFileSync(file, content, { mode: 0o600, flag: "wx" });
    const copy = readFileSync(file);
    const sha256 = createHash("sha256").update(copy).digest("hex");
    if (sha256 !== id) conflict();
    const lines = copy.toString("utf8").match(/[^\n]*\n|[^\n]+$/g)?.length ?? 0;
    return { id, sha256, lines, bytes: copy.length };
  } finally {
    rmSync(file, { force: true });
    rmdirSync(work);
  }
}

export function verifyCopies(store: RuntimeCheckpoints, taskId: string, order: TeamAssignment): TeamResult {
  const materials = order.proposal?.materials;
  if (!materials?.length) {
    const brief = verifyCopy(materialHash(order.message), order.message);
    return { capability: "assignment.sha256", files: [brief] };
  }
  const files = materials.map(({ id }) => verifyCopy(id, loadMaterial(store, taskId, id)));
  return { capability: "material.sha256", files };
}

export function mergeCopy(
  store: RuntimeCheckpoints, task: { id: string; cwd: string; assignment?: TeamAssignment }, receipt: TeamReceipt, token?: string,
) {
  const order = task.assignment!;
  if (!order.target || receipt.action !== "receive") return;
  if (!token) conflict();
  const result = order.execution?.result, terms = order.proposal;
  if (result?.capability !== "material.sha256" || !terms?.reviewerId || !terms.resource?.isolated) deny();
  const { resultSha256 } = order.target;
  if (result.files[0]?.sha256 !== resultSha256) conflict();
  const content = loadMaterial(store, task.id, resultSha256);
  try { installCopy(task.cwd, order.target, content, terms.expiresAt, token); }
  catch (error) {
    if (error instanceof MergeUnconfirmed) throw new TeamError("team_merge_unconfirmed", 409);
    releaseProject(task, getYunfengDataDir(), "abortMerge");
    throw new TeamError("team_merge_conflict", 409);
  }
  receipt.mergedSha256 = resultSha256;
}
