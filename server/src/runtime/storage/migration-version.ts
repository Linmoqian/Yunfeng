// 仅已完成旧格式切换并保留整组比对凭据的运行时可使用版本 2。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DatabaseSync } from "node:sqlite";

export function supportedRuntimeVersion(db: DatabaseSync): boolean {
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  if (version !== 0 && version !== 1 && version !== 2) return false;
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runtime_migration'").get();
    if (!table) return version !== 2;
    if (version !== 2) return !db.prepare("SELECT 1 FROM runtime_migration WHERE phase='switched' LIMIT 1").get();
    const groups = db.prepare(`SELECT m.digest,m.expected_count,count(DISTINCT r.id) AS members,
        count(t.id) AS present,sum(length(r.applied_hash)=71 AND substr(r.applied_hash,1,7)='sha256:'
          AND substr(r.applied_hash,8) NOT GLOB '*[^a-f0-9]*') AS proofs
      FROM runtime_migration m
      LEFT JOIN runtime_migration_rows r ON r.digest=m.digest
      LEFT JOIN runtime_task t ON r.id=t.id
      WHERE m.phase='switched' GROUP BY m.digest`).all();
    return groups.length > 0 && groups.every(group =>
      /^sha256:[a-f0-9]{64}$/.test(String(group.digest)) && Number(group.expected_count) > 0
      && group.members === group.expected_count && group.present === group.members && group.proofs === group.members);
  } catch { return false; }
}
