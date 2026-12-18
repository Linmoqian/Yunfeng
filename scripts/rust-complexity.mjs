// 在仓库根目录运行固定工具链的 Clippy，按 crate 和函数核验认知复杂度。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const crate = process.argv[2];
const baseline = 'scripts/rust-complexity-baseline.json';
const known = readScores(readFileSync(baseline, 'utf8'));

function compareBaseline(base) {
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('目标版本应为完整 Git 标识');
  if (/^0+$/.test(base)) return;
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  if (!git('ls-tree', '--name-only', base, '--', baseline).trim()) return;
  const prior = readScores(git('show', base + ':' + baseline));
  for (const [key, value] of Object.entries(known)) {
    if (value > (prior[key] ?? 20)) throw new Error(`Rust 基线不可增加 ${key} ${prior[key] ?? '新增'} → ${value}`);
  }
}

if (process.argv[3]) compareBaseline(process.argv[3]);

function readScores(text) {
  const data = JSON.parse(text);
  if (data?.constructor !== Object) throw new Error('Rust 基线应按 crate 分组');
  const scores = Object.hasOwn(data, crate) ? data[crate] : {};
  if (scores?.constructor !== Object) throw new Error('Rust 基线应逐函数记录');
  for (const [key, value] of Object.entries(scores)) {
    if (!Number.isSafeInteger(value) || value <= 20) throw new Error(`Rust 基线无效 ${key}`);
  }
  return scores;
}

const run = spawnSync('cargo', [
  '+1.95.0', 'clippy', '--locked', '--all-targets', '--all-features', '--message-format=json',
  '--', '-D', 'warnings', '--force-warn=clippy::cognitive_complexity',
], {
  cwd: crate, env: { ...process.env, CLIPPY_CONF_DIR: import.meta.dirname },
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'],
});
if (run.error) throw run.error;

function measure({ message, spans }) {
  const span = spans.find(item => item.is_primary);
  const source = span.text[0];
  const name = [...source.text].slice(source.highlight_start - 1, source.highlight_end - 1).join('');
  const score = Number(message.match(/\((\d+)\/20\)/)[1]);
  const file = span.file_name.replaceAll('\\', '/');
  return { file, name, score, line: span.line_start, id: file + ':' + span.byte_start };
}

// 同一声明可同时参与若干二进制和测试目标，取其中最高分。
const results = new Map();
for (const line of run.stdout.split(/\r?\n/).filter(Boolean)) {
  const event = JSON.parse(line);
  if (event.reason !== 'compiler-message') continue;
  if (event.message.code?.code !== 'clippy::cognitive_complexity') {
    if (event.message.rendered) process.stderr.write(event.message.rendered);
    continue;
  }
  const row = measure(event.message);
  if (!results.has(row.id) || results.get(row.id).score < row.score) results.set(row.id, row);
}

for (const { file, name, score, line } of results.values()) {
  const key = file + ':' + name;
  const old = known[key];
  delete known[key];
  if (score === old || (!process.argv[3] && score < old)) continue;
  if (score < old) console.error(`请同步收紧 ${baseline} 中的存量上限。`);
  console.error(`${crate}/${file}:${line} ${name} 认知复杂度 ${old ?? '新增'} → ${score}，上限 20。`);
  process.exitCode = 1;
}
if (run.status !== 0) process.exitCode = 1;
else if (process.argv[3] && Object.keys(known).length) {
  console.error(`请从 ${baseline} 移除已失效的存量 ${Object.keys(known).join('、')}。`);
  process.exitCode = 1;
}
