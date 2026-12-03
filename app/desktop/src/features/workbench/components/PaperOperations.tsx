/* 文稿导入、提纲、编译与导出操作。
 * Created on 2026-12-02
 * @author: https://github.com/Linmoqian
 */
import { Button, Dropdown, Modal, Tooltip } from "antd";
import { MoreHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { decodePaperFile, MAX_PAPER_BYTES, paperFilename } from "../paperWriting";
import styles from "./PaperWriting.module.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { paperError } from "../services/paperAssets";
import { OUTLINES } from "../research-tools/model";
import { withCitations } from "../research-tools/documentEditing";
import { openComponentWindow } from "../services/componentSharing";
import { academicDraftNotices } from "../research-tools/academicDraft";

const exportOptions = [
  { key: "md", label: "Markdown" },
  { key: "pdf", label: "基础 PDF" },
  { key: "docx", label: "Word" },
  { key: "pptx", label: "PPTX" },
  { key: "zip", label: "完整文稿包" },
] as const;

type PaperExportFormat = (typeof exportOptions)[number]["key"];
type PaperExportRequest = { format: PaperExportFormat; profile?: never }
  | { format: "pdf"; profile: "academic" };

export function PaperOperations({ independent, focused, onFocus, onError }: { independent: boolean; focused: boolean; onFocus: () => void; onError: (text: string) => void }) {
  const paper = usePaperContext();
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [modal, contextHolder] = Modal.useModal();
  const disabled = !paper.ready || importing;
  async function importFile(file: File) {
    setImporting(true); setNotice("");
    try {
      if (file.size > MAX_PAPER_BYTES) throw new Error("文稿不能超过 64 KiB");
      paper.update(decodePaperFile(file.name, await file.arrayBuffer())); paper.setView("编辑");
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "文稿导入失败"); }
    finally { setImporting(false); }
  }
  function exportFile() {
    const url = URL.createObjectURL(new Blob([withCitations(paper.value.body, paper.workspace.references ?? [])], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = paperFilename(paper.value.name);
    document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function template() { paper.insert(OUTLINES[paper.active]); paper.setView("编辑"); }
  function checkDraft() {
    const items = academicDraftNotices(paper.value.name, paper.value.body, paper.workspace.references ?? []);
    modal.info({ title: "学术稿件检查", okText: "关闭", content: <div>
      {items.length ? <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p>标题、摘要、引用索引和图注通过基础检查。</p>}
      <p>提交前请人工核对主张与原始证据、目标期刊模板、作者声明和匿名要求。</p>
    </div> });
  }
  async function exportNative(request: PaperExportRequest) {
    setExporting(true); setNotice("");
    try {
      if (!isTauri()) throw new Error("请在桌面应用中编译和导出");
      const saved = await invoke<boolean>("paper_export_pdf", { tool: paper.active, ...request });
      const success = request.profile === "academic" ? "学术通用稿 PDF 已保存"
        : request.format === "pptx" ? "PPTX 已保存" : "文稿已保存";
      setNotice(saved ? success : "已取消导出");
    } catch (reason) { setNotice(paperError(reason)); }
    finally { setExporting(false); }
  }
  function act(key: string) {
    if (key === "import") {
      if (!paper.value.body) input.current?.click();
      else modal.confirm({ title: "导入将替换当前文稿", okText: "选择文件", cancelText: "取消", onOk: () => input.current?.click() });
    } else if (key === "save") void paper.saveNow();
    else if (key === "outline") template();
    else if (key === "check") checkDraft();
    else if (key === "copy") void navigator.clipboard.writeText(paper.value.body).catch(() => onError("复制失败"));
    else if (key === "window") void openComponentWindow("writing").catch(() => onError("独立窗口打开失败"));
    else if (key === "focus") onFocus();
    else if (key === "md" && !isTauri()) exportFile();
    else if (key === "academic-pdf") void exportNative({ format: "pdf", profile: "academic" });
    else {
      const option = exportOptions.find((item) => item.key === key);
      if (option) void exportNative({ format: option.key });
    }
  }
  return <section className={styles.actions} aria-label="文稿操作">
    {contextHolder}
    <Dropdown trigger={["click"]} menu={{ items: [
      { key: "import", label: "导入文稿" },
      { key: "academic-pdf", label: "编译 PDF · 学术通用稿", disabled: !paper.value.body.trim() || paper.syncing || Boolean(paper.error) },
      ...(paper.active === "writing" ? [{ key: "check", label: "学术稿件检查", disabled: !paper.value.body.trim() }] : []),
      { key: "export", label: "导出", disabled: !paper.value.body || paper.syncing || Boolean(paper.error), children: [...exportOptions] },
      { key: "save", label: "保存文稿" }, { key: "outline", label: "插入提纲" }, { key: "copy", label: "复制文稿", disabled: !paper.value.body },
      { type: "divider" }, ...(!independent ? [{ key: "window", label: "独立窗口" }] : []), { key: "focus", label: focused ? "退出专注写作" : "专注写作" },
    ], onClick: ({ key }) => act(key) }}><Tooltip title="文稿操作"><Button type="text" aria-label="文稿操作" disabled={disabled || exporting} loading={importing || exporting} icon={<MoreHorizontal size={18} strokeWidth={1.5} />} /></Tooltip></Dropdown>
    <input hidden ref={input} type="file" accept=".md,.markdown" aria-label="导入 Markdown 文稿" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importFile(file); }} />
    {notice && <p role="alert">{notice}</p>}
  </section>;
}
