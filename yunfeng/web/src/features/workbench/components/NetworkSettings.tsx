/* 检查应用到任务服务的连接，明确区分供应商外网状态。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { Button, Tag } from "antd";
import { useEffect, useRef, useState } from "react";
import type { ConnectionState } from "../../../store/workbenchSlice";

export function NetworkSettings({ state, onReconnect, onProvider }: { state: ConnectionState; onReconnect?: () => void; onProvider: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function check() {
    const controller = new AbortController(); request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 5000);
    setBusy(true); setResult(null);
    try {
      const response = await fetch("/api/tasks?limit=1", { signal: controller.signal });
      const data = response.ok ? await response.json() : null;
      if (!response.ok || !Array.isArray(data?.tasks)) throw new Error(`任务服务响应异常（${response.status}）`);
      setResult("任务服务可访问，已请求重新同步。此结果不代表模型供应商连接正常。"); onReconnect?.();
    } catch (failure) { setResult(controller.signal.aborted ? "检查超时或已取消，请确认服务正在运行。" : failure instanceof Error ? failure.message : "连接失败"); }
    finally { clearTimeout(timeout); setBusy(false); }
  }
  return <section aria-label="网络连接检查"><h3>任务服务</h3>
    <Tag>{state === "connected" ? "已连接" : state === "connecting" ? "连接中" : "离线"}</Tag>
    <Button loading={busy} onClick={() => void check()}>检查连接并重新同步</Button>
    {result && <p role="status">{result}</p>}
    <h3>模型供应商连接</h3><p>如果只有模型请求失败，请检查供应商服务地址、当前网络及服务进程使用的代理。本页不会修改系统网络或代理。</p>
    <Button onClick={onProvider}>配置供应商服务地址</Button>
  </section>;
}
