// 普通任务 Server 只读指定的本机设备站，站点控制凭据不下发到页面。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { RouteResult } from "../routes.js";
import type { Instance } from "./ledger.js";
import { remoteRead } from "./remote-reader.js";

const unavailable = { status: 503, body: { error: "STATION_UNAVAILABLE" } };
const missing = { status: 404, body: { error: "CAPTURE_NOT_FOUND" } };

/** 路由仅接收目标实例、已知任务和操作号，不提供 URL 或方法透传。 */
export async function readStation(home: string | undefined, ids: Instance, task: string, tail: string[]): Promise<RouteResult> {
  if (!home || !isAbsolute(home)) return unavailable;
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(task)) return missing;
  let path = "uart/" + task;
  if (tail.length) {
    if (tail.length !== 2 || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(tail[0]) || !/^\d{1,15}$/.test(tail[1])) return missing;
    path = tail[0] + "/uart/" + task + "/" + tail[1];
  }
  try {
    const runtime = JSON.parse(await readFile(join(home, "runtime.json"), "utf8"));
    if (typeof runtime?.nodeId !== "string" || typeof runtime.server !== "string"
      || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(runtime.server)
      || !Number.isSafeInteger(runtime.serverPid) || runtime.serverPid <= 0) return missing;
    process.kill(runtime.serverPid, 0);
    if (runtime.nodeId !== ids.nodeId) return await remoteRead(home,runtime,ids,task,tail);
    const token = await readFile(join(home, "station.token"), "utf8");
    if (!/^[a-f0-9]{64}$/.test(token)) return unavailable;
    const response = await fetch(runtime.server + "/api/hardware/operations/" + path, {
      headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return response.status === 404 ? missing : unavailable;
    const body = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return unavailable;
    const value = body as Record<string, unknown>;
    if (value.nodeId !== ids.nodeId || value.memberId !== ids.memberId || value.taskId !== task
      || (tail.length ? value.id !== tail[0] : !Array.isArray(value.channels))) return missing;
    return { status: 200, headers: { "Cache-Control": "no-store" }, body: value };
  } catch { return unavailable; }
}
