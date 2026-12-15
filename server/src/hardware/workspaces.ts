// 任务内程序关联只保存定位信息，不授予程序或设备操作权。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dirname, join } from "node:path";
import type { RouteResult } from "../routes.js";
import { getTaskContext } from "../task/task-context.js";
import { getTasksDir } from "../task/task-store.js";
import type { Instance } from "./ledger.js";
import { readStation } from "./station-reader.js";
import { evidence, saveClip } from "./evidence.js";
import { recording, recordings, startRecording } from "./recordings.js";
import { diagnosis } from "./diagnosis.js";
import { writeHistory } from "./write-history.js";
import { taskReceipts } from "./agent-run.js";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const taskId = /^[a-zA-Z0-9_-]{1,128}$/;
const matches = (a: Instance, b: Instance) => a.nodeId === b.nodeId && a.memberId === b.memberId;
const pathFor = (id: string) => join(getTasksDir(), id, "embedded", "programs.json");

function load(id: string): Instance[] {
  let value;
  try { value = JSON.parse(readFileSync(pathFor(id), "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
  if (value?.version !== 1 || !Array.isArray(value.programs) || value.programs.length > 128
    || !value.programs.every((item: Instance) => item && typeof item.nodeId === "string" && uuid.test(item.nodeId)
      && typeof item.memberId === "string" && uuid.test(item.memberId))) throw new Error("UNREADABLE_WORKSPACE");
  return value.programs.map(({ nodeId, memberId }: Instance) => ({ nodeId, memberId }));
}

export function linkedProgram(id:string,target:Instance) {
  return taskId.test(id) && load(id).some(item=>matches(item,target));
}

function save(id: string, programs: Instance[]) {
  const file = pathFor(id);
  const temp = file + "." + randomUUID() + ".tmp";
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(temp, JSON.stringify({ version: 1, programs }), { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* 文件可能尚未创建。 */ }
    throw error;
  }
}

/** 仅本机普通任务 Server 提供，路径中不接受设备定位、命令或脚本。 */
export async function workspaceRoute(req: IncomingMessage, route: string, station?: string): Promise<RouteResult> {
  const { origin, host } = req.headers;
  if (!host || !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host)
    || (origin && !/^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?|(?:tauri|https?):\/\/tauri\.localhost)$/.test(origin))
    || (req.method !== "GET" && req.headers["content-type"] !== "application/json")) {
    return { status: 403, body: { error: "LOCAL_ONLY" } };
  }
  const { store } = getTaskContext();
  const parts = route.split("/").slice(2);
  const [kind, id] = parts;
  const [nodeId, memberId] = parts.slice(kind === "related" ? 1 : 2);
  const target = { nodeId, memberId };
  const valid = uuid.test(nodeId) && uuid.test(memberId);
  const missing = { status: 404, body: { error: "WORKSPACE_NOT_FOUND" } };
  try {
    if (kind === "related" && parts.length === 3 && valid && req.method === "GET") {
      const taskIds: string[] = [];
      let incomplete = false;
      for (const task of store.findAll()) {
        if (task.status === "archived" || !taskId.test(task.id)) continue;
        try {
          if (load(task.id).some(item => matches(item, target))) taskIds.push(task.id);
        } catch { incomplete = true; }
      }
      return { status: 200, body: incomplete ? { taskIds, incomplete } : { taskIds } };
    }
    const task = taskId.test(id) && store.get(id);
    if (kind !== "workspaces" || !task || task.status === "archived") return missing;
    if (parts[2] === "diagnosis" && parts.length === 4) return await diagnosis(req,id,parts[3]);
    if (parts[2] === "evidence") {
      if (req.method === "POST" && parts.length === 5 && parts[4] === "stop") return recording(id,parts[3],true);
      if (req.method !== "GET") return missing;
      if (parts.length === 4 && parts[3] === "recordings") {
        return { status: 200, body: { items: recordings(id) } };
      }
      const saved = evidence(id, parts.slice(3));
      if (parts.length !== 3) return saved.status === 404 && parts.length === 4 ? recording(id,parts[3]) : saved;
      const items = [...(saved.body as { items: { createdAt: number }[] }).items,...recordings(id)];
      return { status: 200, body: { items: items.sort((a,b) => b.createdAt - a.createdAt) } };
    }
    const programs = load(id);
    if (req.method === "GET" && valid && parts.length===5 && parts[4]==="operations") {
      if (!programs.some(item=>matches(item,target))) return missing;
      return {status:200,headers:{"Cache-Control":"no-store"},body:{items:[...taskReceipts(id,target),...writeHistory(station,id,target)]}};
    }
    if (req.method === "POST" && valid && parts.length === 7 && parts[4] === "uart" && ["clips","record"].includes(parts[6])) {
      const linked = () => {
        const active = store.get(id);
        return !!active && active.status !== "archived" && load(id).some(item => matches(item, target));
      };
      const saveAction = parts[6] === "record" ? startRecording : saveClip;
      return await saveAction(req, station, { ...target, taskId: id, operation: parts[5] }, linked);
    }
    if (req.method === "GET" && parts[4] === "uart" && valid) {
      if (!programs.some(item => matches(item, target))) return missing;
      const result = await readStation(station, target, id, parts.slice(5));
      const active = store.get(id);
      return active && active.status !== "archived" && load(id).some(item => matches(item, target)) ? result : missing;
    }
    if (req.method === "GET" && parts.length === 2) return { status: 200, body: { version: 1, programs } };
    if (!valid || parts.length !== 4 || !["POST", "DELETE"].includes(req.method ?? "")) return missing;
    const index = programs.findIndex(item => matches(item, target));
    if (req.method === "POST" && index < 0) {
      if (programs.length >= 128) return { status: 409, body: { error: "WORKSPACE_FULL" } };
      programs.push(target);
      save(id, programs);
    } else if (req.method === "DELETE" && index >= 0) {
      programs.splice(index, 1);
      save(id, programs);
    }
    return { status: 200, body: { version: 1, programs } };
  } catch { return { status: 409, body: { error: "WORKSPACE_UNAVAILABLE" } }; }
}
