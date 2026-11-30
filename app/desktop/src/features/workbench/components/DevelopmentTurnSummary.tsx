/* 将已完成开发回合的工具回执收进可展开的概括。
 * Created on 2026-12-01
 * @author: https://github.com/Linmoqian
 */
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { relativeToolPath, toolCallPath, type ToolCallInfo } from "../toolFeedback";
import styles from "./DevelopmentTurnSummary.module.css";

interface DevelopmentTurnSummaryProps {
  calls: readonly ToolCallInfo[];
  cwd?: string;
  children: ReactNode;
}

const fileTools = new Set(["edit", "modify", "write"]);
const windowsPath = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i;

function summarizeCalls(calls: readonly ToolCallInfo[], cwd?: string) {
  const files = new Set<string>();
  let failed = 0;
  let cancelled = 0;
  for (const call of calls) {
    if (call.outcome === "cancelled") {
      cancelled += 1;
      continue;
    }
    if (call.outcome === "failed" || call.isError) {
      failed += 1;
      continue;
    }
    const confirmed = call.finishedAt && (call.outcome === "succeeded" || (!call.outcome && call.isError === false));
    if (!confirmed || !fileTools.has(call.name)) continue;
    const path = toolCallPath(call);
    if (!path) continue;
    const file = relativeToolPath(path, cwd).replace(/^(?:\.\/)+/, "");
    if (file) files.add(windowsPath.test(cwd ?? "") || windowsPath.test(path) ? file.toLowerCase() : file);
  }
  return { files: files.size, failed, cancelled };
}

export function DevelopmentTurnSummary({ calls, cwd, children }: DevelopmentTurnSummaryProps) {
  const [open, setOpen] = useState(false);
  const { files, failed, cancelled } = summarizeCalls(calls, cwd);
  return (
    <details className={styles.summary} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={styles.trigger}>
        <ChevronRight size={14} aria-hidden="true" className={styles.chevron} />
        <span className={styles.metrics}>
          <span className={styles.title}>本轮执行</span>
          {files > 0 && <span className={styles.metric}>{files} 个文件</span>}
          <span className={styles.metric}>{calls.length} 次工具调用</span>
          {failed > 0 && <span className={`${styles.metric} ${styles.failed}`}>{failed} 次失败</span>}
          {cancelled > 0 && <span className={`${styles.metric} ${styles.cancelled}`}>{cancelled} 次取消</span>}
        </span>
      </summary>
      {open && <div className={styles.record}>{children}</div>}
    </details>
  );
}
