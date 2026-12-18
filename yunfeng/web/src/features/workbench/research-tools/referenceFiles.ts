/* 从本机文件建立参考文献记录，保持原文和转换结果的关联。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { paperAssetAction, paperError, type PaperDocumentConversion } from "../services/paperAssets";
import type { Reference } from "./model";

export const REFERENCE_FILE_TYPES = ".pdf,.docx,.txt,.md";

const conversionPrefix = "转换记录 ";

function withoutConversion(notes: string): string {
  return notes.split("\n").filter((line) => !line.startsWith(conversionPrefix)).join("\n").trimEnd();
}

function withConversion(reference: Reference, converted: PaperDocumentConversion): Reference {
  const record = `${conversionPrefix}${converted.engine} · 原件 SHA-256 ${converted.sourceSha256} · 全文 SHA-256 ${converted.outputSha256}`;
  return { ...reference, text: converted.markdown, notes: [withoutConversion(reference.notes), record].filter(Boolean).join("\n") };
}

export function newReference(filename = ""): Reference {
  return {
    id: crypto.randomUUID(),
    title: (filename.replace(/\.[^.]+$/, "").trim() || filename).slice(0, 200),
    citation: "",
    url: "",
    notes: "",
  };
}

export async function convertReferencePdf(reference: Reference & { pdfAssetId: string }): Promise<Reference> {
  const converted = await paperAssetAction<PaperDocumentConversion>({ action: "convertDocument", id: reference.pdfAssetId });
  return withConversion(reference, converted);
}

export async function importReferenceFile(file: File, reference: Reference) {
  const imported = { ...reference, notes: withoutConversion(reference.notes) };
  delete imported.pdfAssetId;
  delete imported.text;
  if (/\.(pdf|docx)$/i.test(file.name)) {
    if (file.size > 20 * 1024 * 1024) throw new Error("每篇文献最多 20 MiB");
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    if (/\.docx$/i.test(file.name)) {
      const converted = await paperAssetAction<PaperDocumentConversion>({ action: "convertDocument", bytes });
      return { reference: withConversion(imported, converted) };
    }
    const asset = await paperAssetAction<{ id: string }>({ action: "importPdf", name: file.name, bytes });
    const withOriginal = { ...imported, pdfAssetId: asset.id };
    try {
      return { reference: await convertReferencePdf(withOriginal) };
    } catch (reason) {
      return { reference: withOriginal, warning: `原件已收纳，转换未完成：${paperError(reason)}` };
    }
  }
  if (!/\.(md|txt)$/i.test(file.name)) throw new Error("请选择 PDF、DOCX、Markdown 或纯文本");
  if (file.size > 65536) throw new Error("全文最多 64 KiB");
  const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  if (content.includes("\0")) throw new Error("全文包含非文本内容");
  return { reference: { ...imported, text: content } };
}
