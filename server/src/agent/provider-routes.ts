/* Pi 供应商配置 HTTP 边界：认证步骤按随机会话标识隔离，不缓存敏感响应。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { PiProviderSettings } from "./provider-settings.js";
import type { RouteResult } from "../routes.js";
const providers = new PiProviderSettings();
/** 仅接受本机桌面/开发页面来源，拒绝外部网页和不透明 Origin 的认证请求。 */
export function isLocalProviderOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return ["http:", "https:", "tauri:"].includes(url.protocol)
      && ["localhost", "127.0.0.1", "[::1]", "tauri.localhost"].includes(url.hostname);
  } catch { return false; }
}

export async function providerRoute(method: string, route: string, body: Record<string, unknown>): Promise<RouteResult> {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (route === "/providers" && method === "GET") return { status: 200, headers, body: { providers: await providers.list() } };
    if (route === "/providers/auth" && method === "POST") {
      if (typeof body.provider !== "string" || body.provider.length > 200 || !["api_key", "oauth"].includes(String(body.type))) throw new Error("供应商或认证方式无效。");
      return { status: 200, headers, body: providers.auth.start(body.provider, body.type as "api_key" | "oauth") };
    }
    const match = route.match(/^\/providers\/auth\/([a-f0-9-]+)$/);
    if (match) {
      if (method === "GET") return { status: 200, headers, body: providers.auth.get(match[1]) };
      if (method === "DELETE") return { status: 200, headers, body: providers.auth.cancel(match[1]) };
      if (method === "POST") {
        if (typeof body.promptId !== "string" || typeof body.value !== "string" || body.value.length > 16_384) throw new Error("认证输入无效。");
        return { status: 200, headers, body: providers.auth.answer(match[1], body.promptId, body.value) };
      }
    }
    return { status: 404, headers, body: { error: "接口不存在" } };
  } catch (error) {
    // SDK 错误不包含在响应内，避免供应商异常回显认证输入。
    return { status: 400, headers, body: { error: route === "/providers" ? "Pi 供应商目录读取失败，请检查 SDK 配置。" : error instanceof Error ? error.message : "认证请求失败" } };
  }
}
