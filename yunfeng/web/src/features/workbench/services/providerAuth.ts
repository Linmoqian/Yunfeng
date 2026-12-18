/* Pi 认证交互的非敏感视图与 HTTP 客户端；凭据仅随当前步骤提交。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
export type AuthType = "api_key" | "oauth";
export interface ProviderEntry {
  id: string; name: string; baseUrl?: string; configured: boolean;
  credentialType?: AuthType; modelCount: number;
  methods: { type: AuthType; label: string }[];
}
export type AuthPrompt = { id: string; message: string } & (
  { type: "text" | "secret" | "manual_code"; placeholder?: string }
  | { type: "select"; options: { id: string; label: string; description?: string }[] });
export type AuthEvent = { type: "info"; message: string; links?: { url: string; label?: string }[] }
  | { type: "progress"; message: string }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; userCode: string; verificationUri: string };
export interface AuthView {
  id: string; provider: string; status: "pending" | "complete" | "cancelled" | "failed";
  prompt?: AuthPrompt; events: AuthEvent[]; error?: string;
}

export class ProviderAuthService {
  private async request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`/api/providers${path}`, { method, signal, cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    if (!response.ok) throw new Error(`供应商请求失败（${response.status}），请检查连接后重试。`);
    return response.json() as Promise<T>;
  }
  async list(signal?: AbortSignal) { return (await this.request<{ providers: ProviderEntry[] }>("", "GET", undefined, signal)).providers; }
  start(provider: string, type: AuthType) { return this.request<AuthView>("/auth", "POST", { provider, type }); }
  get(id: string, signal?: AbortSignal) { return this.request<AuthView>(`/auth/${encodeURIComponent(id)}`, "GET", undefined, signal); }
  answer(id: string, promptId: string, value: string) { return this.request<AuthView>(`/auth/${encodeURIComponent(id)}`, "POST", { promptId, value }); }
  cancel(id: string) { return this.request<AuthView>(`/auth/${encodeURIComponent(id)}`, "DELETE"); }
}
