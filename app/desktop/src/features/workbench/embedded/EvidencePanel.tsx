/* 按任务列出证据，点选后只读回放，长录制分段呈现。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { ReplayAnalysis } from "./signals/Analyzer";
import { useEffect, useState } from "react";
import type { Row, Source } from "./SerialConsole";
import styles from "./Serial.module.css";
import { postAction } from "./Selection";
import { statusText } from "./Recording";
import { useDiagnosis } from "./Diagnosis";

type Item = Source & {
  id: string; resource: string; operation: string; label: string; createdAt: number;
  from: number; to: number; digest?: string; kind: "clip" | "recording";
  state?: "recording" | "stopped"; reason?: string; gap?: number;
};
type Saved = Item & { rows: Row[]; decoder: string };

async function read(path: string, signal: AbortSignal) {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) throw Error("无法读取证据");
  return response.json();
}

export function EvidencePanel({ taskId }: { taskId: string }) {
  const path = "/api/hardware/workspaces/" + encodeURIComponent(taskId) + "/evidence";
  const [items, list] = useState<Item[]>();
  const [attempt, refresh] = useState(0);
  const [selected, choose] = useState<Item>();
  const [error, show] = useState("");
  const [busy, wait] = useState(false);
  const [focus, limit] = useState<{from:number;to:number}>();
  const diagnosis = useDiagnosis(taskId,citation => {
    const match = items?.find(item => item.id === citation.evidenceId && item.digest === citation.digest);
    if (!match) { show("原始证据缺失或已变化，请刷新证据"); return; }
    limit({from:citation.from,to:citation.to});
    choose(match);
    show("");
  });
  async function stop(id: string) {
    wait(true);
    try {
      await postAction(path + "/" + encodeURIComponent(id) + "/stop", {});
      window.dispatchEvent(new Event("yunfeng-recording"));
      refresh(n => n + 1);
    } catch { show("停止未确认，请刷新证据"); }
    finally { wait(false); }
  }
  useEffect(() => {
    const request = new AbortController();
    read(path, request.signal).then(({ items }) => {
      if (request.signal.aborted) return;
      if (!Array.isArray(items) || items.some(item => item.taskId !== taskId)) throw Error();
      list(items);
      show("");
    }).catch(() => {
      if (!request.signal.aborted) show("无法读取当前任务证据");
    });
    return () => request.abort();
  }, [path, taskId, attempt]);
  return <section className={styles.console} aria-label="任务证据">
    <div className={styles.tools}>
      <strong>已保存的片段和录制</strong>
      <button type="button" onClick={() => diagnosis.start()}>问答记录</button>
      <button type="button" onClick={() => refresh(n => n + 1)}>刷新证据</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p>当前任务没有保存的证据</p>}
    {diagnosis.panel}
    {selected && <Replay key={[selected.id,focus?.from,focus?.to].join("/")} item={selected} path={path}
      focus={focus} ask={() => diagnosis.start({...selected,...focus})} />}
    {items?.map(item => <div key={item.id} className={styles.channel}>
      <div className={styles.tools}>
        {item.state === "recording" ? <>
          <strong>{item.label}</strong>
          <button type="button" disabled={busy} onClick={() => stop(item.id)}>停止录制</button>
        </> : <button type="button" aria-pressed={selected?.id === item.id}
          onClick={() => { limit(undefined); choose(item); }}>{item.label}</button>}
        {item.kind === "recording" && <span>{statusText(item)}</span>}
        {!!item.gap && <span>缺失 {item.gap} 批</span>}
        <span>{item.resource} · 第 {item.from}–{item.to} 批</span>
      </div>
      <p>{new Date(item.createdAt).toLocaleString()} · {item.nodeId.slice(0,8)} / {item.operation}</p>
    </div>)}
  </section>;
}

function Replay({ item, path, ask, focus }: {
  item: Item; path: string; ask: () => void; focus?: { from:number; to:number };
}) {
  const [data, set] = useState<Saved>();
  const [analyze,toggle]=useState(false);
  const [page, turn] = useState(0);
  const [error, fail] = useState(false);
  const size = 128;
  useEffect(() => {
    const request = new AbortController();
    read(path + "/" + encodeURIComponent(item.id), request.signal).then(saved => {
      if (request.signal.aborted) return;
      if (saved.taskId !== item.taskId || saved.id !== item.id || saved.digest !== item.digest || !Array.isArray(saved.rows)) throw Error();
      set(focus ? {...saved,rows:saved.rows.filter((row:Row) => row.seq >= focus.from && row.seq <= focus.to)} : saved);
    }).catch(() => { if (!request.signal.aborted) fail(true); });
    return () => request.abort();
  }, [item, path, focus]);
  if (error) return <p role="alert">证据不完整或无法读取</p>;
  if (!data) return <p role="status">正在读取证据</p>;
  return <div className={styles.channel}>
    <div className={styles.tools}>
      <strong>只读回放 · {item.label}</strong>
      {!!data.rows.length && <button type="button" onClick={ask}>选区提问</button>}
      {!!data.rows.length && <button type="button" aria-pressed={analyze}
        onClick={()=>toggle(!analyze)}>分析回放</button>}
      {focus && <span>第 {focus.from}–{focus.to} 批 · {item.operation} · {data.decoder}</span>}
      {data.rows.length > size && <>
        <button type="button" disabled={!page} onClick={() => turn(page-1)}>上一页</button>
        <span>{page+1} / {Math.ceil(data.rows.length/size)}</span>
        <button type="button" disabled={(page+1)*size >= data.rows.length} onClick={() => turn(page+1)}>下一页</button>
      </>}
    </div>
    {analyze && <ReplayAnalysis key={page} rows={data.rows.slice(page*size,(page+1)*size)}/>}
    <div key={page} className={styles.rows} tabIndex={0}>
      {data.rows.slice(page*size,(page+1)*size).map((row,i) => {
        const last = data.rows[page*size+i-1]?.seq ?? (focus?.from ?? item.from)-1;
        return <div key={row.seq}>
          {row.seq > last+1 && <p>缺失 {row.seq-last-1} 批</p>}
          <div className={styles.line}><time>{(row.timeUs/1e6).toFixed(3)}</time><code>{row.text}</code></div>
        </div>;
      })}
    </div>
  </div>;
}
