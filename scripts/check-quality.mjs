// 比较 Git 基线与工作树，报告新引入的代码质量问题。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { complexityFailures } from './complexity.mjs';
import { runtimeCycles, runtimeFailures } from './runtime-boundaries.mjs';
import { inspectSource } from './source-rules.mjs';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function source(file) {
  return /\.(?:[cm]?[jt]sx?|rs)$/.test(file)
    && !/(?:^|\/)(?:vendor|generated|node_modules|dist|target|build|coverage|\.agents)\//.test(file)
    && !/\.(?:d\.[cm]?ts|generated\.[jt]sx?)$/.test(file);
}

function lines(text) {
  return text ? text.replace(/\n$/, '').split('\n').length : 0;
}

const staged = process.argv[2] === '--staged';
const revision = staged ? 'HEAD' : (process.argv[2] ?? 'HEAD');
const base = git('rev-parse', '--verify', '--end-of-options', revision + '^{tree}').trim();
const previous = new Set(git('ls-tree', '-rz', '--name-only', base).split('\0'));
// 以 Git 识别的原路径比较迁移文件。新增文件、复制和从忽略目录移入的文件仍按新增检查。
const changes = git('diff', ...(staged ? ['--cached'] : []), '--find-renames', '--diff-filter=ADMRT',
  '--name-status', '-z', base, '--').split('\0');
const files = new Map();
const current = new Set(previous);
for (let i = 0; changes[i];) {
  const status = changes[i++];
  const original = changes[i++];
  current.delete(original);
  if (status === 'D') continue;
  const file = status.startsWith('R') ? changes[i++] : original;
  if (source(file)) files.set(file, original);
}
if (!staged) {
  for (const file of git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(source)) {
    files.set(file, file);
  }
}
const failures = [];
const modified = new Map();
const readCurrent = file => staged ? git('show', ':' + file) : readFileSync(file, 'utf8');
for (const [file, original] of files) {
  if (!staged && !lstatSync(file).isFile()) continue;
  const before = previous.has(original) && source(original) ? git('show', base + ':' + original) : '';
  const after = readCurrent(file);
  current.add(file);
  if (file.startsWith('server/src/')) modified.set(file, { original, before, after });
  failures.push(...complexityFailures(file, before, after));
  failures.push(...runtimeFailures(file, original, before, after));
  const limit = Math.max(400, lines(before));
  if (lines(after) > limit) failures.push(`${file} 共有 ${lines(after)} 行，当前上限 ${limit} 行。请按职责拆分模块。`);
  const budget = new Map();
  for (const { rule, size } of inspectSource(original, before)) {
    if (!budget.has(rule)) budget.set(rule, []);
    budget.get(rule).push(size);
  }
  for (const { rule, size, line, message } of inspectSource(file, after)) {
    const limits = budget.get(rule) ?? [];
    const index = limits.sort((a, b) => a - b).findIndex(limit => limit >= size);
    if (index < 0) failures.push(`${file}:${line} ${message}`);
    else limits.splice(index, 1);
  }
}
failures.push(...runtimeCycles(modified, previous, current, readCurrent));
for (const message of failures) console.error(message);
console.log(`检查 ${files.size} 个变更文件，发现 ${failures.length} 个新增问题`);
if (failures.length) process.exitCode = 1;
