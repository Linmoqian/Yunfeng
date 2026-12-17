/* 成员凭据专用传输；只能调用本机节点的成员入口，不能提升为控制令牌。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import type { MemberTransport, TeamTaskResult } from "./types.ts";

function local(address: string) {
  const url = new URL(address);
  if (url.protocol !== "http:" || !/^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("MEMBER_INVALID_ADDRESS");
  return url;
}

async function post<T>(url: URL, input: object, token?: string): Promise<T> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(input),
    signal: AbortSignal.timeout(20_000), redirect: "error" });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value?.error?.code === "string" ? value.error.code : "MEMBER_REQUEST_FAILED");
  return value as T;
}

export function memberTransport(address: string, token: string): MemberTransport {
  const node = new URL("/v1/member", local(address));
  return {
    call: input => post(node, input, token),
    async teamTask(server, input) {
      const target = new URL("/api/runtime/team", local(server));
      const raw = JSON.stringify(input);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      const digest = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
      const { permit } = await post<{ permit: string }>(node, { action: "taskPermit", digest }, token);
      return post<TeamTaskResult>(target, { request: JSON.parse(raw), permit });
    },
  };
}
