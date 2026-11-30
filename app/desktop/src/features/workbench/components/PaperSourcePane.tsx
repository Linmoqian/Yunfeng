/* 在写作工作台的侧栏阅读本机文献原件与数据摘录。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Dropdown } from "antd";
import { Ellipsis, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { ReferencePdf } from "../research-tools/ReferencePdf";
import { resolvePaperEvidencePage, type PaperSource } from "./paperSource";
import styles from "./PaperWriting.module.css";

export function PaperSourcePane({ source, trigger, onClose }: {
  source: PaperSource; trigger: HTMLElement | null; onClose: () => void;
}) {
  const paper = usePaperContext();
  const selectedReference = source.kind === "reference" ? paper.workspace.references?.find((item) => item.id === source.id) : undefined;
  const selectedFile = source.kind === "data" ? paper.workspace.dataFiles?.find((item) => item.id === source.id) : undefined;
  const selectedTitle = selectedReference?.title ?? selectedFile?.name ?? "来源";
  const assetId = selectedReference?.pdfAssetId;
  const evidencePage = resolvePaperEvidencePage(selectedReference?.notes);
  const asset = paper.materials.assets.find((item) => item.id === assetId);
  const filename = asset?.name ?? `${selectedTitle}.pdf`;
  const storedUrl = assetId ? paper.materials.urls[assetId] : undefined;
  const downloadUrl = storedUrl?.startsWith("data:application/pdf;base64,") ? storedUrl : undefined;
  const [view, setView] = useState<"pdf" | "citation" | "converted">("pdf");
  const closeButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    restoreFocus.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const frame = requestAnimationFrame(() => closeButton.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [source, trigger]);

  function close() {
    const opener = restoreFocus.current;
    onClose();
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  }

  return <section className={styles.sourcePane} aria-label="来源审阅" onKeyDown={(event) => {
    if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); }
  }}>
    <header className={styles.sourceBar}>
      <span className={styles.sourceTab} title={assetId ? filename : selectedTitle}>{assetId && view === "pdf" ? filename : selectedTitle}</span>
      {assetId && <Dropdown trigger={["click"]} menu={{ items: [
        ...(view !== "pdf" ? [{ key: "original", label: "返回 PDF 原文", onClick: () => setView("pdf") }] : []),
        ...(view !== "citation" ? [{ key: "citation", label: "查看引用记录", onClick: () => setView("citation") }] : []),
        ...(selectedReference?.text && view !== "converted" ? [{ key: "converted", label: "查看转换全文", onClick: () => setView("converted") }] : []),
        { key: "pdf", disabled: !downloadUrl, label: downloadUrl ? <a href={downloadUrl} download={filename}>下载 PDF 原件</a> : "下载 PDF 原件" },
      ] }}><Button type="text" size="small" icon={<Ellipsis size={16} />} aria-label="来源更多操作" /></Dropdown>}
      <Button ref={closeButton} type="text" size="small" icon={<X size={15} />} aria-label="关闭来源审阅" onClick={close} />
    </header>
    {assetId && <div className={styles.sourcePdf} hidden={view !== "pdf"}><ReferencePdf id={assetId} title={selectedTitle} page={evidencePage} /></div>}
    {(!assetId || view !== "pdf") && <div className={styles.sourceText}>
      {view !== "converted" && selectedReference?.citation && <p>{selectedReference.citation}</p>}
      {view !== "converted" && selectedReference?.url && /^https?:\/\//i.test(selectedReference.url) && <p><a href={selectedReference.url} target="_blank" rel="noopener noreferrer">打开文献链接</a></p>}
      <pre>{(view === "citation" ? selectedReference?.notes : selectedReference?.text || selectedReference?.notes) || selectedFile?.content || "没有可显示的笔记或全文。"}</pre>
    </div>}
  </section>;
}
