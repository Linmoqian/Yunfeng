/* 共享参考区、文献索引、批量导入和证据笔记。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Dropdown, Input, Modal, Select, Tooltip } from "antd";
import { BookOpen, Ellipsis, FilePlus2, FileUp, Quote } from "lucide-react";
import { useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { usePaperDrop } from "../hooks/usePaperDrop";
import { paperError } from "../services/paperAssets";
import type { Reference } from "./model";
import { orderReferences, REFERENCE_DATE_LABELS, type ReferenceOrder } from "./referenceDates";
import { convertReferencePdf, importReferenceFile, newReference, REFERENCE_FILE_TYPES } from "./referenceFiles";
import type { AgentReferenceCandidate } from "./researchMaterials";
import styles from "./ResearchTools.module.css";

export type ReferenceIndexProps = {
  indexCandidates?: readonly AgentReferenceCandidate[];
  onCollectReference?: (id: string) => void;
};

export function ReferenceLibrary({ indexCandidates = [], onCollectReference }: ReferenceIndexProps) {
  const paper = usePaperContext();
  const references = paper.workspace.references ?? [];
  const work = useRef(false);
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<ReferenceOrder>("collection");
  const [editing, setEditing] = useState<Reference | null>(null);
  const [removing, setRemoving] = useState<Reference | null>(null);
  const [error, setError] = useState("");
  const [importAlert, setImportAlert] = useState("");
  const [progress, setProgress] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);

  async function importBatch(files: File[]) {
    if (!paper.ready || work.current || files.length === 0) return;
    work.current = true;
    setImportAlert("");
    let count = references.length;
    const problems: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        if (count >= 200) { problems.push("参考区最多保存 200 篇文献"); break; }
        setProgress(`导入文献 ${index + 1}/${files.length}`);
        try {
          const result = await importReferenceFile(file, newReference(file.name));
          const saved = paper.updateReferences((current) => current.length >= 200 ? current : [...current, result.reference]);
          if (!saved) { problems.push("参考区最多保存 200 篇文献"); break; }
          count += 1;
          if (result.warning) problems.push(`${file.name}：${result.warning}`);
        } catch (reason) { problems.push(`${file.name}：${paperError(reason)}`); }
      }
      if (problems.length) setImportAlert(problems.slice(0, 3).join("\n") + (problems.length > 3 ? `\n另有 ${problems.length - 3} 项未完成` : ""));
    } finally { work.current = false; setProgress(""); }
  }

  async function attach(file: File, reference: Reference) {
    if (work.current) return;
    work.current = true;
    setProgress("正在读取全文");
    try {
      const result = await importReferenceFile(file, reference);
      setEditing(result.reference);
      setError(result.warning ?? "");
    } catch (reason) { setError(paperError(reason)); }
    finally { work.current = false; setProgress(""); }
  }

  async function convertOriginal(reference: Reference & { pdfAssetId: string }) {
    if (work.current) return;
    work.current = true;
    setProgress("MinerU 正在转换");
    setError("");
    try { setEditing(await convertReferencePdf(reference)); }
    catch (reason) { setError(paperError(reason)); }
    finally { work.current = false; setProgress(""); }
  }

  function save() {
    if (!editing?.title.trim()) { setError("请输入文献标题"); return; }
    if (editing.url && !/^https?:\/\//i.test(editing.url)) { setError("链接仅支持 HTTP 或 HTTPS"); return; }
    const saved = paper.updateReferences((current) => {
      if (current.some((item) => item.id === editing.id)) return current.map((item) => item.id === editing.id ? editing : item);
      return current.length >= 200 ? current : [...current, editing];
    });
    if (!saved) { setError("最多保存 200 篇文献"); return; }
    setEditing(null); setError("");
  }

  const drop = usePaperDrop(
    (transfer) => paper.ready && !editing && !removing && transfer.types.includes("Files"),
    (transfer) => { void importBatch(Array.from(transfer.files)); },
  );
  const query = search.trim().toLowerCase();
  const bodies = [paper.workspace.body, paper.workspace.analysis?.body, paper.workspace.design?.body, paper.workspace.literature?.body];
  const rows = orderReferences(references.filter((item) => `${item.title} ${item.citation}`.toLowerCase().includes(query)), order);
  const matchingCandidates = indexCandidates.filter((item) => `${item.title} ${item.detail ?? ""}`.toLowerCase().includes(query));

  return <section className={styles.referenceList} aria-label="参考区文献索引" {...drop}>
    <div className={styles.referenceSearch}>
      <Input size="small" placeholder="检索文献" aria-label="检索文献" value={search} onChange={(event) => setSearch(event.target.value)} />
      <Tooltip title="添加文献记录">
        <Button ref={addButton} size="small" type="text" disabled={!paper.ready || Boolean(progress)} icon={<FilePlus2 size={16} />} aria-label="添加文献" onClick={() => { setError(""); setEditing(newReference()); }} />
      </Tooltip>
    </div>
    <button type="button" className={styles.dropInput} disabled={!paper.ready || Boolean(progress)} onClick={() => filesInput.current?.click()}>
      <FileUp size={15} aria-hidden="true" /> <span>{progress || "拖入或选择文献"}</span>
    </button>
    <input ref={filesInput} hidden type="file" multiple accept={REFERENCE_FILE_TYPES} aria-label="导入参考文献" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void importBatch(files); }} />
    {importAlert && <p className={styles.importAlert} role="status">{importAlert}</p>}
    {references.length > 0 && <Select<ReferenceOrder> size="small" className={styles.referenceOrder} aria-label="文献排序" value={order} onChange={setOrder} options={[
      { value: "collection", label: "收纳顺序" },
      { value: "publicationOldest", label: "发表时间由早到晚" },
      { value: "publicationNewest", label: "发表时间由晚到早" },
    ]} />}
    {rows.map(({ reference, dates }) => <article key={reference.id} className={styles.compactCard}>
      <BookOpen size={16} className={styles.cardGlyph} aria-hidden="true" />
      <button type="button" className={styles.cardText} title={reference.title} onClick={() => paper.setReading({ kind: "reference", id: reference.id })}>
        <strong>{reference.title}</strong>
        <small>{REFERENCE_DATE_LABELS.filter((label) => dates[label]).map((label) => `${label}：${dates[label]}`).join(" · ") || reference.citation || (reference.pdfAssetId ? "PDF 原件" : "本地文献")}</small>
      </button>
      <Tooltip title="插入引用"><Button type="text" size="small" aria-label={`引用：${reference.title}`} icon={<Quote size={14} />} onClick={() => paper.insert(`[^ref-${reference.id}]`)} /></Tooltip>
      <Dropdown trigger={["click"]} menu={{ items: [
        { key: "edit", label: "编辑文献", onClick: () => { setError(""); setEditing(reference); } },
        { key: "remove", label: "移出文献", danger: true, disabled: bodies.some((body) => body?.includes(`[^ref-${reference.id}]`)), onClick: () => setRemoving(reference) },
      ] }}><Button type="text" size="small" aria-label={`文献操作：${reference.title}`} icon={<Ellipsis size={16} />} /></Dropdown>
    </article>)}
    {matchingCandidates.length > 0 && <section className={styles.referenceList} aria-label="Agent 文献索引">
      <h3 className={styles.listHeading}>Agent 文献索引</h3>
      {matchingCandidates.map((candidate) => <article key={candidate.id} className={styles.compactCard}>
        <BookOpen size={16} className={styles.cardGlyph} aria-hidden="true" />
        <div className={styles.cardCopy}><strong title={candidate.title}>{candidate.title}</strong><small>{candidate.detail || "Agent 检索"}</small></div>
        <Tooltip title="收纳文献"><Button type="text" size="small" disabled={!paper.ready || Boolean(progress) || references.length >= 200 || !onCollectReference} aria-label={`收纳文献：${candidate.title}`} icon={<FilePlus2 size={15} />} onClick={() => onCollectReference?.(candidate.id)} /></Tooltip>
      </article>)}
    </section>}
    <Modal title="参考文献" open={Boolean(editing)} afterClose={() => addButton.current?.focus()} keyboard={!progress} closable={!progress} mask={{ closable: !progress }} cancelButtonProps={{ disabled: Boolean(progress) }} okButtonProps={{ disabled: Boolean(progress) }} onCancel={() => setEditing(null)} onOk={save} okText="保存" cancelText="取消">
      {editing && <div className={styles.referenceForm}>
        {([["title", "文献标题", 200], ["citation", "作者、年份与出处", 1000], ["url", "文献链接", 2048]] as const).map(([key, label, maxLength]) => <label className={styles.field} key={key}>{label}<Input disabled={Boolean(progress)} value={editing[key]} maxLength={maxLength} onChange={(event) => setEditing({ ...editing, [key]: event.target.value })} placeholder={key === "citation" ? "作者、期刊；正式发表：YYYY-MM-DD" : undefined} /></label>)}
        <label className={styles.field}>证据笔记<Input.TextArea disabled={Boolean(progress)} rows={4} value={editing.notes} maxLength={16000} onChange={(event) => setEditing({ ...editing, notes: event.target.value })} /></label>
        <label className={styles.field}>导入全文<input type="file" disabled={Boolean(progress)} accept={REFERENCE_FILE_TYPES} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void attach(file, editing); }} /></label>
        {editing.pdfAssetId && <div className={styles.bar}>
          <p className={styles.muted}>{editing.text ? "已收纳 PDF 和转换全文" : "已收纳 PDF 原件"}</p>
          <Button size="small" disabled={Boolean(progress)} onClick={() => { if (editing.pdfAssetId) void convertOriginal({ ...editing, pdfAssetId: editing.pdfAssetId }); }}>用 MinerU 转换</Button>
        </div>}
        {progress && <p role="status">{progress}</p>}
        {error && <p role="alert">{error}</p>}
      </div>}
    </Modal>
    <Modal title="移出文献" open={Boolean(removing)} onCancel={() => setRemoving(null)} onOk={() => {
      if (removing && !bodies.some((body) => body?.includes(`[^ref-${removing.id}]`))) paper.updateReferences((current) => current.filter((item) => item.id !== removing.id));
      setRemoving(null);
    }} okText="移出" cancelText="取消">{removing?.title}</Modal>
  </section>;
}
