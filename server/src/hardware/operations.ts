// 在请求发往原生进程前持久化操作号，按实例归属查询完整回执。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { HardwareHost } from "./host.js";
import type { Instance, Receipt, Reservation, StationLedger } from "./ledger.js";

export function bindings(home: string, memberId: string) {
  const key = createHash("sha256").update(memberId).digest("hex");
  const dir = join(home, "bindings", key);
  return readdirSync(dir).filter(name => /^resource-[a-z][a-z0-9_-]{0,63}\.json$/.test(name)).map(name => {
    const row: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
    if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string"
      || name !== "resource-" + row.id + ".json" || !("fingerprint" in row)
      || typeof row.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("INVALID_BINDING");
    const kind = "kind" in row ? row.kind : undefined;
    return { resource: row.id, physical: row.fingerprint,dbc:kind==="pcan" && "dbc" in row ? row.dbc:undefined, uart: kind === "uart", pcan: kind === "pcan",probe:kind==="probe",board:kind==="board" };
  });
}

function valid(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(id);
}

async function body(req: IncomingMessage): Promise<Reservation | undefined> {
  if (req.headers["content-type"] !== "application/json" || Number(req.headers["content-length"]) > 4096) return;
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) return;
    chunks.push(chunk);
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return parseOperation(data);
}

export function parseOperation(data: unknown): Reservation | undefined {
  if (!data || typeof data !== "object"
    || !("id" in data) || !valid(data.id) || !("taskId" in data) || !valid(data.taskId)
    || !("action" in data)
    || !("resource" in data) || typeof data.resource !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(data.resource)
    || !("ttlMs" in data) || typeof data.ttlMs !== "number" || !Number.isInteger(data.ttlMs)
    || data.ttlMs < 1 || data.ttlMs > 300000) return;
  const args = { id: data.id, taskId: data.taskId, resource: data.resource, ttlMs: data.ttlMs };
  if (data.action === "resource.reserve" && Object.keys(data).length === 5) return { ...args, action: data.action };
  if (data.action === "can.capture" && Object.keys(data).length === 6 && "baud" in data
    && typeof data.baud === "number" && [125000,250000,500000,1000000].includes(data.baud)) {
    return {...args, action:data.action, baud:data.baud};
  }
  if (data.action === "uart.capture" && Object.keys(data).length === 6 && "baud" in data
    && typeof data.baud === "number" && Number.isInteger(data.baud) && data.baud >= 300 && data.baud <= 4000000) {
    return { ...args, action: data.action, baud: data.baud };
  }
}

export async function refresh(receipt: Receipt, ledger: StationLedger, hardware: HardwareHost): Promise<Receipt> {
  receipt = ledger.get(receipt, receipt.id) ?? receipt;
  if (receipt.action === "sequence" || receipt.state !== "running" || receipt.cancel) return receipt;
  if (receipt.session !== hardware.session) return ledger.save({ ...receipt, state: "interrupted" });
  let held: boolean;
  try { held = await hardware.held(receipt.id, receipt.resource); }
  catch {
    const current = ledger.get(receipt, receipt.id) ?? receipt;
    if (current.state !== "running" || current.cancel || current.session === hardware.session) return current;
    return ledger.save({ ...current, state: "interrupted" });
  }
  const current = ledger.get(receipt, receipt.id) ?? receipt;
  if (current.cancel || current.state !== "running" || held) return current;
  return ledger.save({ ...current, state: "succeeded" });
}

export async function cancel(receipt: Receipt, ledger: StationLedger, hardware: HardwareHost) {
  receipt = ledger.get(receipt, receipt.id) ?? receipt;
  if (!receipt.cancel && receipt.state === "running") {
    if (receipt.action === "sequence") {
      receipt.state="cancelled";
      receipt.cancel="finished";
      ledger.save(receipt);
      const step=receipt.current && ledger.get(receipt,receipt.current);
      if (step && step.delegationId===receipt.delegationId) await cancel(step,ledger,hardware);
    } else {
      receipt.cancel = "pending";
      ledger.save(receipt);
      const released = await hardware.release(receipt.id, receipt.resource).catch(() => false);
      receipt.cancel = released ? "released" : "unknown";
      receipt.state = released ? "cancelled" : "unknown";
      ledger.save(receipt);
    }
  }
  const { nodeId, memberId, id, state } = receipt;
  const result = receipt.cancel ?? (state === "unknown" || state === "dispatching" ? "unknown" : "finished");
  return { status: 200, body: { nodeId, memberId, id, cancel: result } };
}

/** 先持久化撤权，再逐一释放仍占用的可中断资源。确认撤权与确认释放分别记录。 */
export async function revokeGrant(ids:Instance,id:string,ledger:StationLedger,hardware:HardwareHost) {
  const row = ledger.revoke(ids,id);
  if (row) {
    for (const receipt of ledger.active(ids,id)) await cancel(receipt,ledger,hardware);
  }
  return row;
}

