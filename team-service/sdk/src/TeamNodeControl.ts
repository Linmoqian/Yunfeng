/* 受信任本机程序的电脑发现、配对和授权控制；成员凭据不能使用此入口。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import type { MemberCard, MemberPresence } from "./types.ts";
export interface ComputerIdentity { id: string; name: string; address: string; fingerprint: string; allowed: boolean }
export interface ComputerNetwork {
  address: string; endpoints: string[]; candidates: ComputerIdentity[]; trusted: ComputerIdentity[];
  pairings: { id: string; peer: ComputerIdentity; code: string; expires: number; confirmed: boolean; remoteConfirmed: boolean }[];
  error: string | null;
}
export interface TeamNodeSnapshot {
  node: { id: string; name: string; address: string };
  network: ComputerNetwork | null;
  ownership: { ownerId: string | null; relationshipManagementAllowed: boolean };
  relationSources: Record<string, "automatic" | "manual">;
  snapshot: {
    installationId: string; mode: "empty" | "local"; networkAvailable: boolean;
    team: { id: string; name: string; owner: string; members: string[] } | null;
    participants: MemberCard[]; presence: MemberPresence[];
    relations: { memberId: string; parentId: string | null }[];
    messages: { id: string; name: string; text: string; createdAt: number; memberId?: string | null }[];
    board: string; links: { title: string; url: string }[];
  };
  autoSync: { failedPeers: number };
}
/** 控制凭据仅由本机受信程序注入；不会从成员客户端或远程电脑读取。 */
export class TeamNodeControl {
  private readonly endpoint: URL;
  private readonly controlToken: string;
  constructor(address: string, controlToken: string) {
    this.controlToken = controlToken;
    const url = new URL(address);
    if (url.protocol !== "http:" || !/^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("NODE_INVALID_ADDRESS");
    this.endpoint = new URL("/v1/local", url);
  }
  private async call(input: Record<string, unknown>): Promise<TeamNodeSnapshot> {
    const response = await fetch(this.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.controlToken}` }, body: JSON.stringify(input), signal: AbortSignal.timeout(20_000), redirect: "error" });
    const value = await response.json();
    if (!response.ok) throw new Error(value?.error?.code ?? "NODE_REQUEST_FAILED");
    return value;
  }
  snapshot() { return this.call({ action: "snapshot" }); }
  pair(address: string) { return this.call({ action: "network", operation: "pair", address }); }
  confirm(id: string, code: string) { return this.call({ action: "network", operation: "confirm", id, code }); }
  revoke(id: string) { return this.call({ action: "network", operation: "revoke", id }); }
  authorize(ownerId: string | null, relationshipManagementAllowed: boolean) { return this.call({ action: "ownership", ownerId, relationshipManagementAllowed }); }
  autoGroup() { return this.call({ action: "autoGroup" }); }
  relation(memberId: string, parentId: string | null) { return this.call({ action: "relation", relation: { memberId, parentId } }); }
}
