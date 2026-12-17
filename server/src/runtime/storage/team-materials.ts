// 临时协作材料按任务与内容摘要隔离，任务快照和事件只存不可变引用。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import { conflict, invalid, text } from "../team-policy.js";

export function materialHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function parseMaterial(value: unknown) {
  if (!value || typeof value !== "object" || !("name" in value) || !("text" in value)) invalid();
  const name = text(value.name, 96);
  if (/[<>:/\\\x00-\x1f]/.test(name) || typeof value.text !== "string" || Buffer.byteLength(value.text) > 65536) invalid();
  return { name, body: value.text, id: materialHash(value.text) };
}

/** 原始内容只由受信管理者主动提供。预存内容不会使任务获得访问权，须有已提交的引用。 */
export function saveMaterials(store: RuntimeCheckpoints, taskId: string, input: unknown) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 8) invalid();
  const items = input.map(parseMaterial);
  if (new Set(items.map(i => i.id)).size !== items.length) invalid();
  return store.transaction(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS runtime_team_material(
      task_id TEXT NOT NULL REFERENCES runtime_task(id), id TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(task_id,id))`);
    const insert = db.prepare("INSERT OR IGNORE INTO runtime_team_material(task_id,id,body) VALUES(?,?,?)");
    return items.map(({ name, id, body }) => {
      insert.run(taskId, id, body);
      return { name, id };
    });
  });
}

export function loadMaterial(store: RuntimeCheckpoints, taskId: string, id: string) {
  const row = store.transaction(db => db.prepare("SELECT body FROM runtime_team_material WHERE task_id=? AND id=?")
    .get(taskId, id));
  if (typeof row?.body !== "string" || materialHash(row.body) !== id) conflict();
  return row.body;
}
