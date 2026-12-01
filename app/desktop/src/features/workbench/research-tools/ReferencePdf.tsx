/* 仅在阅读时加载已保存的本机 PDF，不访问远程页面。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { useEffect } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { paperPdfLocation } from "../components/paperSource";

export function ReferencePdf({ id, title, page }: { id: string; title: string; page?: number }) {
  const { materials } = usePaperContext();
  useEffect(() => { void materials.load(id); }, [id]);
  const url = materials.urls[id];
  if (!url) return <p role="status">{materials.error || "正在读取 PDF…"}</p>;
  return <object type="application/pdf" data={paperPdfLocation(url, page)} aria-label={`${title}全文`} style={{ width: "100%", height: "65vh" }}>
    <p>当前系统不能内嵌显示 PDF。</p>
  </object>;
}