export async function operations(req: IncomingMessage, route: string, ids: Instance, home: string,
  ledger: StationLedger, hardware: HardwareHost) {
  const list = route.match(/^\/hardware\/operations\/uart\/([a-zA-Z0-9_-]{1,96})$/);
  if (req.method === "GET" && list) {
    return { status: 200, body: { ...ids, taskId: list[1], channels: ledger.channels(ids, list[1], hardware.session) } };
  }
  const read = route.match(/^\/hardware\/operations\/([a-zA-Z0-9_.:-]{1,96})\/uart\/([a-zA-Z0-9_.:-]{1,96})\/(\d{1,15})$/);
  if (req.method === "GET" && read) {
    return readUart(ids,read[1],read[2],Number(read[3]),ledger,hardware);
  }
  const cancellation = route.match(/^\/hardware\/operations\/([a-zA-Z0-9_.:-]{1,96})\/cancel$/);
  if (req.method === "POST" && cancellation) {
    const current = ledger.get(ids, cancellation[1]);
    if (!current) return { status: 404, body: { error: "NOT_FOUND" } };
    return cancel(await refresh(current, ledger, hardware), ledger, hardware);
  }
  const match = route.match(/^\/hardware\/operations\/([a-zA-Z0-9_.:-]{1,96})$/);
  if (req.method === "GET" && match) {
    const receipt = ledger.get(ids, match[1]);
    return receipt ? { status: 200, body: await refresh(receipt, ledger, hardware) } : { status: 404, body: { error: "NOT_FOUND" } };
  }
  if (route !== "/hardware/operations" || req.method !== "POST") return { status: 404, body: { error: "NOT_FOUND" } };
  const request = await body(req).catch(() => undefined);
  if (!request) return { status: 400, body: { error: "INVALID_OPERATION" } };
  const old = ledger.get(ids, request.id);
  if (old) {
    if (old.delegationId || old.taskId !== request.taskId || old.resource !== request.resource || old.ttlMs !== request.ttlMs || old.action !== request.action || old.baud !== request.baud) {
      return { status: 409, body: { error: "OPERATION_CONFLICT" } };
    }
    return { status: 200, body: await refresh(old, ledger, hardware) };
  }
  const resources = bindings(home, ids.memberId);
  if (!resources.some(row => row.resource === request.resource && (request.action !== "uart.capture" || row.uart) && (request.action !== "can.capture" || row.pcan))) {
    return { status: 404, body: { error: "RESOURCE_UNKNOWN" } };
  }
  const receipt = ledger.begin(ids, request);
  return dispatch(receipt,resources,ledger,hardware);
}

export async function dispatch(receipt: Receipt, resources: ReturnType<typeof bindings>, ledger: StationLedger, hardware: HardwareHost) {
  if (receipt.action === "artifact.receive" || receipt.action === "firmware.receive" || receipt.action === "sequence" || receipt.action === "firmware.flash" || receipt.action==="can.send" || receipt.action==="uart.send") throw Error("INVALID_OPERATION");
  const request = receipt;
  try {
    const result = await hardware.reserve(request.id, request.resource, request.ttlMs,
      resources.map(({ resource, physical }) => ({ resource, physical })));
    if (result === "reserved") {
      if (request.action === "uart.capture" || request.action === "can.capture") {
        const state = request.action==="can.capture" ? await hardware.openCan(request.id,request.resource,request.baud,
          resources.find(row=>row.resource===request.resource)?.dbc)
          : await hardware.openUart(request.id, request.resource, request.baud);
        if (state !== "connected") {
          const released = await hardware.release(request.id, request.resource).catch(() => false);
          return { status: 200, body: ledger.save({ ...receipt, state: released ? "failed" : "unknown", reason: state }) };
        }
      }
      receipt.state = "running";
      receipt.session = hardware.session;
      receipt.expiresAt = Date.now() + request.ttlMs;
      if (receipt.delegationId) {
        const grant = ledger.delegation(receipt,receipt.delegationId);
        if (!grant || grant.revokedAt !== null || grant.expiresAt <= Date.now()) {
          ledger.save(receipt);
          await cancel(receipt,ledger,hardware);
          return {status:200,body:ledger.get(receipt,receipt.id) ?? receipt};
        }
      }
      setTimeout(() => {
        void refresh(receipt, ledger, hardware).catch(() => undefined);
      }, request.ttlMs + 10).unref();
    } else {
      receipt.state = "failed";
      receipt.reason = result === "RESOURCE_BUSY" ? result : "RESERVATION_FAILED";
    }
  } catch {
    receipt.state = "unknown";
  }
  return { status: 200, body: ledger.save(receipt) };
}

export async function readUart(ids:Instance, id:string, task:string, after:number, ledger:StationLedger, hardware:HardwareHost) {
  const receipt = ledger.get(ids, id);
  if ((receipt?.action !== "uart.capture" && receipt?.action!=="can.capture") || receipt.taskId !== task || receipt.state !== "running"
    || receipt.cancel || receipt.session !== hardware.session || receipt.expiresAt <= Date.now()) {
    return { status: 404, body: { error: "NOT_FOUND" } };
  }
  const batch = receipt.action==="can.capture" ? await hardware.can(receipt.id,receipt.resource,after) : await hardware.uart(receipt.id, receipt.resource, after);
  const current = ledger.get(ids, receipt.id);
  if (current?.state !== "running" || current.cancel || current.expiresAt <= Date.now()) {
    return { status: 404, body: { error: "NOT_FOUND" } };
  }
  if (batch.disconnected) {
    ledger.save({ ...current, state: "interrupted", reason: receipt.action==="can.capture" ? "CAN_DISCONNECTED" : "UART_DISCONNECTED" });
    await hardware.release(receipt.id, receipt.resource).catch(() => false);
  }
  return { status: 200, body: { nodeId:ids.nodeId,memberId:ids.memberId, id: receipt.id, taskId: receipt.taskId, resource: receipt.resource, clockId:hardware.clockId,...batch } };
}
