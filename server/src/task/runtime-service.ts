// 仅显式启动的用户服务对回环业务和管理入口强制鉴权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IncomingMessage, type ServerResponse } from "node:http";

function respond(res: ServerResponse, status: number, body: object) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

// Windows 的 mode 不能隔离同机其他用户。在写入凭据之前移除空文件的继承权限。
function restrictWindows(file: string) {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("无法确认用户身份");
  const bin = join(root, "System32");
  const options = { encoding: "utf8", windowsHide: true, timeout: 5000 } as const;
  const who = spawnSync(join(bin, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], options);
  const sid = who.stdout?.match(/"(S-1-[0-9-]+)"\s*$/)?.[1];
  if (who.status !== 0 || !sid) throw new Error("无法确认用户身份");
  const args = [file, "/inheritance:r", "/grant:r", "*" + sid + ":F"];
  const secured = spawnSync(join(bin, "icacls.exe"), args, options);
  if (secured.status !== 0) throw new Error("无法限制服务凭据权限");
}

function publishSession(dataDir: string, value: object) {
  const file = join(dataDir, "user-service.json");
  const temporary = file + "." + randomBytes(16).toString("hex");
  const fd = openSync(temporary, "wx", 0o600);
  try {
    if (process.platform === "win32") restrictWindows(temporary);
    writeFileSync(fd, JSON.stringify(value));
  } finally { closeSync(fd); }
  renameSync(temporary, file);
  process.prependOnceListener("exit", () => {
    try { unlinkSync(file); } catch { /* 进程退出后旧凭据无法认证后续进程 */ }
  });
}

const clockWindow = 30_000;

// 验签后才交给现有任务、插件和设备路由读取，避免业务层重复处理请求正文。
async function payload(req: IncomingMessage) {
  if (!req.headers["transfer-encoding"] && !Number(req.headers["content-length"])) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 16 * 1024 * 1024) {
      req.resume();
      return;
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function replay(req: IncomingMessage, body: Buffer) {
  if (!body.length) return req;
  const copy = new IncomingMessage(req.socket);
  copy.headers = req.headers;
  copy.url = req.url;
  copy.method = req.method;
  copy.complete = true;
  copy.push(body);
  copy.push(null);
  return copy;
}

function signature(req: IncomingMessage) {
  const raw = req.headers["x-yunfeng-service"];
  const fields = typeof raw === "string" && /^(\d{13})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(raw);
  return fields;
}

async function verified(req: IncomingMessage, key: Buffer, used: Map<string, number>) {
  const fields = signature(req);
  if (!fields || !req.url || !req.method) return;
  const [, stamp, nonce, proof] = fields;
  if (Math.abs(Date.now() - Number(stamp)) > clockWindow) return;
  const body = await payload(req);
  if (!body || Math.abs(Date.now() - Number(stamp)) > clockWindow) return;
  const mac = createHmac("sha256", key).update([stamp, nonce, req.method, req.url].join("\n"));
  if (body.length) mac.update("\n").update(body);
  if (!timingSafeEqual(mac.digest(), Buffer.from(proof, "hex"))) return;
  if (consume(used, Date.now(), nonce)) return replay(req, body);
}

function consume(used: Map<string, number>, now: number, nonce: string) {
  for (const [id, expiry] of used) {
    if (expiry >= now) break;
    used.delete(id);
  }
  if (used.size >= 32768 || used.has(nonce)) return false;
  used.set(nonce, now + 2 * clockWindow);
  return true;
}

const management = "/api/runtime/service";

const trustedViews = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);
const devPort = Number(process.env.YUNFENG_DESKTOP_DEV_PORT ?? 5173);
if (Number.isInteger(devPort) && devPort > 0 && devPort <= 65535) trustedViews.add("http://localhost:" + devPort);
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const allowedHeaders = ["x-yunfeng-service", "content-type", "last-event-id", "cache-control", "pragma"];

function preflight(req: IncomingMessage) {
  const method = req.headers["access-control-request-method"];
  const list = req.headers["access-control-request-headers"];
  if (typeof method !== "string" || !methods.includes(method) || typeof list !== "string") return false;
  const headers = list.toLowerCase().split(",").map(value => value.trim());
  return headers.includes("x-yunfeng-service") && headers.every(key => allowedHeaders.includes(key));
}

function browserHandled(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin;
  if (!origin) return false;
  const api = req.url?.startsWith("/api/") && !req.url.startsWith(management);
  const check = req.method === "OPTIONS";
  if (!trustedViews.has(origin) || !api || (check && !preflight(req))) {
    respond(res, 403, { error: { code: "service_origin" } });
    return true;
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  if (!check) return false;
  res.writeHead(204, {
    "Access-Control-Allow-Methods": methods.join(", "),
    "Access-Control-Allow-Headers": allowedHeaders.join(", "),
  });
  res.end();
  return true;
}

function manage(req: IncomingMessage, res: ServerResponse, control: Buffer, shutdown: () => void) {
  function signed(status: number, body: object) {
    const proof = createHmac("sha256", control).update(req.headers["x-yunfeng-service"] + "\n" + JSON.stringify(body));
    res.setHeader("X-Yunfeng-Response", proof.digest("hex"));
    return respond(res, status, body);
  }
  if (req.url === management && req.method === "GET") {
    const capabilities = { nativeWindow: "unavailable", hardware: "unknown" };
    return signed(200, { running: true, pid: process.pid, port: req.socket.localPort, capabilities });
  }
  if (req.url === management + "/stop" && req.method === "POST") {
    res.once("finish", () => setImmediate(shutdown));
    return signed(202, { stopping: true });
  }
  return respond(res, 404, { error: { code: "not_found" } });
}

export function userService(argv: string[], dataDir: string) {
  if (!argv.includes("--user-service")) return {
    signed: false,
    publish(_port: number) {},
    authorize(req: IncomingMessage) { return req; },
  };
  if (argv.includes("--station-home")) throw new Error("设备站不能作为用户后台服务运行");
  const used = new Map<string, number>();
  const client = randomBytes(32);
  const control = randomBytes(32);
  return {
    signed: true,
    publish(port: number) {
      publishSession(dataDir, {
        version: 1, port, pid: process.pid, clientKey: client.toString("hex"), controlKey: control.toString("hex"),
      });
    },
    async authorize(req: IncomingMessage, res: ServerResponse, shutdown: () => void) {
      if (browserHandled(req, res)) return;
      const privileged = req.url?.startsWith(management);
      const accepted = await verified(req, privileged ? control : client, used).catch(() => undefined);
      if (!accepted) {
        respond(res, 401, { error: { code: "service_auth_required" } });
        return;
      }
      if (req.method === "GET" && req.url === "/api/health") {
        const identity = [req.headers["x-yunfeng-service"], process.pid, req.socket.localPort].join("\n");
        res.setHeader("X-Yunfeng-Identity", createHmac("sha256", client).update(identity).digest("hex"));
      }
      if (!privileged) return accepted;
      manage(accepted, res, control, shutdown);
    },
  };
}
