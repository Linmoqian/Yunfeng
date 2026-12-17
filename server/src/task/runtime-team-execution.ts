// 固定协作流程只处理授权材料的独立副本，拒绝外部路径、脚本和自报实测值。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conflict } from "../runtime/team-policy.js";
import { loadMaterial } from "../runtime/storage/team-materials.js";
import type { RuntimeCheckpoints } from "../runtime/storage/checkpoints.js";
import type { TeamAssignment, TeamResult } from "../runtime/assignment.js";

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
  if (!materials?.length) conflict();
  const files = materials.map(({ id }) => verifyCopy(id, loadMaterial(store, taskId, id)));
  return { capability: "material.sha256", files };
}
