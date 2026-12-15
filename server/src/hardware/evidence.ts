// 从已授权的活动串口复取区间，任务目录只留选定证据。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { RouteResult } from "../routes.js";
import { getTasksDir } from "../task/task-store.js";
import type { Instance } from "./ledger.js";
import { readStation } from "./station-reader.js";

export type Source = Instance & { taskId: string; operation: string };
export type Row = { seq: number; timeUs: number; text: string; hex: string;
  frame?:{dbc?:{signals?:{name:string;value:number;unit:string}[]}} };
type Evidence = Source & {
  id: string; version: 1; resource: string; label: string; decoder: "utf8-v1"|"can-v1"; createdAt: number;
  from: number; to: number; firstUs: number; lastUs: number; digest: string; kind: "clip";
};
const directory = (task: string) => join(getTasksDir(), task, "embedded", "evidence");
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const invalid = { status: 400, body: { error: "INVALID_SELECTION" } };
const missing = { status: 404, body: { error: "EVIDENCE_NOT_FOUND" } };
const expired = { status: 409, body: { error: "SELECTION_UNAVAILABLE" } };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export async function requestFields(req: IncomingMessage, limit = 4096) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return;
    chunks.push(chunk);
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function ids(task: string) {
  const path = directory(task);
  return existsSync(path) ? readdirSync(path).filter(name => name.endsWith(".json") && uuid.test(name.slice(0,-5))) : [];
}

function lookup(task: string, name: string) {
  const data = JSON.parse(readFileSync(join(directory(task), name), "utf8"));
  const { rows, digest: hash, ...meta } = data;
  if (data.version !== 1 || data.taskId !== task || data.id + ".json" !== name || !Array.isArray(rows)
    || hash !== digest({ ...meta, rows })) throw Error("INVALID_EVIDENCE");
  return { meta: { ...meta, digest: hash } as Evidence, rows: rows as Row[] };
}

/** 回放只访问本任务保存的证据，禁止透传到设备端。 */
export function evidence(task: string, tail: string[]): RouteResult {
  if (!tail.length) {
    const items = ids(task).map(name => lookup(task, name).meta).sort((a,b) => b.createdAt - a.createdAt);
    return { status: 200, body: { items } };
  }
  if (tail.length !== 1 || !uuid.test(tail[0])) return missing;
  const name = tail[0] + ".json";
  if (!existsSync(join(directory(task), name))) return missing;
  const { meta, rows } = lookup(task, name);
  return { status: 200, body: { ...meta, rows } };
}

function publish(meta: Omit<Evidence, "digest">, rows: Row[]): RouteResult {
  const dir = directory(meta.taskId);
  if (ids(meta.taskId).length >= 128) return { status: 507, body: { error: "EVIDENCE_FULL" } };
  const info = { ...meta, digest: digest({ ...meta, rows }) };
  const temp = join(dir, meta.id + ".tmp");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(temp, JSON.stringify({ ...info, rows }), { mode: 0o600, flag: "wx" });
    renameSync(temp, join(dir, meta.id + ".json"));
    return { status: 200, body: info };
  } catch {
    try { unlinkSync(temp); } catch { /* 写入可能未创建文件。 */ }
    return { status: 507, body: { error: "EVIDENCE_WRITE_FAILED" } };
  }
}

/** 仅接受序号和标记。字节来自原始通道，拒绝缺口、跨任务和过期区间。 */
export async function saveClip(req: IncomingMessage, station: string | undefined, source: Source, linked: () => boolean) {
  const data = await requestFields(req).catch(() => undefined);
  if (!data || Object.keys(data).length !== 3) return invalid;
  const { from, to, label } = data;
  if (typeof from !== "number" || typeof to !== "number" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)
    || from < 1 || to < from || to-from >= 256 || typeof label !== "string" || !label.trim() || label.length > 120) return invalid;
  const rows: Row[] = [];
  let resource = "";
  while (from + rows.length <= to) {
    if (!linked()) return missing;
    const result = await readStation(station, source, source.taskId, [source.operation, String(from + rows.length - 1)]);
    const batch = result.body as { resource: string; gap: number; rows: Row[] };
    if (result.status !== 200 || batch.gap || !batch.rows?.length || (resource && batch.resource !== resource)) return expired;
    resource = batch.resource;
    for (const row of batch.rows) {
      if (row.seq !== from + rows.length) return expired;
      rows.push(row);
      if (row.seq === to) break;
    }
  }
  if (!linked()) return missing;
  return publish({ ...source, id: randomUUID(), version: 1, resource, label: label.trim(), kind: "clip",
    decoder: "frame" in rows[0] ? "can-v1" : "utf8-v1", createdAt: Date.now(), from, to, firstUs: rows[0].timeUs, lastUs: rows[rows.length-1].timeUs }, rows);
}
