/* 从成功的 Pi 工具回执读取带行号的代码修改与写入预览。
 * Created on 2026-12-01
 * @author: https://github.com/Linmoqian
 */
import type { ToolCallInfo } from "./toolFeedback";

export interface ToolChangeLine {
  kind: "context" | "added" | "removed" | "gap";
  number?: number;
  text: string;
}

export interface ToolChange {
  kind: "edit" | "write";
  firstLine?: number;
  added?: number;
  removed?: number;
  writtenLineCount?: number;
  lines: ToolChangeLine[];
  truncated: boolean;
  sourceTruncated: boolean;
}

const previewLineLimit = 60;
const previewLineLength = 500;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function lineNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function codeLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r\n?|\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function parseDiffLine(raw: string): ToolChangeLine | undefined {
  if (raw.trim() === "...") return { kind: "gap", text: "…" };
  const prefix = /^([ +\-]) *(\d+) /.exec(raw);
  if (!prefix) return undefined;
  const number = lineNumber(Number(prefix[2]));
  if (number === undefined) return undefined;
  const marker = prefix[1];
  const kind = marker === "+" ? "added" : marker === "-" ? "removed" : "context";
  // Pi adds one separator space after the number. The rest belongs to the source line.
  return { kind, number, text: raw.slice(prefix[0].length) };
}

function clipLine(line: ToolChangeLine): ToolChangeLine {
  return line.text.length <= previewLineLength
    ? line
    : { ...line, text: `${line.text.slice(0, previewLineLength)}…` };
}

function readEdit(call: ToolCallInfo): ToolChange | undefined {
  const historical = record(call.details);
  const details = typeof historical?.diff === "string" ? historical : record(record(call.result)?.details);
  if (typeof details?.diff !== "string") return undefined;

  const lines: ToolChangeLine[] = [];
  const sourceTruncated = details.diffTruncated === true;
  let truncated = sourceTruncated;
  let firstLine = lineNumber(details.firstChangedLine);
  let added = 0;
  let removed = 0;
  for (const raw of codeLines(details.diff)) {
    const line = parseDiffLine(raw);
    if (!line) continue;
    if (line.kind === "added" || line.kind === "removed") {
      firstLine ??= line.number;
      if (line.kind === "added") added += 1;
      else removed += 1;
    }
    if (lines.length < previewLineLimit) {
      const clipped = clipLine(line);
      lines.push(clipped);
      truncated ||= clipped !== line;
    } else {
      truncated = true;
    }
  }
  if (!added && !removed && !(sourceTruncated && firstLine)) return undefined;
  return { kind: "edit", firstLine, added, removed, lines, truncated, sourceTruncated };
}

function readWrite(call: ToolCallInfo): ToolChange | undefined {
  const args = record(call.args);
  if (typeof args?.content !== "string") return undefined;
  const content = codeLines(args.content);
  const sourceTruncated = args.contentTruncated === true;
  const writtenLineCount = sourceTruncated ? lineNumber(args.writtenLineCount) : content.length;
  let truncated = sourceTruncated || content.length > previewLineLimit;
  const lines = content.slice(0, previewLineLimit).map((text, index) => {
    const line = clipLine({ kind: "context", number: index + 1, text });
    truncated ||= line.text !== text;
    return line;
  });
  return {
    kind: "write", firstLine: lines.length ? 1 : undefined, writtenLineCount, lines, truncated, sourceTruncated,
  };
}

export function getToolChange(call: ToolCallInfo): ToolChange | undefined {
  const succeeded = call.outcome === "succeeded" || (!call.outcome && call.isError === false);
  if (!call.finishedAt || call.isError || !succeeded) return undefined;
  if (call.name === "edit" || call.name === "modify") return readEdit(call);
  if (call.name === "write") return readWrite(call);
  return undefined;
}
