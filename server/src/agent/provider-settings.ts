/* 通过 Pi ModelRuntime 读取供应商、认证方式及非敏感状态；认证沿用 SDK auth.json。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { join } from "node:path";
import { getAgentDir, ModelRuntime } from "./sdk.js";
import { ProviderAuthSessions } from "./provider-auth.js";
import { invalidateModelsCache } from "../models-cache.js";
import { markModelConfigChanged } from "../model-config-refresh.js";

export function providerConfigurationChanged() { invalidateModelsCache(); markModelConfigChanged(); }

export class PiProviderSettings {
  constructor(private readonly agentDir = getAgentDir()) {}
  private async runtime() {
    const dir = this.agentDir;
    return ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: join(dir, "models.json"), allowModelNetwork: false });
  }
  readonly auth = new ProviderAuthSessions(async (id, type, interaction) => {
    const runtime = await this.runtime();
    const provider = runtime.getProvider(id);
    if (!provider || !(type === "oauth" ? provider.auth.oauth?.login : provider.auth.apiKey?.login)) throw new Error("认证方式不可用");
    await runtime.login(id, type, interaction, { agentName: "Yunfeng" });
  }, providerConfigurationChanged);

  async list() {
    const runtime = await this.runtime();
    const credentials = await runtime.listCredentials();
    return runtime.getProviders().map((provider) => ({
      id: provider.id, name: provider.name,
      // 只返回公开元数据，禁止返回 provider.headers 或 credential。
      baseUrl: provider.baseUrl ? safeEndpoint(provider.baseUrl) : undefined,
      configured: runtime.hasConfiguredAuth(provider.id),
      credentialType: credentials.find((item) => item.providerId === provider.id)?.type,
      modelCount: runtime.getModels(provider.id).length,
      methods: [
        ...(provider.auth.apiKey?.login ? [{ type: "api_key" as const, label: provider.auth.apiKey.name }] : []),
        ...(provider.auth.oauth ? [{ type: "oauth" as const, label: provider.auth.oauth.loginLabel ?? provider.auth.oauth.name }] : []),
      ],
    })).sort((left, right) => left.name.localeCompare(right.name));
  }
}

function safeEndpoint(value: string): string | undefined {
  try { const url = new URL(value); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return url.toString(); }
  catch { return undefined; }
}
