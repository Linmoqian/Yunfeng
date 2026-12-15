// 按需启动受信的本机硬件进程，标准流故障时不重放请求。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import type { RouteResult } from "../routes.js";

type Status = { version: string; protocol: 1; capabilities: string[] };
const limit = 64 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseStatus(response: unknown, id: string): Status {
  if (!record(response) || response.id !== id) throw new Error("INVALID_RESPONSE");
  if (response.error === "PROTOCOL_MISMATCH") throw new Error("PROTOCOL_MISMATCH");
  const data = response.result;
  if (!record(data) || data.protocol !== 1 || typeof data.version !== "string" || !/^[a-zA-Z0-9._+-]{1,96}$/.test(data.version)
    || !Array.isArray(data.capabilities) || data.capabilities.length > 64
    || !data.capabilities.every((key: unknown) => typeof key === "string" && /^[a-zA-Z0-9._:-]{1,96}$/.test(key))) {
    throw new Error("INVALID_RESPONSE");
  }
  return { protocol: 1, version: data.version, capabilities: data.capabilities };
}

/** 一个 Server 只托管一个硬件进程，可信启动参数指定二进制文件。 */
export class HardwareHost {
  private child?: ChildProcessWithoutNullStreams;
  private handshake?: Promise<Status>;
  private generation = 0;
  private epoch=randomUUID();
  get clockId(){return this.epoch;}
  get session() { return this.child ? this.generation : 0; }
  constructor(private readonly binary?: string) {}

  /** 调用独立锁定设备的写入进程，任何通信故障都不可自动重试。 */
  program(cwd:string,job:object):Promise<{state:"succeeded"|"failed"|"unknown";stage:string;reason?:string;verified?:boolean}> {
    return new Promise((resolve,reject)=>{
      const fail=()=>reject(Error("PROGRAM_UNKNOWN"));
      if (!this.binary || !isAbsolute(this.binary)) return fail();
      const child=execFile(this.binary,["--program"],{cwd,windowsHide:true,maxBuffer:65536,
        env:{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP}},(error,out)=>{
        if(error) return fail();
        try {
          const {state,stage,verified,reason}=JSON.parse(out);
          if (!["prepare","identify","write","verify","reset","restore"].includes(stage)) return fail();
          if (state==="succeeded" && stage==="reset" && verified===true) return resolve({state,stage,verified});
          if ((state==="unknown" || state==="failed") && typeof reason==="string" && /^[A-Z_]{1,64}$/.test(reason)) {
            return resolve({state,stage,reason});
          }
        } catch { return fail(); }
        fail();
      });
      child.stdin?.once("error",fail);
      child.stdin?.end(JSON.stringify(job));
    });
  }

