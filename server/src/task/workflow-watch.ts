// 观察个人流程文件并按最终稳定文本摘要确认变更。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { watchDirectory } from "../runtime/directory-watch.js";
import { basename, dirname, join } from "node:path";
import { readProjectText } from "../research/project.js";

export async function digest(root: string, path: string) {
  return createHash("sha256")
    .update(await readProjectText(root, path))
    .digest("hex");
}

export function watchWorkflow(cwd: string, trigger: { path: string; digest: string }, wake: () => void, fail: () => void) {
  let closed = false;
  const target = join(cwd, trigger.path);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = (file: string | null) => {
    if (file && file !== basename(target)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void digest(cwd, trigger.path)
        .then((value) => {
          if (value !== trigger.digest && !closed) wake();
        })
        .catch(() => {
          /* 非原子保存期间等待下一次有效文件通知。 */
        });
    }, 150);
  };
  const stop = watchDirectory(dirname(target), { changed, failed: fail });
  changed(null);
  return () => {
    closed = true;
    clearTimeout(timer);
    stop();
  };
}
