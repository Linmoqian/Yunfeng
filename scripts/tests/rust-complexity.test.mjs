// 在隔离的零依赖 crate 中从 CI 命令核对真实 Clippy 诊断和退出码。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../rust-complexity.mjs', import.meta.url));

function fixture(t, known = {}, prior) {
  const cwd = mkdtempSync(join(tmpdir(), 'yunfeng-clippy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'scripts'));
  const baseline = join(cwd, 'scripts/rust-complexity-baseline.json');
  const revision = [];
  if (prior) {
    execFileSync('git', ['init', '-q'], { cwd });
    writeFileSync(baseline, JSON.stringify({ '.': prior }));
    execFileSync('git', ['add', '--', baseline], { cwd });
    revision.push(execFileSync('git', ['write-tree'], { cwd, encoding: 'utf8' }).trim());
  }
  writeFileSync(baseline, JSON.stringify({ '.': known }));
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'Cargo.toml'), '[package]\nname = "probe"\nversion = "0.1.0"\nedition = "2021"\n');
  writeFileSync(join(cwd, 'src/lib.rs'), '');
  execFileSync('cargo', ['+1.95.0', 'generate-lockfile', '--offline'], { cwd });
  const env = { ...process.env, CARGO_TARGET_DIR: join(cwd, 'target') };
  return source => {
    writeFileSync(join(cwd, 'src/lib.rs'), source);
    const run = spawnSync(process.execPath, [gate, '.', ...revision], { cwd, env, encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  };
}

function paths(count, name = 'dispatch') {
  const steps = Array.from({ length: count }, (_, n) => `  if x == ${n} { f(x); }\n`);
  return `pub fn ${name}(x: u32, f: fn(u32)) {\n${steps.join('')}}\n`;
}

test('Rust 认知复杂度 21 被 CI 拦截，20 保持可用', t => {
  const check = fixture(t);
  const failed = check(paths(20));
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /src\/lib\.rs:1.*dispatch.*认知复杂度.*新增.*21.*20/);
  const accepted = check(paths(19));
  assert.equal(accepted.status, 0, accepted.output);
});

test('既有超限函数移行保持可用，同一函数增加 1 分即失败', t => {
  const check = fixture(t, { 'src/lib.rs:dispatch': 26 });
  const moved = check('\n' + paths(25));
  assert.equal(moved.status, 0, moved.output);
  const worse = check(paths(26));
  assert.equal(worse.status, 1);
  assert.match(worse.output, /src\/lib\.rs:1.*dispatch.*26.*27.*20/);
});

test('同一文件的两个同名函数不能共用一个存量，多个编译目标只报一次', t => {
  const check = fixture(t, { 'src/lib.rs:dispatch': 26 });
  const source = paths(25) + 'pub mod alternate {\n' + paths(25) + '}\n';
  const failed = check(source);
  assert.equal(failed.status, 1, failed.output);
  assert.equal(failed.output.match(/dispatch.*新增.*26.*20/g)?.length, 1, failed.output);
});

test('无效基线不会把任意复杂度变成可通过的存量', t => {
  const check = fixture(t, { 'src/lib.rs:dispatch': '999' });
  const invalid = check(paths(26));
  assert.equal(invalid.status, 1, invalid.output);
  assert.match(invalid.output, /基线.*dispatch/);
});

test('对照 CI 目标版本，不能靠同步调高基线绕过检查', t => {
  const key = 'src/lib.rs:dispatch';
  const check = fixture(t, { [key]: 29 }, { [key]: 26 });
  const raised = check(paths(28));
  assert.equal(raised.status, 1, raised.output);
  assert.match(raised.output, /dispatch.*26.*29/);
});

test('CI 要求随函数简化同步收紧存量，防止下一次提交回涨', t => {
  const key = 'src/lib.rs:dispatch';
  const prior = { [key]: 26 };
  const stale = fixture(t, prior, prior)(paths(20));
  assert.equal(stale.status, 1, stale.output);
  assert.match(stale.output, /dispatch.*26.*21/);
  const lower = fixture(t, { [key]: 21 }, prior)(paths(20));
  assert.equal(lower.status, 0, lower.output);
});

test('已降至上限以内的旧函数不能遗留可复用的豁免', t => {
  const prior = { 'src/lib.rs:dispatch': 26 };
  const stale = fixture(t, prior, prior)(paths(19));
  assert.equal(stale.status, 1, stale.output);
  assert.match(stale.output, /移除.*dispatch/);
  const clean = fixture(t, {}, prior)(paths(19));
  assert.equal(clean.status, 0, clean.output);
});

test('原有常规 Clippy 错误仍会阻断合并并显示原因', t => {
  const failed = fixture(t)('pub fn redundant(x: bool) -> bool { if x { true } else { false } }');
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /needless_bool|needless-bool/);
});
