/* execute 的原子文件写入：桌面复用 Rust，独立 Server 保留 Node 路径。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { link, mkdir, rename, writeFile, unlink, readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { projectPath, evaluate, readProjectText } from "./project.js";
import { beginStep, digest, type SaveActivity } from "./job-activities.js";
import { nativeResearchFiles } from "./native-files.js";
import type { FileWrite } from "./native-files.js";
import type { Condition, Result, Step } from "./types.js";
import { toolArbiter, toolResources } from "./tool-arbiter.js";
async function writeNodeFile(cwd: string, path: string, content: string, signal: AbortSignal, exclusive = false): Promise<void> {
  const target = await projectPath(cwd, path);
  await mkdir(dirname(target), { recursive: true });
  await projectPath(cwd, path);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    signal.throwIfAborted();
    await projectPath(cwd, path);
    if (exclusive) await link(temporary, target);
    else await rename(temporary, target);
  } finally { await unlink(temporary).catch(() => {}); }
}
/** 一个批次逐文件原子提交，失败可能部分完成；不自动重试，不跨命令/组件步骤合并。 */
export async function writeExecutionFiles(cwd: string, files: readonly FileWrite[], signal: AbortSignal, condition?: Condition): Promise<Result["evaluation"]> {
  signal.throwIfAborted();
  if (!files.length || files.length > 8) throw new Error("批量写入须为一到八个文件");
  for (const file of files) {
    if (Buffer.byteLength(file.content, "utf8") > 65536) throw new Error("文件内容超过 64 KiB 限制");
  }
  const native = nativeResearchFiles();
  let result: Result["evaluation"];
  if (native) result = await native.writeMany(cwd, files, condition);
  else {
    await toolArbiter.run({ tool: "modify", resources: toolResources(cwd, files.map((f) => f.path), true), signal,
      bytes: files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0) }, async () => {
      for (const file of files) await projectPath(cwd, file.path);
      for (const file of files) { signal.throwIfAborted(); await writeNodeFile(cwd, file.path, file.content, signal); }
    });
    if (condition) result = await evaluate(cwd, condition);
  }
  signal.throwIfAborted();
  return result;
}
export async function writeExecutionFile(cwd: string, path: string, content: string, signal: AbortSignal): Promise<void> {
  await writeExecutionFiles(cwd, [{ path, content }], signal);
}

interface FileJob { save?: SaveActivity; jobId: string; first: number; repair?: boolean }

/** 补交时独占创建，复核通过后即便有人抢先写入，也不能覆盖新文件。 */
function writeMissingFile(cwd: string, file: FileWrite, signal: AbortSignal) {
  if (nativeResearchFiles()) throw Error("当前宿主不支持独占补交");
  return toolArbiter.run({ tool: "modify", resources: toolResources(cwd, [file.path], true), signal,
    bytes: Buffer.byteLength(file.content) }, () => writeNodeFile(cwd, file.path, file.content, signal, true));
}

async function verifiedWrite<T>(
  cwd: string, file: FileWrite, signal: AbortSignal, finish: ReturnType<typeof beginStep>, apply: () => Promise<T>,
) {
  let submitted = false;
  try {
    const result = await apply();
    submitted = true;
    const content = await readProjectText(cwd, file.path);
    if (content !== file.content) throw Error("写入后内容发生变化，须核对原文件");
    finish("succeeded", digest(content));
    return result;
  } catch (error) {
    // 本地原子替换之前的错误可判定为失败。跨进程失联、取消或回读失败须另行核对。
    finish(submitted || signal.aborted || process.env.YUNFENG_RESEARCH_NATIVE !== undefined ? "unknown" : "failed");
    throw error;
  }
}

/** 有持久化出口时逐件提交并回读。宿主批量接口不能证明中断前完成了哪一项。 */
export async function writeJobFiles(
  cwd: string, files: readonly FileWrite[], signal: AbortSignal, condition: Condition | undefined,
  { save, jobId, first, repair }: FileJob,
): Promise<Result["evaluation"]> {
  if (!save) return writeExecutionFiles(cwd, files, signal, condition);
  for (const [offset, file] of files.entries()) {
    signal.throwIfAborted();
    const finish = beginStep(save, jobId, first + offset, "file");
    await verifiedWrite(cwd, file, signal, finish, () => repair
      ? writeMissingFile(cwd, file, signal) : writeExecutionFile(cwd, file.path, file.content, signal));
  }
  if (condition) return evaluate(cwd, condition);
}

/** 预期内容仅用于核对，实际修改仍须经过原来的精确匹配和原子提交。 */
export async function patchJobFile(
  cwd: string, step: Extract<Step, { action: "patch_file" }>, signal: AbortSignal, { save, jobId, first }: FileJob,
) {
  const { path, old_text, new_text } = step;
  const apply = () => patchExecutionFile(cwd, path, old_text, new_text, signal);
  if (!save) return apply();
  const content = (await readProjectText(cwd, path)).replace(old_text, () => new_text);
  return verifiedWrite(cwd, { path, content }, signal, beginStep(save, jobId, first, "file"), apply);
}

/** 唯一原文匹配才提交，文件大小沿用 64 KiB；不承诺外部进程的原子 CAS。 */
export async function patchExecutionFile(cwd: string, path: string, old_text: string, new_text: string, signal: AbortSignal): Promise<{ changed: boolean; bytes: number }> {
  signal.throwIfAborted();
  if (!old_text || [old_text, new_text].some((s) => typeof s !== "string" || Buffer.byteLength(s) > 65536)) throw new Error("精确修改文本无效或超过上限");
  const native = nativeResearchFiles();
  if (native) {
    if (process.env.YUNFENG_RESEARCH_NATIVE !== "3") throw new Error("精确修改需要新版 Rust 宿主");
    const result = await native.patch(cwd, path, old_text, new_text); signal.throwIfAborted(); return result;
  }
  return toolArbiter.run({ tool: "modify", resources: toolResources(cwd, [path], true), signal, bytes: Buffer.byteLength(new_text) }, async () => {
    const target = await projectPath(cwd, path);
    const info = await stat(target);
    if (!info.isFile() || info.size > 65536) throw new Error("修改对象必须是有界普通文件");
    const content = await readFile(target, "utf8");
    if (Buffer.byteLength(content) > 65536 || content.indexOf(old_text) < 0 || content.indexOf(old_text) !== content.lastIndexOf(old_text)) throw new Error("原文匹配冲突，请重新读取");
    const updated = content.replace(old_text, () => new_text);
    if (Buffer.byteLength(updated) > 65536) throw new Error("修改结果超过上限");
    if (await readFile(target, "utf8") !== content) throw new Error("文件已变化，请重新读取");
    await writeNodeFile(cwd, path, updated, signal);
    return { changed: content !== updated, bytes: Buffer.byteLength(updated) };
  });
}
