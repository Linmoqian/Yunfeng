/* 四类文稿中央插槽，编辑与阅读交互迁移自 LianAgent。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Segmented } from "antd";
import { isTauri } from "@tauri-apps/api/core";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { usePaperContext } from "../hooks/usePaperWriting";
import { MAX_PAPER_BYTES, paperByteLength } from "../paperWriting";
import { PaperAssetImage } from "./PaperAssetImage";
import { ProgressCapsule } from "./ProgressCapsule";
import { ResearchToolbar } from "../research-tools/ResearchToolbar";
import { WritingEditor, type WritingEditorHandle } from "../research-tools/WritingEditor";
import { RESEARCH_TOOLS } from "../research-tools/model";
import { withCitations } from "../research-tools/documentEditing";
import { ReferencePdf } from "../research-tools/ReferencePdf";
import { resolvePaperSource, type PaperSource } from "./paperSource";
import { motion, useReducedMotion } from "motion/react";
import styles from "../research-tools/ResearchTools.module.css";
import paperStyles from "./PaperWriting.module.css";
type OpenPaperSource = (source: PaperSource, trigger: HTMLElement) => void;
const PaperSourceContext = createContext<OpenPaperSource | undefined>(undefined);

const PaperPreviewLink: Components["a"] = ({ children, href, node, ...props }) => {
  const paper = usePaperContext();
  const openSource = useContext(PaperSourceContext);
  const source = resolvePaperSource(href, node?.properties.dataFootnoteRef === true, paper.workspace);
  if (!source && /^(research-data:|paper-asset:)/i.test(href ?? "")) return <span>{children}</span>;
  if (!source || (!openSource && source.kind === "reference")) {
    return <a {...props} href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a>;
  }
  return <a {...props} href={href} onClick={(event) => {
    event.preventDefault();
    if (openSource) openSource(source, event.currentTarget);
    else paper.setReading(source);
  }}>{children}</a>;
};

function usePreviewTransition() {
  return { duration: useReducedMotion() ? 0 : 0.16 };
}

export function PaperWriting({ independent = false, onReviewSource }: { independent?: boolean; onReviewSource?: OpenPaperSource }) {
  const paper = usePaperContext();
  const [notice, setNotice] = useState("");
  const [focused, setFocused] = useState(false);
  const editor = useRef<WritingEditorHandle>(null);
  const metadata = RESEARCH_TOOLS.find((tool) => tool.id === paper.active)!;
  const reading = onReviewSource ? null : paper.reading;
  const reference = reading?.kind === "reference" ? paper.workspace.references?.find((item) => item.id === reading.id) : undefined;
  const data = reading?.kind === "data" ? paper.workspace.dataFiles?.find((item) => item.id === reading.id) : undefined;
  useEffect(() => { editor.current?.setSelectionRange(...paper.selection); editor.current?.focus(); }, [paper.focusVersion]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") setFocused(false);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void paper.saveNow(); }
    }
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });
  const previewTransition = usePreviewTransition();
  return <section data-agent-component="writing" className={styles.center} data-focus={focused || undefined} aria-label={metadata.label}>
    <ResearchToolbar independent={independent} focused={focused} onFocus={() => setFocused((value) => !value)} onError={setNotice} />
    {!focused && <div className={styles.viewBar}><Segmented size="small" aria-label="文稿视图" options={["编辑", "预览", ...(reading ? ["来源"] : [])]} value={reading ? "来源" : paper.view} onChange={(value) => { if (value !== "来源") { if (reading) paper.setReading(null); paper.setView(String(value)); } }} /></div>}
    <div className={styles.canvas} role="region" aria-label={reading ? "来源阅读" : `${paper.view}视图`}>
      {reading ? <div className={styles.reading}><h3>{reference?.title ?? data?.name}</h3><Button onClick={() => paper.insert(reference ? `[^ref-${reference.id}]` : `\n数据来源：[${data?.name}](research-data:${data?.id})。\n`)}>插入来源</Button>{reference?.pdfAssetId ? <ReferencePdf id={reference.pdfAssetId} title={reference.title} /> : <pre>{reference?.text || reference?.notes || data?.content || "尚未导入全文，可在右栏记录证据笔记。"}</pre>}</div>
        : paper.view === "编辑" ? paper.ready ? <WritingEditor key={paper.active} ref={editor} value={paper.value.body} label={`${metadata.label}正文`} placeholder={metadata.placeholder} onLimit={() => setNotice("文稿不能超过 64 KiB")} onUndo={paper.undo} onRedo={paper.redo} onFormat={paper.format} onSelect={paper.setSelection} onChange={(body, selection) => {
          if (paperByteLength(body) > MAX_PAPER_BYTES) { setNotice("文稿不能超过 64 KiB"); return; }
          paper.update({ body }); paper.setSelection(selection); setNotice("");
        }} /> : <p role="status">正在读取文稿…</p>
          : <motion.article tabIndex={0} initial={{opacity: 0}} animate={{opacity: 1}} transition={previewTransition} className={`${paperStyles.readingPane} ${styles.reading} ${paperStyles.preview}`}><PaperSourceContext.Provider value={onReviewSource}><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={(url) => /^(paper-asset:|research-data:|https?:|mailto:|#)/i.test(url) ? url : ""} components={{ a: PaperPreviewLink, img: ({src,alt}) => <PaperAssetImage src={src} alt={alt} /> }}>{withCitations(paper.value.body, paper.workspace.references ?? []) || "编辑文稿后在这里预览。"}</ReactMarkdown></PaperSourceContext.Provider></motion.article>}
    </div>
    <footer className={styles.status}><ProgressCapsule label="文稿" current={Array.from(paper.value.body).length} unit="字符" /><span>{!isTauri() ? "浏览器预览，尚未持久化" : paper.syncing ? "正在保存…" : paper.error ? "保存失败" : paper.ready ? "已保存于本机" : "正在读取文稿…"}</span></footer>
    {notice && <p role="alert">{notice}</p>}
    {paper.error && <p role="alert">{paper.error}<Button size="small" onClick={paper.retry}>重试保存</Button></p>}
  </section>;
}
