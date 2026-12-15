// 仅允许无窗口设备站的本机管理者访问当前实例的授权记录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { transmit } from "./transmit.js";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { isAbsolute, join } from "node:path";
import type { RouteResult } from "../routes.js";
import type { HardwareHost } from "./host.js";
import { StationLedger } from "./ledger.js";
import { operations } from "./operations.js";
import { workspaceRoute } from "./workspaces.js";
import { checkSend, invoke, manage, summary } from "./delegations.js";
import { requestFields } from "./evidence.js";
import { receive } from "./peer.js";

function identify(home: string, withOwner: true): import("./delegations.js").Program;
function identify(home: string): import("./ledger.js").Instance;
function identify(home: string, withOwner = false) {
  const data: unknown = JSON.parse(readFileSync(join(home, "program.json"), "utf8"));
  if (!data || typeof data !== "object" || !("memberId" in data) || !("nodeId" in data)
    || typeof data.nodeId !== "string" || typeof data.memberId !== "string"
    || ![data.memberId, data.nodeId].every(id => /^[a-f0-9-]{36}$/i.test(id))) {
    throw new Error("INVALID_PROGRAM");
  }
  const ids = { nodeId: data.nodeId, memberId: data.memberId };
  if (!withOwner) return ids;
  if (!("ownerId" in data) || typeof data.ownerId !== "string") throw Error("INVALID_OWNER");
  return {...ids,ownerId:data.ownerId};
}

export class HardwareAdmin {
  private readonly token?: Buffer;
  private readonly ledger?: StationLedger;

  constructor(private readonly hardware: HardwareHost, private readonly home?: string, private readonly readStation?: string) {
    if (!home) return;
    if (!isAbsolute(home)) throw new Error("INVALID_STATION_HOME");
    const secret = randomBytes(32).toString("hex");
    this.token = Buffer.from("Bearer " + secret);
    writeFileSync(join(home, "station.token"), secret, { mode: 0o600 });
    this.ledger = new StationLedger(home);
  }

  /** 状态入口只返回进程信息，任何管理查询都要求当前站点凭据。 */
  async route(req: IncomingMessage, route: string): Promise<RouteResult> {
    const { origin, host, authorization } = req.headers;
    if (route === "/hardware/status" && req.method === "GET") return this.hardware.status(host, origin);
    if (!this.home && /^\/hardware\/(workspaces|related)\//.test(route)) return workspaceRoute(req, route, this.readStation);
    const auth = Buffer.from(authorization ?? "");
    if (!this.token || !this.home || !this.ledger || origin !== undefined
      || host !== "127.0.0.1:" + req.socket.localPort
      || auth.length !== this.token.length || !timingSafeEqual(auth, this.token)) {
      return { status: 403, body: { error: "STATION_AUTH_REQUIRED" } };
    }
    if (route === "/hardware/adapters" && req.method === "GET") {
      try {
        const ids = identify(this.home);
        if ((await this.hardware.status(host)).status !== 200) throw Error("NOT_READY");
        return {status:200,body:{...ids,adapters:await this.hardware.adapters()}};
      } catch { return {status:503,body:{error:"PCAN_UNAVAILABLE"}}; }
    }
    if (route === "/hardware/ports" && req.method === "GET") {
      try {
        const ids = identify(this.home);
        if ((await this.hardware.status(host)).status !== 200) throw Error("NOT_READY");
        return { status: 200, body: { ...ids, ports: await this.hardware.ports() } };
      } catch { return { status: 503, body: { error: "UART_UNAVAILABLE" } }; }
    }
    if (route === "/hardware/peer" && req.method === "POST" && req.headers["content-type"] === "application/json") {
      try {
        const program = identify(this.home,true);
        const data = await requestFields(req,131072);
        const result = await receive(data,program,this.home,this.ledger,this.hardware);
        return {status:200,body:{nodeId:program.nodeId,result}};
      } catch { return {status:503,body:{error:"STATION_UNAVAILABLE"}}; }
    }
    if (["/hardware/invoke","/hardware/check-send","/hardware/send"].includes(route)
      && req.method === "POST" && req.headers["content-type"] === "application/json") {
      try {
        const program = identify(this.home,true);
        const caller = {nodeId:program.nodeId,memberId:program.ownerId};
        const data = await requestFields(req);
        if (data && route === "/hardware/send") return await transmit(this.home,program,caller,this.ledger,this.hardware,data);
        if (data && route === "/hardware/check-send") return await checkSend(this.home,program,data,this.ledger);
        if (data) return await invoke(data,caller,program,this.home,this.ledger,this.hardware);
      } catch { return { status:503,body:{error:"STATION_UNAVAILABLE"} }; }
      return {status:403,body:{error:"DELEGATION_DENIED"}};
    }
    if (route.startsWith("/hardware/operations")) {
      try {
        return await operations(req, route, identify(this.home), this.home, this.ledger, this.hardware);
      } catch { return { status: 503, body: { error: "STATION_UNAVAILABLE" } }; }
    }
    if (route === "/hardware/delegations" && req.method === "GET") {
      try {
        const ids = identify(this.home);
        return { status: 200, body: { ...ids, delegations: this.ledger.delegations(ids).map(summary) } };
      } catch {
        return { status: 503, body: { error: "STATION_UNAVAILABLE" } };
      }
    }
    if (route.startsWith("/hardware/delegations")) {
      try { return await manage(req,route,this.home,identify(this.home,true),this.ledger,this.hardware); }
      catch { return { status: 503, body: { error: "STATION_UNAVAILABLE" } }; }
    }
    return { status: 404, body: { error: "UNKNOWN_HARDWARE_ROUTE" } };
  }
}
