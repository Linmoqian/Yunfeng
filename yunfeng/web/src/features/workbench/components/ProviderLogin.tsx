/* 直接呈现 Pi SDK 的认证方式与交互步骤，支持密钥、设备码和手动回调。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Select, Space, Typography } from "antd";
import { useState } from "react";
import { useProviderLogin } from "../hooks/useProviderLogin";
import type { AuthEvent, AuthPrompt, ProviderEntry } from "../services/providerAuth";
import styles from "./WorkspaceSettings.module.css";

function AuthLink({ url, label = "打开授权页面" }: { url: string; label?: string }) {
  if (!/^https?:\/\//i.test(url)) return null;
  return <span><a href={url} target="_blank" rel="noreferrer">{label}</a> <Typography.Text copyable={{ text: url }}>复制链接</Typography.Text></span>;
}
function LoginEvent({ event }: { event: AuthEvent }) {
  if (event.type === "auth_url") return <p><AuthLink url={event.url} />{event.instructions && <span> {event.instructions}</span>}</p>;
  if (event.type === "device_code") return <p>授权码：<Typography.Text code copyable>{event.userCode}</Typography.Text> <AuthLink url={event.verificationUri} /></p>;
  return <p>{event.message}{event.type === "info" && event.links?.map((link) => <AuthLink key={link.url} {...link} />)}</p>;
}
function LoginPrompt({ prompt, busy, onSubmit }: { prompt: AuthPrompt; busy: boolean; onSubmit: (value: string) => void }) {
  const [value, setValue] = useState("");
  return <form onSubmit={(event) => { event.preventDefault(); if (value.trim() && !busy) { onSubmit(value); setValue(""); } }}>
    <label className={styles.field}>{prompt.message}
      {prompt.type === "select" ? <Select aria-label={prompt.message} value={value || undefined} disabled={busy}
        options={prompt.options.map((item) => ({ value: item.id, label: item.label, title: item.description }))} onChange={setValue} />
        : prompt.type === "secret" ? <Input.Password aria-label={prompt.message} value={value} disabled={busy} autoComplete="new-password" visibilityToggle={false}
          placeholder={prompt.placeholder} onChange={(event) => setValue(event.target.value)} />
          : <Input aria-label={prompt.message} value={value} disabled={busy} autoComplete="off" placeholder={prompt.placeholder} onChange={(event) => setValue(event.target.value)} />}
    </label><Button htmlType="submit" type="primary" aria-label="继续" loading={busy} disabled={!value.trim()}>继续</Button>
  </form>;
}
export function ProviderLogin({ provider, onSaved }: { provider: ProviderEntry; onSaved: () => void }) {
  const login = useProviderLogin(provider.id, onSaved);
  const pending = login.view?.status === "pending";
  return <div aria-label="供应商认证">
    <p>{provider.configured ? `已配置${provider.credentialType === "oauth" ? " · OAuth" : provider.credentialType === "api_key" ? " · API Key" : ""}` : "尚未配置认证"} · {provider.modelCount} 个模型</p>
    {!pending && <Space wrap>{provider.methods.map((method) => <Button key={method.type} disabled={login.busy} onClick={() => void login.start(method.type)}>
      {method.type === "api_key" ? "配置 API Key" : method.label}
    </Button>)}</Space>}
    {!provider.methods.length && <p>此供应商使用环境凭据，请在运行服务的电脑上配置。</p>}
    {pending && <>
      {login.view?.events.map((event, index) => <LoginEvent key={index} event={event} />)}
      {login.view?.prompt ? <LoginPrompt key={login.view.prompt.id} prompt={login.view.prompt} busy={login.busy} onSubmit={(value) => void login.answer(value)} /> : <p role="status">等待供应商认证…</p>}
      <Button type="text" disabled={login.busy} onClick={() => void login.cancel()}>取消登录</Button>
    </>}
    {login.error && <p role="alert">{login.error} <Button size="small" onClick={login.retry}>重新读取</Button></p>}
    {login.view?.status === "failed" && <p role="alert">{login.view.error}</p>}
    {login.view?.status === "complete" && <p role="status">认证已保存，模型列表已刷新。</p>}
    {login.view?.status === "cancelled" && <p role="status">认证已取消。</p>}
  </div>;
}
