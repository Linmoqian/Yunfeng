// 仅在显式启用用户服务时签署受限的本机请求，不持久化密钥。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { GatewayConfig } from "./config.js";

export function serviceFile(upstream: string, allowAll: boolean, env: NodeJS.ProcessEnv) {
  if (allowAll || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(upstream)) {
    throw Error("用户服务只能连接指定的本机回环端口，且不允许通配转发");
  }
  const root = env.YUNFENG_DATA_DIR || join(env.YUNFENG_RUNTIME_HOME || homedir(), ".lin");
  if (!isAbsolute(root) || /^[\\/]{2}/.test(root)) throw Error("用户服务需要本机绝对目录");
  return join(root, "user-service.json");
}

async function readKey(file: string, target: URL) {
  try {
    const { version, pid, port, clientKey } = JSON.parse(await readFile(file, "utf8"));
    if (version !== 1 || !Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(port)) throw Error();
    if (target.origin !== "http://127.0.0.1:" + port || typeof clientKey !== "string" || !/^[a-f0-9]{64}$/.test(clientKey)) throw Error();
    process.kill(pid, 0);
    return { pid: Number(pid), port: Number(port), key: Buffer.from(clientKey, "hex") };
  } catch {
    throw Error("本机用户服务身份不可用");
  }
}

function sign(key: Buffer, method: string, path: string, body?: Buffer) {
  const time = Date.now();
  const nonce = randomBytes(16).toString("hex");
  const proof = createHmac("sha256", key).update([time, nonce, method, path].join("\n"));
  if (body?.length) proof.update("\n").update(body);
  return [time, nonce, proof.digest("hex")].join(".");
}

const verified = new WeakMap<GatewayConfig, string>();

async function verifyService(config: GatewayConfig, service: Awaited<ReturnType<typeof readKey>>) {
  const { key, pid, port } = service;
  const fingerprint = createHash("sha256").update(key).update([pid, port].join(".")).digest("hex");
  if (verified.get(config) === fingerprint) return;
  const request = sign(key, "GET", "/api/health");
  const response = await fetch("http://127.0.0.1:" + port + "/api/health", {
    headers: { "X-Yunfeng-Service": request }, signal: AbortSignal.timeout(2000), redirect: "error",
  });
  await response.body?.cancel();
  const proof = response.headers.get("X-Yunfeng-Identity") ?? "";
  const expected = createHmac("sha256", key).update([request, pid, port].join("\n")).digest();
  if (!response.ok || !/^[a-f0-9]{64}$/.test(proof) || !timingSafeEqual(expected, Buffer.from(proof, "hex"))) {
    throw Error("本机用户服务身份不匹配");
  }
  verified.set(config, fingerprint);
}

export async function signRequest(config: GatewayConfig, target: URL, method: string, headers: Headers, body?: Buffer) {
  if (!config.userServiceFile) return headers;
  const service = await readKey(config.userServiceFile, target);
  await verifyService(config, service);
  headers.set("X-Yunfeng-Service", sign(service.key, method, target.pathname + target.search, body));
  return headers;
}