  /** 返回握手结果，不暴露可执行路径、标准错误或本机资源。 */
  async status(host?: string, origin?: string): Promise<RouteResult> {
    if (!host || !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host)
      || (origin !== undefined && !/^(?:(?:http|https):\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?|(?:tauri|https?):\/\/tauri\.localhost)$/.test(origin))) {
      return { status: 403, body: { error: "LOCAL_ONLY" } };
    }
    if (!this.binary || !isAbsolute(this.binary)) return { status: 503, body: { error: "HARDWARE_NOT_CONFIGURED" } };
    try {
      this.handshake ??= this.start(this.binary);
      return { status: 200, body: await this.handshake };
    } catch (err) {
      const code = err instanceof Error && ["PROTOCOL_MISMATCH", "INVALID_RESPONSE", "HARDWARE_TIMEOUT"].includes(err.message)
        ? err.message : "HARDWARE_UNAVAILABLE";
      this.close();
      return { status: 503, body: { error: code } };
    }
  }

  private readonly pending = new Map<string, {
    resolve: (data: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout;
  }>();

  private async start(binary: string): Promise<Status> {
    const child = spawn(binary, [], { windowsHide: true, shell: false, stdio: "pipe",
      env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } });
    this.child = child;
    this.generation++;
    this.epoch=randomUUID();
    child.stderr.resume();
    const fail = () => { if (this.child === child) this.close(); };
    child.once("error", fail);
    child.once("close", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    let frame = Buffer.alloc(0);
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.child !== child) return;
      frame = Buffer.concat([frame, chunk]);
      for (let end = frame.indexOf(10); end !== -1; end = frame.indexOf(10)) {
        if (end >= limit) return fail();
        let message: unknown;
        try { message = JSON.parse(frame.toString("utf8", 0, end)); }
        catch { return fail(); }
        if (!record(message) || typeof message.id !== "string") return fail();
        const entry = this.pending.get(message.id);
        if (!entry) return fail();
        clearTimeout(entry.timer);
        this.pending.delete(message.id);
        entry.resolve(message);
        frame = frame.subarray(end + 1);
      }
      if (frame.length >= limit) fail();
    });
    const id = randomUUID();
    return parseStatus(await this.send(id, { action: "hello", protocol: 1 }), id);
  }

  // 原生回执按操作号匹配。录制、回放取段和界面订阅可同时读取同一操作。
  private readonly tails = new Map<string, Promise<void>>();
  private queued = 0;

  private async send(id: string, command: object) {
    const previous = this.tails.get(id);
    const child = this.child;
    if (!child || this.queued >= 32) throw Error("HARDWARE_BUSY");
    this.queued++;
    let release!: () => void;
    const tail = new Promise<void>(resolve => { release = resolve; });
    this.tails.set(id, tail);
    try {
      if (previous) await previous;
      if (child !== this.child) throw Error("HARDWARE_CLOSED");
      return await this.sendNow(id, command);
    } finally {
      this.queued--;
      if (tail === this.tails.get(id)) this.tails.delete(id);
      release();
    }
  }

  private sendNow(id: string, command: object): Promise<Record<string, unknown>> {
    const child = this.child;
    const line = JSON.stringify({ ...command, id }) + "\n";
    if (!child || this.pending.has(id) || this.pending.size >= 32 || Buffer.byteLength(line) > limit) {
      throw new Error("HARDWARE_BUSY");
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("HARDWARE_TIMEOUT"));
        if (child === this.child) this.close();
      }, 5000);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(line);
    });
  }

  /** 仅预留已登记的通道，不连接设备。丢失回执时由调用方保留未知状态。 */
  async reserve(id: string, resource: string, ttlMs: number, bindings: { resource: string; physical: string }[]) {
    if (!this.handshake || !(await this.handshake).capabilities.includes("resource.reserve")) throw new Error("NOT_READY");
    const binding = await this.send(randomUUID(), { action: "bind", bindings });
    if (!record(binding.result) || binding.result.bound !== bindings.length) return "INVALID_BINDINGS";
    const reply = await this.send(id, { action: "reserve", resource, ttlMs });
    if (typeof reply.error === "string") return reply.error;
    if (!record(reply.result) || reply.result.state !== "reserved") throw new Error("INVALID_RESPONSE");
    return "reserved";
  }

  async transmit(id:string,resource:string,action:"uart.send"|"can.send",template:unknown) {
    const reply=await this.send(id,{action,resource,template});
    if (typeof reply.error==="string" && /^[A-Z_]{1,40}$/.test(reply.error)) return reply.error;
    if (!record(reply.result) || reply.result.driverAccepted!==true ||
      (action==="can.send" && reply.result.listeningRestored!==true)) throw Error("SEND_UNKNOWN");
    return "accepted";
  }

  async adapters() {
    const {result}=await this.send(randomUUID(),{action:"can.list"});
    if (!record(result) || !Array.isArray(result.adapters)) throw Error("PCAN_UNAVAILABLE");
    return result.adapters;
  }

  async openCan(id:string,resource:string,bitrate:number,dbc?:unknown) {
    const reply=await this.send(id,{action:"can.open",resource,bitrate,dbc});
    if (typeof reply.error==="string" && /^[A-Z_]{1,40}$/.test(reply.error)) return reply.error;
    if (!record(reply.result) || reply.result.state!=="listening" || reply.result.bitrate!==bitrate) throw Error("INVALID_RESPONSE");
    return "connected";
  }

  async can(id:string,resource:string,after:number) {
    const result=await this.send(id,{action:"can.read",resource,after});
    return parseUartBatch(result.result,after,true);
  }

  async openUart(id: string, resource: string, baud: number) {
    const reply = await this.send(id, { action: "uart.open", resource, baud });
    if (typeof reply.error === "string" && /^[A-Z_]{1,40}$/.test(reply.error)) return reply.error;
    if (!record(reply.result) || reply.result.state !== "connected" || reply.result.baud !== baud) throw Error("INVALID_RESPONSE");
    return "connected";
  }

  async uart(id: string, resource: string, after: number) {
    const reply = await this.send(id, { action: "uart.read", resource, after });
    return parseUartBatch(reply.result,after);
  }

  /** 仅供设备站管理者登记时枚举，歧义或缺少稳定身份时不允许绑定。 */
  async ports() {
    if (!this.handshake || !(await this.handshake).capabilities.includes("uart.list")) throw new Error("NOT_READY");
    const reply = await this.send(randomUUID(), { action: "uart.list" });
    if (!record(reply.result) || !Array.isArray(reply.result.ports) || reply.result.ports.length > 128) {
      throw new Error("UART_UNAVAILABLE");
    }
    const ports = reply.result.ports.map((row: unknown) => {
      if (!record(row) || typeof row.port !== "string" || !/^COM[0-9]+$/.test(row.port)
        || (row.fingerprint !== null && (typeof row.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(row.fingerprint)))) {
        throw new Error("INVALID_RESPONSE");
      }
      return { port: row.port, fingerprint: row.fingerprint };
    });
    return ports.map(({ port, fingerprint }) => ({
      port, fingerprint: fingerprint && ports.filter(p => p.port === port || p.fingerprint === fingerprint).length === 1
        ? fingerprint : null,
    }));
  }

  /** 关闭写端，让进程经 EOF 退出。超时才强制回收。 */
  close(): void {
    const child = this.child;
    this.child = undefined;
    this.handshake = undefined;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("HARDWARE_UNAVAILABLE"));
    }
    this.pending.clear();
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    timer.unref();
    child.once("close", () => clearTimeout(timer));
  }

  async release(id: string, resource: string) {
    const reply = await this.send(id, { action: "release", resource });
    return record(reply.result) && reply.result.state === "released";
  }

  async held(id: string, resource: string) {
    const reply = await this.send(id, { action: "inspect", resource });
    if (!record(reply.result) || (reply.result.state !== "reserved" && reply.result.state !== "not_held")) {
      throw new Error("INVALID_RESPONSE");
    }
    return reply.result.state === "reserved";
  }
}

