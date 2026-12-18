/* 成员凭据专用传输；只能调用本机节点的成员入口，不能提升为控制令牌。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import type { MemberTransport, TeamServiceProof, TeamTaskResult } from "./types.ts";

function local(address: string) {
  const url = new URL(address);
  if (url.protocol !== "http:" || !/^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("MEMBER_INVALID_ADDRESS");
  return url;
}

async function post<T>(url: URL, input: object, token?: string, signer?: TeamServiceProof): Promise<T> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const body = JSON.stringify(input);
  if (signer) {
    const auth = await signer({ method: "POST", path: "/api/runtime/team", body });
    if (!auth || url.href !== "http://127.0.0.1:" + auth.port + "/api/runtime/team") throw Error("TEAM_SERVICE_UNVERIFIED");
    headers.set("X-Yunfeng-Service", auth.proof);
  }
  const response = await fetch(url, { method: "POST", headers, body,
    signal: AbortSignal.timeout(20_000), redirect: "error", credentials: "omit" });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value?.error?.code === "string" ? value.error.code : "MEMBER_REQUEST_FAILED");
  return value as T;
}

/** 长期凭据只交给本机节点。用户服务模式另核对业务证明和固定回环端口。 */
export function memberTransport(address: string, token: string, proof?: TeamServiceProof): MemberTransport {
  const node = new URL("/v1/member", local(address));
  return {
    call: input => post(node, input, token),
    async teamTask(server, input) {
      const target = new URL("/api/runtime/team", local(server));
      if (proof && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(server)) throw Error("MEMBER_INVALID_ADDRESS");
      const raw = JSON.stringify(input);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      const digest = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
      const { permit } = await post<{ permit: string }>(node, { action: "taskPermit", digest }, token);
      return post<TeamTaskResult>(target, { request: JSON.parse(raw), permit }, undefined, proof);
    },
  };
}
