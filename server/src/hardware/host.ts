// 按需启动受信的本机硬件进程，标准流故障时不重放请求。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import type { RouteResult } from "../routes.js";

type Status = { version: string; protocol: 1; capabilities: string[] };
const limit = 64 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseStatus(line: Buffer, id: string): Status {
  const response: unknown = JSON.parse(line.toString("utf8"));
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
  constructor(private readonly binary?: string) {}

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

  private start(binary: string): Promise<Status> {
    const child = spawn(binary, [], { windowsHide: true, shell: false, stdio: "pipe",
      env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } });
    this.child = child;
    child.stderr.resume();
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => reject(new Error("HARDWARE_TIMEOUT")), 5000);
      const fail = () => {
        clearTimeout(timer);
        if (this.child === child) this.close();
        reject(new Error("HARDWARE_UNAVAILABLE"));
      };
      child.once("error", fail);
      child.once("close", fail);
      child.stdin.on("error", fail);
      child.stdout.on("error", fail);
      let frame = Buffer.alloc(0);
      let ready = false;
      child.stdout.on("data", (chunk: Buffer) => {
        if (ready || frame.length + chunk.length > limit) return fail();
        frame = Buffer.concat([frame, chunk]);
        const end = frame.indexOf(10);
        if (end === -1) return;
        clearTimeout(timer);
        try {
          if (end !== frame.length - 1) throw new Error("INVALID_RESPONSE");
          const status = parseStatus(frame, id);
          ready = true;
          resolve(status);
        } catch (error) { reject(error); }
      });
      child.stdin.write(JSON.stringify({ action: "hello", id, protocol: 1 }) + "\n");
    });
  }

  /** 关闭写端，让进程经 EOF 退出。超时才强制回收。 */
  close(): void {
    const child = this.child;
    this.child = undefined;
    this.handshake = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    timer.unref();
    child.once("close", () => clearTimeout(timer));
  }
}
