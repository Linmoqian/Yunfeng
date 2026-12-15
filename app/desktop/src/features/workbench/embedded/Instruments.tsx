/* 本机硬件握手状态和通道视图选择。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState, type KeyboardEvent } from "react";
import { Cable, ChartNoAxesCombined, Cpu, Monitor, Radio, RefreshCw, Activity, Bookmark } from "lucide-react";
import { Analyzer } from "./signals/Analyzer";
import { EvidencePanel } from "./EvidencePanel";
import styles from "./Instruments.module.css";
import { SerialConsole, type Source } from "./SerialConsole";

async function readStatus(signal: AbortSignal) {
  const response = await fetch("/api/hardware/status", { signal, cache: "no-store" });
  const value = await response.json();
  if (!response.ok) {
    if (value.error === "HARDWARE_NOT_CONFIGURED") return {
      title: "硬件服务未配置", detail: "启动本机 Server 时，通过 --hardware-bin 指定硬件程序的绝对路径。",
    };
    throw new Error("Service unavailable");
  }
  if (value.protocol !== 1 || typeof value.version !== "string" || !Array.isArray(value.capabilities)) {
    return { title: "服务版本不兼容", detail: "请检查硬件服务与 Server 的版本。" };
  }
  return { title: "硬件服务在线", version: value.version, detail: "等待选择已登记的程序和设备。" };
}

export function Devices() {
  const [attempt, refresh] = useState(0);
  const [status, show] = useState<Awaited<ReturnType<typeof readStatus>>>();
  useEffect(() => {
    const request = new AbortController();
    const timeout = window.setTimeout(() => request.abort(), 5000);
    let active = true;
    readStatus(request.signal).catch(() => ({
      title: "无法连接硬件服务", detail: "检查本机 Server 和硬件进程是否运行，然后刷新。",
    })).then(value => {
      window.clearTimeout(timeout);
      if (active) show(value);
    });
    return () => { active = false; window.clearTimeout(timeout); request.abort(); };
  }, [attempt]);
  return <div className={styles.devices}>
    <header><Monitor size={16} aria-hidden />本机
      <button type="button" aria-label="刷新服务状态" title="刷新服务状态" disabled={!status}
        onClick={() => { show(undefined); refresh(n => n + 1); }}><RefreshCw size={14} /></button>
    </header>
    <div role="status">
      <strong>{status?.title ?? "正在检查硬件服务"}</strong>
      {status?.version && <code>v{status.version}</code>}
      <p>{status?.detail}</p>
    </div>
  </div>;
}

const views = [
  { label: "串口", icon: Cable, title: "尚未选择串口", hint: "在程序与设备中选择串口，查看启动日志与原始字节。" },
  { label: "CAN", icon: Radio, title: "尚未选择 CAN 通道", hint: "选择 PCAN-USB 通道，查看经典 CAN 帧与信号。" },
  { label: "固件", icon: Cpu, title: "尚未选择目标板", hint: "选择目标板后核对构建产物与预期启动标识。" },
  { label: "时间轴", icon: ChartNoAxesCombined, title: "当前任务还没有事件", hint: "采集后可对照串口、CAN 和固件事件。" },
  { label: "信号分析", icon: Activity },
  { label: "证据", icon: Bookmark },
];

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
  const index = buttons.findIndex(button => button === event.target);
  if (index < 0) return;
  const columns = buttons.filter(button => button.offsetTop === buttons[0].offsetTop).length;
  const step = new Map([["ArrowLeft",-1],["ArrowRight",1],["ArrowDown",columns],["ArrowUp",-columns]]);
  const delta = step.get(event.key);
  if (delta === undefined && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const next = delta === undefined ? (event.key === "Home" ? 0 : buttons.length - 1)
    : (index + delta + buttons.length) % buttons.length;
  buttons[next].focus();
}

export function Instruments({ source, taskId }: { source?: Source; taskId: string }) {
  const [label, select] = useState(views[0].label);
  const current = views.find(view => view.label === label) ?? views[0];
  return <div className={styles.instruments}>
    <div className={styles.tabs} role="group" aria-label="选择视图" onKeyDown={moveFocus}>
      {views.map(view => <button key={view.label} type="button" aria-pressed={current === view}
        onClick={() => select(view.label)}><view.icon size={16} aria-hidden /><span>{view.label}</span></button>)}
    </div>
    {source && <SerialConsole key={JSON.stringify([taskId,source.nodeId,source.memberId])}
      source={source} view={current.label} can={current===views[1]} hidden={current !== views[0] && current !== views[1]} />}
    {current.label === "证据" && <EvidencePanel key={taskId} taskId={taskId} />}
    {!source && current.label==="信号分析" && <Analyzer key={taskId} tracks={[]}/>}
    {!source && current.title && <div className={styles.empty}>
      <current.icon size={36} strokeWidth={1.4} aria-hidden />
      <strong>{current.title}</strong>
      <p>{current.hint}</p>
    </div>}
  </div>;
}
