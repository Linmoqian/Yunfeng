// 仅桌面主窗口为同源业务请求取得一次证明，不向页面提供服务密钥。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { EventSource as SignedEvents } from "eventsource";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

interface Proof {
  port: number;
  proof: string;
}

function mainView() {
  return typeof window !== "undefined" && isTauri() && getCurrentWebviewWindow().label === "main";
}

function businessUrl(input: RequestInfo | URL) {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  if (url.protocol !== location.protocol || url.host !== location.host) return;
  if (!url.pathname.startsWith("/api/") || url.username || url.password || url.hash) return;
  return url;
}

async function send(request: Request, path: string, raw: typeof fetch) {
  const { method, signal } = request;
  const bytes = request.body ? await request.clone().arrayBuffer() : undefined;
  const body = bytes ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) : "";
  signal.throwIfAborted();
  const signed = await invoke<Proof | null>("service_proof", { method, path, body });
  if (!signed) return raw(request);
  if (!Number.isInteger(signed.port) || signed.port < 1 || signed.port > 65535) throw new Error("用户服务端口异常");
  const headers = new Headers(request.headers);
  headers.set("X-Yunfeng-Service", signed.proof);
  return raw("http://127.0.0.1:" + signed.port + path, {
    method, headers, signal, body: bytes, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
  });
}

/** 原生 EventSource 不支持请求头。桌面重连时重新调用签名后的 fetch。 */
export function openServiceEvents(path: string) {
  if (!mainView()) return new EventSource(path);
  return new SignedEvents(new URL(path, location.href), { fetch: window.fetch.bind(window) });
}

/** 桌面入口安装一次，热更新前恢复浏览器实现。 */
export function installUserService() {
  if (!mainView()) return;
  const original = window.fetch;
  const raw = original.bind(window);
  window.fetch = (input, init) => {
    const url = businessUrl(input);
    if (!url) return raw(input, init);
    const request = new Request(input instanceof Request ? input : url, init);
    return send(request, url.pathname + url.search, raw);
  };
  return () => { window.fetch = original; };
}
