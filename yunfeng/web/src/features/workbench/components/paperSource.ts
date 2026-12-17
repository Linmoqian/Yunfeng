/* 将文稿链接解析到当前工作区中已保存的来源。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { ReadingSelection, ResearchState } from "../research-tools/model";

export type PaperSource = NonNullable<ReadingSelection>;

export function resolvePaperEvidencePage(notes?: string): number | undefined {
  let page: number | undefined;
  for (const line of notes?.split(/\r\n|\n|\r/) ?? []) {
    const marker = /^证据页\s*[:：]\s*(.*)$/.exec(line.trim());
    if (!marker) continue;
    const value = Number(marker[1]);
    if (!/^\d+$/.test(marker[1]) || !Number.isSafeInteger(value) || value < 1 || (page !== undefined && page !== value)) {
      return undefined;
    }
    page = value;
  }
  return page;
}

export function paperPdfLocation(url: string, page?: number): string {
  if (page === undefined || !Number.isSafeInteger(page) || page < 1 || !url.startsWith("data:application/pdf;base64,")) return url;
  return `${url.split("#", 1)[0]}#page=${page}`;
}

export function resolvePaperSource(href: string | undefined, footnote: boolean, workspace: ResearchState): PaperSource | undefined {
  if (href?.startsWith("research-data:")) {
    const file = workspace.dataFiles?.find(({ id }) => href === `research-data:${id}`);
    return file && { kind: "data", id: file.id };
  }
  if (footnote) {
    const reference = workspace.references?.find(({ id }) => href === `#user-content-fn-${encodeURIComponent(`ref-${id}`.toLowerCase())}`);
    return reference && { kind: "reference", id: reference.id };
  }
  return undefined;
}
