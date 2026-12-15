/* 在冻结的串口批次中选择边界，只向服务端提交标记和序号。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import styles from "./Serial.module.css";

export async function postAction(url: string, body: object) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), cache: "no-store" });
  if (!response.ok) throw Error(response.status === 507 ? "存储空间不足" :
    response.status === 409 ? "操作冲突或选区已过期，请刷新" : "保存失败，请检查任务和采集状态");
  return response.json();
}

export function useSelection(path: string) {
  const [range, select] = useState<number[]>([]);
  const [label, rename] = useState("");
  const [message, notify] = useState("");
  const [busy, wait] = useState(false);
  const from = Math.min(...range);
  const to = Math.max(...range);
  function reset() { select([]); rename(""); notify(""); }
  function choose(seq: number) {
    if (busy) return;
    notify("");
    select(prev => prev.length === 1 ? [prev[0], seq] : [seq]);
  }
  async function save() {
    wait(true);
    try {
      await postAction(path + "/clips", { from, to, label: label.trim() });
      reset();
      notify("片段已保存");
    } catch (error) { notify((error as Error).message); }
    finally { wait(false); }
  }
  const controls = <>
    {range.length > 0 && <div className={styles.tools}>
      <span>第 {from}–{to} 批 · 包含区间内被过滤的记录</span>
      <input aria-label="片段标记" placeholder="片段标记" value={label} disabled={busy}
        maxLength={120} onChange={e => rename(e.target.value)} />
      <button type="button" disabled={busy || !label.trim()} onClick={save}>保存片段</button>
      <button type="button" disabled={busy} onClick={reset}>取消选择</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </>;
  return { controls, choose, reset, busy, selected: (seq: number) => from <= seq && seq <= to };
}
