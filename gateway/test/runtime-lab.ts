// 通过独立 Server 进程和仅监听回环的真实网关验证移动公开契约。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { start } from "../../server/scripts/personal-server.mjs";
import { GatewayClient } from "../../yunfeng/moblie/src/lib/gateway.ts";
import { loadConfig } from "../src/config.js";
import { createQuietGateway } from "../src/gateway.js";

export async function runtimeLab(t: TestContext, allowAll = false) {
  const root = mkdtempSync(join(tmpdir(), "yf-mobile-runtime-"));
  const authToken = randomUUID();
  let server: Awaited<ReturnType<typeof start>>;
  const config = { ...loadConfig([], {}), host: "127.0.0.1", authToken, port: 0, allowAll };
  const gateway = createQuietGateway(config);
  const proxy = createServer((req, res) => void gateway.handle(req, res));
  t.after(async () => {
    const closed = new Promise<void>(resolve => proxy.close(() => resolve()));
    proxy.closeAllConnections();
    await closed;
    await server?.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const open = async () => {
    server = await start(root);
    config.upstream = server.url;
  };
  await open();
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  if (!address || typeof address === "string") throw Error("网关端口不可用");
  const url = "http://127.0.0.1:" + address.port;
  const api = (path: string, init: RequestInit = {}) => fetch(url + "/api/" + path, {
    ...init, headers: { Authorization: "Bearer " + authToken, "Content-Type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(8000),
  });
  return { client: new GatewayClient(url, authToken), api, url, desktop: () => server, open };
}
