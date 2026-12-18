/* 自定义服务地址沿用模型配置接口；凭据认证由 Pi SDK 单独管理。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
type Config = Record<string, unknown> & { providers?: Record<string, Record<string, unknown>> };

export class ProviderSettingsService {
  private async read(signal?: AbortSignal): Promise<Config> {
    const response = await fetch("/api/models-config", { signal });
    if (!response.ok) throw new Error(`读取供应商配置失败（${response.status}）`);
    const config = await response.json();
    if (!config || typeof config !== "object" || Array.isArray(config)
      || (config.providers && (typeof config.providers !== "object" || Array.isArray(config.providers)
        || Object.values(config.providers).some((value) => !value || typeof value !== "object" || Array.isArray(value))))) {
      throw new Error("供应商配置格式异常，请先修复配置文件。");
    }
    return config as Config;
  }

  async saveEndpoint(provider: string, baseUrl: string) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(provider) || ["__proto__", "constructor", "prototype"].includes(provider)) throw new Error("请输入有效的供应商标识。");
    if (baseUrl) {
      const url = new URL(baseUrl);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("服务地址必须是无账号密码的 HTTP 或 HTTPS 地址。");
    }
    const config = await this.read();
    const providers = { ...config.providers };
    providers[provider] = { ...providers[provider], ...(baseUrl ? { baseUrl } : {}) };
    const response = await fetch("/api/models-config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...config, providers }) });
    if (!response.ok) throw new Error(`保存供应商配置失败（${response.status}）`);
  }
}
