// 仅 Node 端按当前进程的用户服务身份签署团队请求，不导出密钥。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

function sign(key, method, path, body) {
  const stamp = Date.now(), nonce = randomBytes(16).toString("hex");
  const mac = createHmac("sha256", key).update([stamp, nonce, method, path].join("\n"));
  if (body) mac.update("\n").update(body);
  return [stamp, nonce, mac.digest("hex")].join(".");
}

async function readDescriptor(dataDir) {
  const file = join(dataDir, "user-service.json");
  const info = await lstat(file);
  if (!info.isFile() || info.size > 4096 || info.nlink !== 1) throw Error();
  if (process.platform !== "win32" && (info.mode & 0o077)) throw Error();
  return JSON.parse(await readFile(file, "utf8"));
}

async function descriptor(dataDir) {
  const { version, pid, port, clientKey } = await readDescriptor(dataDir);
  if (version !== 1 || !Number.isInteger(pid) || pid <= 0) throw Error();
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(clientKey)) throw Error();
  process.kill(pid, 0);
  return { pid, port, key: Buffer.from(clientKey, "hex") };
}

async function verifiedService(dataDir) {
  const { pid, port, key } = await descriptor(dataDir);
  const path = "/api/health";
  const challenge = sign(key, "GET", path);
  const reply = await fetch("http://127.0.0.1:" + port + path, {
    headers: { "X-Yunfeng-Service": challenge },
    signal: AbortSignal.timeout(2000), redirect: "error", credentials: "omit",
  });
  await reply.body?.cancel();
  const proof = reply.headers.get("X-Yunfeng-Identity") ?? "";
  if (!reply.ok || !/^[a-f0-9]{64}$/.test(proof)) throw Error();
  const expected = createHmac("sha256", key).update([challenge, pid, port].join("\n")).digest();
  if (!timingSafeEqual(expected, Buffer.from(proof, "hex"))) throw Error();
  return { port, key };
}

/** 仅为正式成员操作签名。配置与授权均来自本机受控目录。 */
export function userServiceProof(dataDir) {
  if (!isAbsolute(dataDir) || /^[\\/]{2}/.test(dataDir)) throw Error("TEAM_SERVICE_UNVERIFIED");
  return async ({ method, path, body }) => {
    if (method !== "POST" || path !== "/api/runtime/team") throw Error("TEAM_SERVICE_UNVERIFIED");
    const { port, key } = await verifiedService(dataDir).catch(() => { throw Error("TEAM_SERVICE_UNVERIFIED"); });
    return { port, proof: sign(key, method, path, body) };
  };
}
