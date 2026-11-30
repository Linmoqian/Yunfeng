/* 从稿件文字核对科研写作规范中可以机械判定的要点。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { paperOutline } from "../paperWriting.ts";
import type { Reference } from "./model";

export function academicDraftNotices(name: string, body: string, references: readonly Reference[]): string[] {
  const headings = paperOutline(body);
  const checks: string[] = [];
  if (!name.trim() && !headings.some((heading) => heading.level === 1 && heading.title !== "论文标题")) checks.push("填写文稿标题。");
  if (!headings.some((heading) => /^(?:摘要|abstract)(?:$|[：:\s])/i.test(heading.title))) checks.push("检查是否需要摘要。");
  const runningText = body.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\S\n]*(?:\n|$)/gm, "");
  const ids = new Set(references.map((reference) => reference.id.toLowerCase()));
  const footnotes = [...runningText.matchAll(/\[\^ref-([^\]\s]+)\]/gi)].map((match) => match[1].toLowerCase());
  if (footnotes.some((id) => !ids.has(id))) checks.push("补齐正文中对应不到参考区的引用。");
  if (/!\[\s*\]\(paper-asset:[^)]+\)/.test(runningText)) checks.push("给已插入的图片补图注。");
  return checks;
}
