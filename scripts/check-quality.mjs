// 比较 Git 基线与工作树，报告新引入的代码质量问题。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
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
const changed = git('diff', ...(staged ? ['--cached'] : []), '--no-renames', '--diff-filter=ACMT', '--name-only', '-z', base, '--');
const untracked = staged ? '' : git('ls-files', '-z', '--others', '--exclude-standard');
const files = new Set((changed + untracked).split('\0').filter(source));
const failures = [];
for (const file of files) {
  if (!staged && !lstatSync(file).isFile()) continue;
  const before = previous.has(file) ? git('show', base + ':' + file) : '';
  const after = staged ? git('show', ':' + file) : readFileSync(file, 'utf8');
  const limit = Math.max(400, lines(before));
  if (lines(after) > limit) failures.push(`${file} 共有 ${lines(after)} 行，当前上限 ${limit} 行。请按职责拆分模块。`);
  const budget = new Map();
  for (const { rule, size } of inspectSource(file, before)) {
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
for (const message of failures) console.error(message);
console.log(`检查 ${files.size} 个变更文件，发现 ${failures.length} 个新增问题`);
if (failures.length) process.exitCode = 1;
