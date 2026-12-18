/* 开发会话的只读工作区差异，按需读取并取消过期请求。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Modal } from "antd";
import { ChevronDown, ChevronUp, WrapText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { loadTaskGitDiff } from "../../../services/taskService";
import styles from "./GitDiff.module.css";

type DiffState = { path: string; patch?: string; error?: boolean; loading?: boolean };
const MAX_LINES = 4000;

export function GitDiff({ taskId, filePath, onClose, afterClose }: {
  taskId: string; filePath: string | null; onClose: () => void; afterClose: () => void;
}) {
  const [state, setState] = useState<DiffState>({ path: "" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!filePath) return;
    const controller = new AbortController();
    setState({ path: filePath, loading: true });
    void loadTaskGitDiff(taskId, filePath, controller.signal).then((result) => {
      if (!controller.signal.aborted) setState({ path: filePath, patch: result.supported ? result.patch : undefined });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ path: filePath, error: true });
    });
    return () => controller.abort();
  }, [taskId, filePath, retry]);
  const loading = state.path !== filePath || state.loading;
  const lines = state.patch ? state.patch.split("\n") : [];
  return <Modal title={<span className={styles.title}>Git diff <span className={styles.scope}>当前工作区</span></span>}
    open={Boolean(filePath)} onCancel={onClose} afterClose={afterClose} footer={null}
    width={960} centered destroyOnHidden focusable={{ focusTriggerAfterClose: false }}>
    <div className={styles.path} title={filePath ?? ""}>{filePath}</div>
    <div className={styles.caption}>相对 HEAD 的当前差异；与本轮增删统计的范围可能不同。</div>
    <PatchView key={filePath} lines={lines} loading={Boolean(loading)} error={Boolean(state.error)} retry={() => setRetry(n => n + 1)} />
    {!loading && lines.length > MAX_LINES && <div className={styles.caption}>仅预览前 {MAX_LINES} 行，完整差异请在终端查看。</div>}
  </Modal>;
}

function PatchView({ lines, loading, error, retry }: {
  lines: string[]; loading: boolean; error: boolean; retry: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [current, select] = useState(0);
  const [wrap, setWrap] = useState(false);
  const visible = lines.slice(0, MAX_LINES);
  const count = visible.filter(line => line.startsWith("@@")).length;
  function jump(index: number) {
    const target = viewport.current?.querySelectorAll("[data-hunk]")[index];
    target?.scrollIntoView?.({ block: "start", inline: "nearest" });
    select(index);
  }
  return <>
    {!loading && visible.length > 0 && <div className={styles.controls}>
      {count > 0 && <>
        <span aria-live="polite">{current + 1} / {count}</span>
        <button type="button" disabled={!current} onClick={() => jump(current - 1)} aria-label="上一处变更" title="上一处变更"><ChevronUp size={16} /></button>
        <button type="button" disabled={current + 1 >= count} onClick={() => jump(current + 1)} aria-label="下一处变更" title="下一处变更"><ChevronDown size={16} /></button>
      </>}
      <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={15} />自动换行</button>
    </div>}
    <div ref={viewport} className={styles.viewport} aria-label="文件差异" aria-busy={Boolean(loading)} tabIndex={0}>
      {loading ? <p className={styles.message} role="status">正在读取差异…</p>
        : error ? <div className={styles.message} role="alert">差异读取失败。<Button size="small" type="text" onClick={retry}>重试</Button></div>
          : !lines.length ? <p className={styles.message}>当前没有可预览的文本差异。文件可能已提交、已还原，或为二进制、大文件。</p>
            : <pre data-wrap={wrap} className={styles.patch}>{visible.map(patchLine)}</pre>}
    </div>
  </>;
}

function patchLine(line: string, index: number) {
  const kind = lineKind(line);
  return <span data-hunk={kind === "hunk" || undefined} className={`${styles.line} ${styles[kind]}`} key={index}>{line || " "}</span>;
}

function lineKind(line: string) {
  if (line.startsWith("@@")) return "hunk";
  if (/^(diff |index |--- |\+\+\+ |new file|deleted file)/.test(line)) return "header";
  if (line.startsWith("+")) return "added";
  if (line.startsWith("-")) return "removed";
  return "context";
}
