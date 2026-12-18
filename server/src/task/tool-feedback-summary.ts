// 保留 Pi 文件修改的定位信息，并限制写入事件日志的预览大小。
// Created on 2026-12-01
// @author: https://github.com/Linmoqian

const maxWriteLength = 3_000;
const maxDiffLength = 8_000;

export function summarizeArgs(value: unknown, truncate?: boolean): unknown {
  if (value === undefined) return undefined;
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  if (text.length > 2000) {
    return `${text.slice(0, 2000)}…[截断，共 ${text.length} 字符]`;
  }
  if (truncate && text.length > 400) {
    return `${text.slice(0, 400)}…[截断]`;
  }
  return value;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function clipLines(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const prefix = value.slice(0, limit);
  const lastLineBreak = Math.max(prefix.lastIndexOf("\n"), prefix.lastIndexOf("\r"));
  return lastLineBreak > 0 ? prefix.slice(0, lastLineBreak).replace(/\r$/, "") : prefix.replace(/[\uD800-\uDBFF]$/, "");
}

function countWrittenLines(value: string): number {
  let count = value && !/[\r\n]$/.test(value) ? 1 : 0;
  for (const _ of value.matchAll(/\r\n?|\n/g)) count += 1;
  return count;
}

export function summarizeToolArgs(name: unknown, args: unknown): unknown {
  const summary = summarizeArgs(args);
  if ((name !== "edit" && name !== "write") || typeof summary !== "string") return summary;

  const input = object(args);
  const path = input?.path ?? input?.file_path;
  if (typeof path !== "string" || !path) return summary;
  const target = { path: path.slice(0, 2000) };
  if (name !== "write" || typeof input?.content !== "string") return target;

  const content = clipLines(input.content, maxWriteLength);
  return content === input.content ? { ...target, content } : {
    ...target, content, contentTruncated: true, writtenLineCount: countWrittenLines(input.content),
  };
}

export function summarizeToolResult(name: unknown, result: unknown, isError: boolean): unknown {
  const output = object(result);
  const details = object(output?.details);
  if (name !== "edit" || isError || typeof details?.diff !== "string") return summarizeArgs(result, true);

  const diff = clipLines(details.diff, maxDiffLength);
  const line = details.firstChangedLine;
  return {
    content: summarizeArgs(output?.content, true),
    details: {
      diff,
      ...(typeof line === "number" && Number.isSafeInteger(line) && line > 0 ? { firstChangedLine: line } : {}),
      ...(diff === details.diff ? {} : { diffTruncated: true }),
    },
  };
}
