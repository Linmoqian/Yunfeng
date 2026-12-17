// 在任务所属项目和主体范围内持久化技能目录与撤权记录。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DatabaseSync } from "node:sqlite";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import { SkillError, type SkillCatalog } from "../skills.js";

function read(db: DatabaseSync, key: string): SkillCatalog {
  db.exec("CREATE TABLE IF NOT EXISTS runtime_skills(key TEXT PRIMARY KEY, catalog TEXT NOT NULL)");
  const row = db.prepare("SELECT catalog FROM runtime_skills WHERE key=?").get(key);
  return row ? { versions: [], ...JSON.parse(String(row.catalog)) } : { version: 0, revoked: [], versions: [] };
}

export function readSkills(store: RuntimeCheckpoints, key: string) {
  return store.transaction(db => read(db, key));
}

export function changeSkills(store: RuntimeCheckpoints, key: string, expected: unknown, change: (catalog: SkillCatalog) => void) {
  return store.transaction(db => {
    const catalog = read(db, key);
    if (catalog.version !== expected) throw new SkillError(409, "技能目录已变化，请重新核对");
    change(catalog);
    catalog.version++;
    db.prepare("INSERT INTO runtime_skills(key,catalog) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET catalog=excluded.catalog")
      .run(key, JSON.stringify(catalog));
    return catalog;
  });
}
