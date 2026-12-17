// 用户服务显式选择的现有单个项目文本文件，绑定原件与待合并内容的两个摘要。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface TeamTarget {
  identity?: string;
  path: string;
  baseSha256: string;
  resultSha256: string;
}

function component(name: string) {
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,95}$/u.test(name) || /[. ]$/.test(name)) return false;
  return !/^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}

function targetPath(path: unknown): path is string {
  if (typeof path !== "string" || path.length > 240 || !/\.(txt|md|csv)$/i.test(path)) return false;
  return path.split("/").every(component);
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function parseTarget(input: unknown): TeamTarget | undefined {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 3) return;
  const { path, baseSha256, resultSha256 } = input as Record<string, unknown>;
  if (!targetPath(path) || !digest(baseSha256) || !digest(resultSha256) || baseSha256 === resultSha256) return;
  return { path, baseSha256, resultSha256 };
}

function unsafe(): never { throw new Error("目标文件或授权基线不匹配"); }

function checkedFile(path: string, links = 1n) {
  const entry = lstatSync(path, { bigint: true });
  if (!entry.isFile() || entry.nlink !== links || entry.size > 65536n) unsafe();
  if (process.platform !== "win32" && (entry.mode & 0o111n)) unsafe();
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (opened.dev !== entry.dev || opened.ino !== entry.ino || opened.nlink !== links) unsafe();
    const bytes = readFileSync(fd);
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const key = [entry.dev, entry.ino, entry.birthtimeNs].join(":");
    const identity = createHash("sha256").update(key).digest("hex");
    return { identity, hash: createHash("sha256").update(bytes).digest("hex"), mode: Number(entry.mode & 0o777n) };
  } finally {
    closeSync(fd);
  }
}

function original(cwd: string, target: TeamTarget) {
  if (!targetPath(target.path) || /^[\\/]{2}/.test(cwd)) unsafe();
  const path = join(cwd, target.path);
  if (realpathSync.native(path) !== path) unsafe();
  const file = checkedFile(path);
  if (file.hash !== target.baseSha256 || (target.identity && target.identity !== file.identity)) unsafe();
  return { path, mode: file.mode, identity: file.identity };
}

export function bindOriginal(cwd: string, target: TeamTarget) {
  try { target.identity = original(cwd, target).identity; return true; }
  catch { return false; }
}

function cleanup(dir: string) {
  // 只移除本次已确认的副本，恢复失败时原件留在同目录，不递归删除。
  try { unlinkSync(join(dir, "copy")); } catch { /* 未完成的准备 */ }
  try { rmdirSync(dir); } catch { /* 原件仍在，交由本机核对 */ }
}

function work(cwd: string, target: TeamTarget, token: string) {
  if (!target.identity || !targetPath(target.path) || !/^[0-9A-F]{32}$/.test(token)) unsafe();
  const path = join(cwd, target.path), parent = dirname(path);
  if (realpathSync.native(parent) !== parent) unsafe();
  const dir = join(parent, ".yunfeng-merge-" + token);
  const entry = lstatSync(dir, { throwIfNoEntry: false });
  if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) unsafe();
  return { dir, path, before: join(dir, "original"), copy: join(dir, "copy") };
}

/** 只在任务接收回执已落盘后清理自己的暂存项。 */
export function finishCopy(cwd: string, target: TeamTarget, token: string) {
  const { dir, before } = work(cwd, target, token);
  if (lstatSync(before, { throwIfNoEntry: false })) {
    const backup = checkedFile(before);
    if (backup.identity !== target.identity || backup.hash !== target.baseSha256) unsafe();
    unlinkSync(before);
  }
  cleanup(dir);
}

export class MergeUnconfirmed extends Error {}

type Stage = ReturnType<typeof work>;
function prepare(stage: Stage, cwd: string, target: TeamTarget, content: string) {
  const { path, dir, before, copy } = stage;
  if (lstatSync(before, { throwIfNoEntry: false })) return;
  const { mode } = original(cwd, target);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(copy, { throwIfNoEntry: false })) {
    writeFileSync(copy, content, { flag: "wx", mode, flush: true });
  }
  if (checkedFile(copy).hash !== target.resultSha256) unsafe();
  // 先确认该卷支持建立排他链接，失败时绝不移动原件。
  const probe = join(dir, "probe");
  linkSync(copy, probe);
  unlinkSync(probe);
  original(cwd, target);
  renameSync(path, before);
}

function publish(stage: Stage, target: TeamTarget, expires: number) {
  const { path, before, copy } = stage;
  const backup = checkedFile(before);
  if (backup.hash !== target.baseSha256 || backup.identity !== target.identity) unsafe();
  if (!lstatSync(path, { throwIfNoEntry: false })) {
    if (checkedFile(copy).hash !== target.resultSha256 || expires <= Date.now()) unsafe();
    // 只在原位置仍空闲时安装。硬中断后若已有同一副本，只核验，不重写。
    linkSync(copy, path);
  }
  const result = checkedFile(path, 2n);
  if (result.hash !== target.resultSha256 || result.identity !== checkedFile(copy, 2n).identity) unsafe();
}

export function installCopy(cwd: string, target: TeamTarget, content: string, expires: number, token: string) {
  const stage = work(cwd, target, token);
  try {
    prepare(stage, cwd, target, content);
    publish(stage, target, expires);
  } catch (error) {
    if (lstatSync(stage.before, { throwIfNoEntry: false })) throw new MergeUnconfirmed();
    cleanup(stage.dir);
    throw error;
  }
}
