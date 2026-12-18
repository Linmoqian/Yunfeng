/* 供应商目录及认证方式来自 Pi SDK，服务地址按需配置。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Select } from "antd";
import { useEffect, useState } from "react";
import { ProviderAuthService, type ProviderEntry } from "../services/providerAuth";
import { ProviderSettingsService } from "../services/providerSettings";
import { ProviderLogin } from "./ProviderLogin";
import styles from "./WorkspaceSettings.module.css";
const auth = new ProviderAuthService(), settings = new ProviderSettingsService();

export function ProviderSettings({ initialProvider, onSaved }: { initialProvider?: string; onSaved: () => void }) {
  const [entries, setEntries] = useState<ProviderEntry[]>([]);
  const [provider, setProvider] = useState(initialProvider);
  const [baseUrl, setBaseUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(undefined);
    void auth.list(controller.signal).then((items) => { if (!controller.signal.aborted) setEntries(items); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "供应商目录读取失败"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  const selected = entries.find((item) => item.id === provider);
  const refresh = () => { setRevision((value) => value + 1); onSaved(); };
  async function saveEndpoint() {
    if (!provider) return;
    setBusy(true); setError(undefined); setSaved(false);
    try { await settings.saveEndpoint(provider, baseUrl.trim()); setBaseUrl(""); setSaved(true); refresh(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败"); }
    finally { setBusy(false); }
  }
  return <section aria-label="模型供应商配置">
    <h3>模型供应商</h3>
    <label className={styles.field}>供应商<Select value={provider} loading={loading} disabled={busy || loading} placeholder="选择供应商" showSearch optionFilterProp="label"
      options={entries.map((item) => ({ value: item.id, label: `${item.name}${item.configured ? " · 已配置" : ""}` }))}
      onChange={(value) => { setProvider(value); setBaseUrl(""); setSaved(false); }} aria-label="模型供应商" /></label>
    {selected && <ProviderLogin key={selected.id} provider={selected} onSaved={refresh} />}
    {selected && <details key={`endpoint-${selected.id}`}>
      <summary>服务地址</summary>
      <label className={styles.field}>自定义地址<Input value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setSaved(false); }} disabled={busy}
        placeholder={selected.baseUrl || "官方默认地址"} aria-label="供应商服务地址" /></label>
      <Button loading={busy} disabled={!baseUrl.trim()} onClick={() => void saveEndpoint()}>保存地址</Button>
    </details>}
    {error && <p role="alert">{error}<Button type="link" size="small" onClick={() => setRevision((value) => value + 1)}>重新读取</Button></p>}
    {saved && <p role="status">服务地址已保存。</p>}
  </section>;
}
