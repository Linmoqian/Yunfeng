// 在独立 Git 仓库中从命令行验证质量门禁和存量基线。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../check-quality.mjs', import.meta.url));

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'yunfeng-quality-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  return {
    write(file, text) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), text);
    },
    move(from, to) { git('mv', from, to); },
    stage(file) { git('add', '--', file); },
    commit() {
      git('add', '--', '.');
      git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture', '--allow-empty');
      return git('rev-parse', 'HEAD').toString().trim();
    },
    check(...args) {
      const result = spawnSync(process.execPath, [gate, ...args], { cwd, encoding: 'utf8' });
      return { status: result.status, output: result.stdout + result.stderr };
    },
  };
}

test('阻止新增超长文件和旧文件膨胀，允许逐步拆分', t => {
  const repo = project(t);
  const lines = n => 'work();\n'.repeat(n);
  repo.write('server/src/old.ts', lines(450));
  const base = repo.commit();
  repo.write('server/src/old.ts', lines(451));
  repo.write('yunfeng/desktop/src-tauri/src/main.rs', lines(401));
  repo.commit();
  const failed = repo.check(base);
  assert.equal(failed.status, 1);
  assert.match(failed.output, /old\.ts.*451.*450/);
  assert.match(failed.output, /main\.rs.*401.*400/);
  repo.write('server/src/old.ts', lines(449));
  repo.write('yunfeng/desktop/src-tauri/src/main.rs', lines(400));
  assert.equal(repo.check(base).status, 0);
});

test('检查未跟踪的类型逃逸，忽略注释、普通字符串和未增加的存量问题', t => {
  const repo = project(t);
  repo.write('server/src/old.ts', 'type Legacy = any;');
  repo.commit();
  repo.write('server/src/old.ts', 'type Legacy = any; // old');
  repo.write('server/src/new.ts', 'const x: any = 0;\n// @ts-ignore\nx();\n');
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /new\.ts:1.*unknown/);
  assert.match(failed.output, /new\.ts:2.*@ts-ignore/);
  repo.write('server/src/new.ts', 'const x: unknown = "any"; // any\nconst s = "// @ts-ignore";');
  assert.equal(repo.check().status, 0);
});

test('公共层禁止通过相对路径、别名或动态导入依赖业务功能', t => {
  const repo = project(t);
  repo.commit();
  const shared = 'yunfeng/web/src/components/common/Item.tsx';
  repo.write(shared, 'export { Panel } from "../../features/workbench";');
  repo.write('yunfeng/moblie/src/shared/item.ts', 'void import("@/features/home");');
  repo.write('packages/ui/src/Item.ts', 'import "../../../yunfeng/web/src/features/home";');
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /common\/Item\.tsx:1.*features/);
  assert.match(failed.output, /shared\/item\.ts:1.*features/);
  assert.match(failed.output, /ui\/src\/Item\.ts:1.*features/);
  repo.write(shared, 'export { Item } from "@yunfeng/ui";');
  repo.write('yunfeng/moblie/src/shared/item.ts', 'import "./icons";');
  repo.write('packages/ui/src/Item.ts', 'import "./styles.css";');
  repo.write('yunfeng/web/src/features/workbench.ts', 'import "../components/common/Item";');
  assert.equal(repo.check().status, 0);
});

test('拦截文件内的超长函数，合并前已超长的函数也不能扩张', t => {
  const repo = project(t);
  const body = n => 'export function run() {\n' + '  work();\n'.repeat(n - 2) + '}\n';
  repo.write('server/src/old.ts', body(120));
  repo.commit();
  repo.write('server/src/old.ts', body(121));
  repo.write('server/src/new.ts', body(101));
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /old\.ts:1.*121/);
  assert.match(failed.output, /new\.ts:1.*101/);
  repo.write('server/src/old.ts', body(119));
  repo.write('server/src/new.ts', body(100));
  assert.equal(repo.check().status, 0);
});

test('提交前只检查暂存内容，工作树修复未暂存时仍拦截错误版本', t => {
  const repo = project(t);
  repo.commit();
  repo.write('src/entry.ts', 'const data: any = input;');
  repo.stage('src/entry.ts');
  repo.write('src/entry.ts', 'const data: unknown = input;');
  assert.match(repo.check('--staged').output, /entry\.ts:1.*unknown/);
  repo.stage('src/entry.ts');
  repo.write('src/unrelated.ts', 'const data: any = input;');
  assert.equal(repo.check('--staged').status, 0);
});

test('重命名保留原文件基线，同时拦截迁移时新增的超限', t => {
  const repo = project(t);
  const lines = n => 'work();\n'.repeat(n);
  repo.write('old.ts', lines(410));
  repo.commit();
  repo.move('old.ts', 'new.ts');
  assert.equal(repo.check('--staged').status, 0);
  repo.write('new.ts', lines(411));
  repo.stage('new.ts');
  assert.match(repo.check('--staged').output, /new\.ts.*411.*410/);
});