/** 本机与定向读取共用序列、容量和数据校验，拒绝游标回退。 */
export function parseUartBatch(value:unknown, after:number,can=false) {
  if (record(value) && value.kind==="can") can=true;
  if (!record(value) || !Array.isArray(value.rows) || value.rows.length > (can?128:4) || typeof value.disconnected !== "boolean"
    || typeof value.gap !== "number" || !Number.isSafeInteger(value.gap) || value.gap < 0
    || value.cursor !== after + value.gap + value.rows.length) throw Error("INVALID_RESPONSE");
  let seq = after + value.gap;
  const rows = value.rows.map((item: unknown) => {
    if (!record(item) || item.seq !== ++seq || typeof item.timeUs !== "number" || !Number.isSafeInteger(item.timeUs)
      || typeof item.hex !== "string" || !/^(?:[a-f0-9]{2}){0,1024}$/.test(item.hex) || (!can && !item.hex)
      || typeof item.text !== "string" || item.text.length > 1026) throw Error("INVALID_RESPONSE");
    const row={seq,timeUs:item.timeUs,text:item.text,hex:item.hex};
    if (!can) return row;
    if (!record(item.frame)) throw Error("INVALID_FRAME");
    const {canId,extended,dlc,rtr,deviceUs}=item.frame;
    if (typeof canId!=="number" || !Number.isInteger(canId) || canId<0 || canId>(extended?0x1fffffff:0x7ff)
      || typeof extended!=="boolean" || typeof rtr!=="boolean" || typeof dlc!=="number" || !Number.isInteger(dlc)
      || dlc<0 || dlc>8 || item.hex.length!==(rtr?0:dlc*2) || typeof deviceUs!=="number"
      || !Number.isSafeInteger(deviceUs) || deviceUs<0) throw Error("INVALID_FRAME");
    return {...row,frame:{canId,extended,dlc,rtr,deviceUs,...(item.frame.dbc!==undefined?{dbc:decodeSignals(item.frame.dbc)}:{})}};
  });
  return { rows, gap: value.gap, cursor: value.cursor, disconnected: value.disconnected,
    ...(can ? {kind:"can",error:typeof value.error==="string" && /^[A-Z_]{1,40}$/.test(value.error)?value.error:null} : {}) };
}

function decodeSignals(value:unknown) {
  if (!record(value) || typeof value.source!=="string" || value.source.length>96 || /[\\/]/.test(value.source)
    || typeof value.version!=="string" || value.version.length>96 || typeof value.digest!=="string"
    || !/^[a-f0-9]{64}$/.test(value.digest)) throw Error("INVALID_DBC");
  const meta={source:value.source,version:value.version,digest:value.digest};
  if (typeof value.reason==="string" && /^[A-Z_]{1,40}$/.test(value.reason)) return {...meta,reason:value.reason};
  if (!Array.isArray(value.signals) || value.signals.length>32) throw Error("INVALID_DBC");
  const signals=value.signals.map((s:unknown)=>{
    if (!record(s) || typeof s.name!=="string" || !/^[a-zA-Z0-9_]{1,64}$/.test(s.name) || typeof s.value!=="number"
      || !Number.isFinite(s.value) || typeof s.unit!=="string" || s.unit.length>32) throw Error("INVALID_SIGNAL");
    return {name:s.name,value:s.value,unit:s.unit};
  });
  return {...meta,signals};
}
