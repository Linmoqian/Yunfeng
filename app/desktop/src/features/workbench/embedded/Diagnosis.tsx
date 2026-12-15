/* 任务右栏提供单次外发预览，回答只引用发问当时的证据。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./Serial.module.css";

type Target = { id: string; label: string; from: number; to: number };
type Citation = { evidenceId: string; digest: string; from: number; to: number; resource: string };
type Preview = { provider: string; modelId: string; payload: unknown; ticket: string };
type Result = Omit<Preview, "payload" | "ticket"> & {
  id: string; taskId: string; question: string; citation: Citation;
  answer: { observed: string; hypothesis: string; unknown: string; verify: string };
};

export const DiagnosisSlot = createContext<{
  slot: HTMLDivElement | null; reveal: (pane: "chat" | "content") => void;
} | null>(null);

async function send(path: string, data: object) {
  const response = await fetch(path, { method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data), cache:"no-store" });
  if (!response.ok) {
    const message: Record<number,string> = {
      403:"授权已失效，请重新预览", 409:"请先为任务选择可用模型", 422:"请选择有效区间，最多 256 批、16 KiB",
      502:"未获得有效模型回答", 507:"任务问答记录写入失败",
    };
    throw Error(message[response.status] ?? "请求未完成，请检查连接和模型配置");
  }
  return response.json();
}

export function useDiagnosis(taskId: string, locate: (citation: Citation) => void) {
  const base = "/api/hardware/workspaces/" + encodeURIComponent(taskId) + "/diagnosis/";
  const layout = useContext(DiagnosisSlot);
  const [open, show] = useState(false);
  const [target, select] = useState<Target>();
  const [items, update] = useState<Result[]>([]);
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    fetch(base+"history",{signal:request.signal,cache:"no-store"}).then(async reply => {
      const data = await reply.json();
      if (!reply.ok || !Array.isArray(data.items) || data.items.some((item: Result) => item.taskId !== taskId)) throw Error();
      if (!request.signal.aborted) {
        update(prev => [...prev.filter(p => !data.items.some((d: Result) => d.id === p.id)),...data.items]);
        fail(false);
      }
    }).catch(() => { if (!request.signal.aborted) fail(true); });
    return () => request.abort();
  }, [open, base, taskId]);
  function start(item?: Target) {
    select(item);
    show(true);
    layout?.reveal("chat");
  }
  const panel = <section className={styles.diagnosis} aria-label="证据问答">
    <div className={styles.tools}>
      <strong>证据问答</strong>
      <button type="button" onClick={() => show(false)}>收起问答</button>
    </div>
    {target && <Ask key={[target.id,target.from,target.to].join("/")} base={base} target={target} done={result => {
      if (result.taskId === taskId) update(prev => [result,...prev.filter(item => item.id !== result.id)]);
    }} />}
    {error && <p role="alert">无法读取问答记录</p>}
    {!target && !items.length && !error && <p>暂无问答记录</p>}
    {items.map(({id,answer,question,citation:c,provider,modelId}) => <article key={id} className={styles.channel}>
      <strong>{question}</strong>
      <p>{provider} / {modelId}</p>
      <dl>
        <dt>直接观测</dt><dd>{answer.observed}</dd>
        <dt>推测</dt><dd>{answer.hypothesis}</dd>
        <dt>未知</dt><dd>{answer.unknown}</dd>
        <dt>核实方法</dt><dd>{answer.verify}</dd>
      </dl>
      <div className={styles.tools}><button type="button" onClick={() => {
        locate(c);
        layout?.reveal("content");
      }}>回看 {c.resource} 第 {c.from}–{c.to} 批</button></div>
    </article>)}
  </section>;
  return { start, panel:open && (layout?.slot ? createPortal(panel,layout.slot) : panel) };
}

function Ask({ base, target, done }: { base: string; target: Target; done: (result: Result) => void }) {
  const [question, type] = useState("");
  const [first, from] = useState(String(target.from));
  const [last, to] = useState(String(target.to));
  const [preview, set] = useState<Preview>();
  const [busy, wait] = useState(false);
  const [error, notify] = useState("");
  const generation = useRef(0);
  const fields = { evidenceId:target.id, from:Number(first), to:Number(last), question:question.trim() };
  async function submit() {
    const token = ++generation.current;
    wait(true);
    notify("");
    try {
      if (preview) {
        const result = await send(base+"ask",{...fields,ticket:preview.ticket,approved:true});
        if (token === generation.current) { done(result); type(""); }
      } else {
        const value = await send(base+"preview",fields);
        if (token === generation.current) set(value);
      }
    } catch (e) { if (token === generation.current) notify((e as Error).message); }
    finally {
      if (token === generation.current) {
        wait(false);
        if (preview) set(undefined);
      }
    }
  }
  async function revoke() {
    if (!preview) return;
    generation.current++;
    set(undefined);
    wait(true);
    try {
      await send(base+"revoke",{ticket:preview.ticket});
      notify(busy ? "已请求中止，已发送的内容无法收回" : "已取消预览");
    } catch { notify("撤销未确认，请核对问答记录"); }
    finally { wait(false); }
  }
  const locked = !!preview || busy;
  return <div className={styles.question}>
    <strong>{target.label}</strong>
    <div className={styles.tools}>第
      <input type="number" aria-label="起始批次" min={target.from} max={target.to} disabled={locked}
        value={first} onChange={e=>from(e.target.value)} />至
      <input type="number" aria-label="结束批次" min={target.from} max={target.to} disabled={locked}
        value={last} onChange={e=>to(e.target.value)} />批
    </div>
    <textarea aria-label="诊断问题" placeholder="针对这段记录提问" value={question} maxLength={512}
      disabled={locked} onChange={e => type(e.target.value)} />
    {preview && <>
      <strong>本次发送至 {preview.provider} / {preview.modelId}</strong>
      <pre tabIndex={0}>{JSON.stringify(preview.payload,null,2)}</pre>
    </>}
    <div className={styles.tools}>
      <button type="button" disabled={busy || !question.trim()} onClick={submit}>
        {preview ? "授权本次并提问" : "预览外发内容"}
      </button>
      {preview && <button type="button" onClick={revoke}>{busy ? "撤销授权" : "取消预览"}</button>}
    </div>
    {error && <p role="status">{error}</p>}
  </div>;
}
