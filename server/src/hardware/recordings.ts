// 本机主动录制，限制并发、磁盘用量和单次读取，独立于工作台订阅。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { RouteResult } from "../routes.js";
import { getTasksDir } from "../task/task-store.js";
import { requestFields, type Row, type Source } from "./evidence.js";
import { readStation } from "./station-reader.js";

type Meta = Source & {
  version: 1; id: string; kind: "recording"; state: "recording" | "stopped"; createdAt: number;
  label: string; resource: string; maxBytes: number; bytes: number; gap: number; decoder: "utf8-v1"|"can-v1";
  from: number; to: number; firstUs: number; lastUs: number; reason?: string; digest?: string;
};
const active = new Map<string, Recorder>();
const dir = (task: string) => join(getTasksDir(), task, "embedded", "recordings");
const fail = (status: number, error: string) => ({ status, body: { error } });
const ok = (body: object) => ({ status: 200, body });
const hash = (data: string) => createHash("sha256").update(data).digest("hex");
const file = (task: string, id: string) => join(dir(task), id);
const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function metadata(task: string, id: string): Meta {
  const current = active.get(id)?.meta;
  if (current?.taskId === task) return current;
  const saved = JSON.parse(readFileSync(file(task, id) + ".json", "utf8"));
  if (saved.taskId !== task || saved.id !== id || saved.version !== 1) throw Error("INVALID_RECORDING");
  if (saved.state === "recording") return { ...saved, state: "stopped", reason: "interrupted" };
  return saved;
}

export function recordings(task: string) {
  if (!existsSync(dir(task))) return [];
  return readdirSync(dir(task)).filter(name => name.endsWith(".json") && valid.test(name.slice(0,-5)))
    .map(name => metadata(task,name.slice(0,-5)));
}

export function recording(task: string, id: string, stop = false): RouteResult {
  if (!valid.test(id) || !existsSync(file(task,id)+".json")) return fail(404,"EVIDENCE_NOT_FOUND");
  const meta = metadata(task,id);
  if (stop) return ok(active.get(id)?.finish("manual") ?? meta);
  if (meta.state === "recording") return ok(meta);
  const raw = readFileSync(file(task,id)+".jsonl","utf8");
  if (!meta.digest || hash(raw) !== meta.digest) return fail(409,"RECORDING_INCOMPLETE");
  return ok({ ...meta, rows: raw.split("\n").filter(Boolean).map(line => JSON.parse(line)) });
}

class Recorder {
  private readonly path: string;
  private timer?: NodeJS.Timeout;
  private readonly digest = createHash("sha256");

  constructor(readonly meta: Meta, private station: string | undefined, private linked: () => boolean) {
    this.path = file(meta.taskId,meta.id);
    mkdirSync(dir(meta.taskId),{recursive:true});
    writeFileSync(this.path+".jsonl","",{flag:"wx",mode:0o600});
    this.save();
  }

  private save() {
    writeFileSync(this.path+".tmp", JSON.stringify(this.meta), {mode:0o600});
    renameSync(this.path+".tmp", this.path+".json");
  }

  finish(reason: string) {
    if (this.meta.state === "stopped") return this.meta;
    clearTimeout(this.timer);
    active.delete(this.meta.id);
    Object.assign(this.meta, { state:"stopped", reason, digest:this.digest.digest("hex") });
    try { this.save(); } catch { this.meta.reason = "storage"; }
    return this.meta;
  }

  async tick(): Promise<Meta> {
    const m = this.meta;
    try {
      if (!this.linked()) return this.finish("unlinked");
      const response = await readStation(this.station,m,m.taskId,[m.operation,String(m.to)]);
      if (m.state !== "recording") return m;
      if (!this.linked()) return this.finish("unlinked");
      if (response.status !== 200) return this.finish("unavailable");
      const batch = response.body as { resource: string; rows: Row[]; disconnected: boolean };
      if (m.resource && batch.resource !== m.resource) return this.finish("changed");
      m.resource = batch.resource;
      for (const row of batch.rows) {
        const line = JSON.stringify(row)+"\n";
        const bytes = Buffer.byteLength(line);
        if (m.bytes + bytes > m.maxBytes) return this.finish("capacity");
        appendFileSync(this.path+".jsonl",line);
        this.digest.update(line);
        if (!m.from) { m.from=row.seq; m.firstUs=row.timeUs; }
        m.bytes += bytes;
        m.gap += row.seq - m.to - 1;
        m.to = row.seq;
        m.lastUs = row.timeUs;
      }
      if (batch.disconnected) return this.finish("disconnected");
      this.timer = setTimeout(() => void this.tick(), batch.rows.length === 4 ? 5 : 80).unref();
      return m;
    } catch { return this.finish("storage"); }
  }
}

/** 写入限于指定任务目录，禁止浏览器传入日志正文或文件名。 */
export async function startRecording(req: IncomingMessage, station: string | undefined, source: Source, linked: () => boolean) {
  const data = await requestFields(req).catch(() => undefined);
  if (!data || Object.keys(data).length !== 2 || typeof data.label !== "string" || !data.label.trim()
    || data.label.length > 120 || typeof data.maxBytes !== "number" || !Number.isSafeInteger(data.maxBytes)
    || data.maxBytes < 1 || data.maxBytes > 8388608) return fail(400,"INVALID_RECORDING");
  if (!linked() || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(source.operation)) return fail(404,"CAPTURE_NOT_FOUND");
  const available = await readStation(station,source,source.taskId,[]);
  if (available.status !== 200) return available;
  const { channels } = available.body as { channels: { id: string; resource: string; kind?:string }[] };
  const channel = channels.find(item => item.id === source.operation);
  if (!channel || !linked()) return fail(404,"CAPTURE_NOT_FOUND");
  const previous = recordings(source.taskId);
  if (active.size >= 8 || previous.some(m => m.state === "recording" && m.nodeId === source.nodeId
    && m.memberId === source.memberId && m.operation === source.operation)) return fail(409,"ALREADY_RECORDING");
  if (previous.length >= 128 || previous.reduce((sum,m) => sum + (m.state === "recording" || m.reason === "interrupted"
    ? m.maxBytes : m.bytes), data.maxBytes) > 67108864) return fail(507,"EVIDENCE_FULL");
  try {
    const session = new Recorder({ ...source, id: randomUUID(), version:1, kind:"recording", state:"recording",
      createdAt:Date.now(), label:data.label.trim(), resource:channel.resource, maxBytes:data.maxBytes, bytes:0, gap:0,
      decoder:channel.kind==="can"?"can-v1":"utf8-v1", from:0, to:0, firstUs:0, lastUs:0 },station,linked);
    active.set(session.meta.id,session);
    return ok(await session.tick());
  } catch { return fail(507,"EVIDENCE_WRITE_FAILED"); }
}
