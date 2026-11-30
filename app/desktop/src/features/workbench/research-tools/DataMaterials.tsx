/* 文本数据摘录共享保存，来源可回读并插入文稿。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Popconfirm, Tooltip } from "antd";
import { Database, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import styles from "./ResearchTools.module.css";
export function DataMaterials() {
  const paper = usePaperContext();
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const files = paper.workspace.dataFiles ?? [];
  const bodies = [paper.workspace.body, paper.workspace.analysis?.body, paper.workspace.design?.body, paper.workspace.literature?.body];
  async function importFile(file: File) {
    setImporting(true);
    try {
      if (!/\.(csv|tsv|txt|json|md)$/i.test(file.name)) throw new Error("请选择 CSV、TSV、TXT、JSON 或 Markdown");
      if (file.size > 65536 || files.length >= 20) throw new Error("最多 20 份摘录，每份 64 KiB");
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (content.includes("\0")) throw new Error("摘录包含非文本内容");
      paper.updateWorkspace({ dataFiles: [...files, { id: crypto.randomUUID(), name: file.name.slice(0, 200), content }] }); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "摘录导入失败"); }
    finally { setImporting(false); }
  }
  return <div className={styles.list}>
    <Button type="text" icon={<Database size={15} strokeWidth={1.5} />} disabled={!paper.ready || importing} loading={importing} onClick={() => input.current?.click()}>添加数据摘录</Button>
    <input ref={input} hidden type="file" accept=".csv,.tsv,.txt,.json,.md" aria-label="添加数据摘录" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importFile(file); }} />
    {files.map((file) => <article className={styles.compactCard} key={file.id}>
      <Database size={16} className={styles.cardGlyph} aria-hidden="true" />
      <button type="button" title={file.name} className={styles.cardText} onClick={() => paper.setReading({ kind: "data", id: file.id })}>
        <strong>{file.name}</strong><small>{file.content.startsWith("科研素材 ") ? "科研素材" : "本机数据摘录"}</small>
      </button>
      <div className={styles.dataMore}><Tooltip title="插入数据来源"><Button type="text" size="small" aria-label={`插入数据来源：${file.name}`} icon={<Plus size={14} />} onClick={() => paper.insert(`\n数据来源：[${file.name.replace(/[\[\]\\\r\n]/g, " ")}](research-data:${file.id})。\n`)} /></Tooltip>
        <Popconfirm title="移出这份摘录？" onConfirm={() => paper.updateWorkspace({ dataFiles: files.filter((item) => item.id !== file.id) })}><Button type="text" size="small" aria-label={`移出摘录：${file.name}`} icon={<Trash2 size={14} />} disabled={bodies.some((body) => body?.includes(`research-data:${file.id}`))} /></Popconfirm>
      </div>
    </article>)}
    {error && <p role="alert">{error}</p>}
  </div>;
}
export function ReferenceNotes() {
  const paper = usePaperContext();
  const references = paper.workspace.references ?? [];
  const reference = references.find((item) => item.id === paper.selectedReferenceId);
  if (!reference) return <p className={styles.muted}>选择文献，记录证据并插入引用。</p>;
  return <div className={styles.list}><strong>{reference.title}</strong><Input.TextArea aria-label="证据笔记" value={reference.notes} maxLength={16000} rows={8} onChange={(event) => paper.updateReferences((current) => current.map((item) => item.id === reference.id ? { ...item, notes: event.target.value } : item))} />
    <Button onClick={() => paper.insert(`\n${reference.notes}[^ref-${reference.id}]\n`)}>插入证据笔记</Button>
  </div>;
}
