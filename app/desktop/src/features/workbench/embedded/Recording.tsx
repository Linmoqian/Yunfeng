/* 在指定通道手动开启有界录制，停止原因以任务记录为准。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState } from "react";
import { postAction } from "./Selection";
import type { Source } from "./SerialConsole";

export type Recording = Source & { id: string; operation: string; state?: "recording" | "stopped"; reason?: string };

const reasons: Record<string, string> = {
  manual: "已手动停止", capacity: "达到容量上限", storage: "存储失败", unlinked: "任务关联已解除",
  changed: "资源已变化", unavailable: "采集不可用", disconnected: "串口已断开", interrupted: "录制意外中断",
};

export function statusText(value: Recording) {
  if (value.state === "recording") return "录制中";
  return reasons[value.reason ?? ""] ?? "已停止";
}

export function RecordButton({ path, resource, source, operation }: {
  path: string; resource: string; source: Source; operation: string;
}) {
  const [busy, wait] = useState(false);
  const [current, set] = useState<Recording>();
  const [message, show] = useState("");
  const { taskId, memberId, nodeId } = source;
  const active = current?.state === "recording";
  useEffect(() => {
    const request = new AbortController();
    const sync = async () => {
      try {
        const response = await fetch("/api/hardware/workspaces/" + encodeURIComponent(taskId) + "/evidence/recordings",
          { signal:request.signal, cache:"no-store" });
        const { items } = await response.json();
        if (request.signal.aborted || !response.ok || !Array.isArray(items)) return;
        const match = items.find((item: Recording) => item.taskId === taskId && item.memberId === memberId &&
          item.nodeId === nodeId && item.operation === operation && item.state === "recording");
        if (match) set(match);
        else if (active) set(items.find((item: Recording) => item.id === current?.id));
      } catch { if (active && !request.signal.aborted) show("无法核对录制状态，请刷新证据"); }
    };
    if (!busy) void sync();
    const timer = active ? window.setInterval(sync, 5000) : undefined;
    window.addEventListener("yunfeng-recording", sync);
    return () => {
      request.abort();
      window.clearInterval(timer);
      window.removeEventListener("yunfeng-recording", sync);
    };
  }, [taskId, nodeId, memberId, operation, busy, active, current?.id]);
  async function record() {
    wait(true);
    show("");
    try { set(await postAction(path + "/record", { label:resource + " 录制", maxBytes:8388608 })); }
    catch (error) { show((error as Error).message); }
    finally { wait(false); }
  }
  return <>
    {!active && <button type="button" disabled={busy} onClick={record}
      title="从尚可读取的第一批开始，最多保存 8 MiB">开始录制</button>}
    {(message || current) && <span role="status">{message || (active ? "录制中，可在证据页停止" : statusText(current!))}</span>}
  </>;
}
