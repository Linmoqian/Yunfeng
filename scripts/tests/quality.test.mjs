// 在独立 Git 仓库中从命令行验证质量门禁和存量基线。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict';
import test from 'node:test';
import { project } from './quality-project.mjs';

function branches(n, name = 'route') {
  return 'function ' + name + '(n) {\n' + '  if (n) work();\n'.repeat(n) + '}\n';
}

test('短函数按圈复杂度独立限制在 10 以内', t => {
  const repo = project(t);
  repo.commit();
  repo.write('server/src/route.ts', branches(10));
  const failed = repo.check();
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /route\.ts:1.*route.*圈复杂度.*新增.*11.*10/);
  repo.write('server/src/route.ts', branches(9));
  assert.equal(repo.check().status, 0);
});

test('嵌套预算只计控制流，连续 else if 同级，内部回调独立', t => {
  const repo = project(t);
  repo.commit();
  const view = n => 'const render = () => { /* if (x) {} */\n'
    + 'if (a) stop(); else if (b) { while (c) { switch(x) { default: '
    + (n === 4 ? 'return check ? yes : no;' : 'return <A><B><C><D><E>{() => ok ? 1 : 2}</E></D></C></B></A>;')
    + '} } } };';
  repo.write('view.tsx', view(4));
  const bad = repo.check();
  assert.match(bad.output, /view\.tsx:1.*render.*嵌套.*新增.*4.*3/);
  repo.write('view.tsx', view(3));
  assert.equal(repo.check().status, 0);
});

test('按非默认分支、循环、捕获、条件和短路逻辑赋值累计复杂度', t => {
  const repo = project(t);
  repo.commit();
  const body = [
    'a && b; c || d; e ?? f; a &&= b; c ||= d; e ??= f;',
    'ok ? x : y; switch(key) { case 1: break; default: break; }',
    'try { work(); } catch { stop(); }',
    'for (;;) break; while (a) break; do {} while (b); for (a in xs) {} for (b of xs) {}',
  ].join('\n');
  repo.write('choice.cjs', 'function pick() { ' + body + ' if (done) return; }');
  assert.match(repo.check().output, /pick.*圈复杂度.*16.*10/);
  repo.write('choice.cjs', 'function pick() { ' + body.split('\n').slice(0, 3).join('\n') + ' /* if (done) */ }');
  assert.equal(repo.check().status, 0);
});

test('不同类的同名方法和同一调用的两个匿名回调不能交换复杂度基线', t => {
  const repo = project(t);
  const body = n => 'if (v) work();'.repeat(n);
  const source = (a, b) => [
    'class A { run() { ' + body(a) + ' } }',
    'class B { run() { ' + body(b) + ' } }',
    'pair(() => { ' + body(a) + ' }, () => { ' + body(b) + ' });',
  ].join('\n');
  repo.write('legacy.js', source(15, 20));
  repo.commit();
  repo.write('legacy.js', source(16, 17));
  const bad = repo.check();
  assert.match(bad.output, /legacy\.js:1.*A\.run.*16.*17.*10/);
  assert.match(bad.output, /legacy\.js:3.*pair.*16.*17.*10/);
  assert.doesNotMatch(bad.output, /B\.run/);
  repo.write('legacy.js', '// moved\n' + source(15, 16));
  assert.equal(repo.check().status, 0);
});

test('复杂度读取正确的 Git 视图，重命名保留原上限，未跟踪扩展名均受检', t => {
  const repo = project(t);
  const baseFile = 'lib/old.mts';
  const nextFile = 'lib/new.mts';
  repo.write(baseFile, branches(16));
  const base = repo.commit();
  repo.move(baseFile, nextFile);
  repo.write(nextFile, branches(17));
  repo.stage(nextFile);
  repo.write(nextFile, branches(14));
  const extensions = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'cts', 'mts'];
  for (const suffix of extensions) repo.write('extra.' + suffix, branches(15));
  const index = repo.check('--staged');
  assert.match(index.output, /new\.mts:1.*route.*17.*18.*10/);
  assert.doesNotMatch(index.output, /extra/);
  const work = repo.check();
  for (const suffix of extensions) assert.ok(work.output.includes('extra.' + suffix + ':1'), work.output);
  assert.doesNotMatch(work.output, /new\.mts/);
  repo.commit();
  assert.match(repo.check(base).output, /extra\.cts:1.*16.*10/);
  assert.equal(repo.check().status, 0);
});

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

test('拦截禁用前端依赖并提示替代方案', t => {
  const repo = project(t);
  repo.commit();
  repo.write('yunfeng/web/src/bad.tsx', [
    'import { PlusOutlined } from "@ant-design/icons";',
    'import "tailwindcss";',
    'import createSagaMiddleware from "redux-saga";',
    'import { test } from "@playwright/test";',
  ].join('\n'));
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /bad\.tsx:1.*lucide-react/);
  assert.match(failed.output, /bad\.tsx:2.*CSS Modules/);
  assert.match(failed.output, /bad\.tsx:3.*@reduxjs\/toolkit/);
  assert.match(failed.output, /bad\.tsx:4.*vitest/);
  repo.write('yunfeng/web/src/bad.tsx', 'import { Plus } from "lucide-react";\nexport const icon = Plus;\n');
  assert.equal(repo.check().status, 0);
});

test('共享基础包禁止反向依赖客户端或服务端模块', t => {
  const repo = project(t);
  repo.commit();
  repo.write('packages/ui/src/Bad.tsx', 'import { App } from "../../../yunfeng/web/src/App";\nimport { run } from "../../../server/src/index";\n');
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /Bad\.tsx:1.*客户端或服务端/);
  assert.match(failed.output, /Bad\.tsx:2.*客户端或服务端/);
  repo.write('packages/ui/src/Bad.tsx', 'export const ok = true;\n');
  assert.equal(repo.check().status, 0);
});

test('拦截 Rust 生产路径新增 unwrap、expect 与 panic!，放行测试块与存量', t => {
  const repo = project(t);
  repo.write('yunfeng/desktop/src-tauri/src/old.rs', 'pub fn a(v: Option<i32>) -> i32 { v.unwrap() }\n');
  repo.commit();
  repo.write('yunfeng/desktop/src-tauri/src/old.rs', 'pub fn a(v: Option<i32>) -> i32 { v.unwrap() } // legacy\n');
  repo.write('yunfeng/desktop/src-tauri/src/prod.rs', [
    'pub fn ok() -> Result<(), ()> { Ok(()) }',
    'pub fn bad(v: Option<i32>) -> i32 { v.expect("boom") }',
    'pub fn crash() { panic!("fail"); }',
    '#[cfg(test)]',
    'mod tests {',
    '  #[test] fn allow_in_test() { Some(1).unwrap(); panic!("ok"); }',
    '}',
  ].join('\n'));
  repo.write('yunfeng/desktop/src-tauri/tests/integration.rs', 'fn it() { Some(1).unwrap(); }\n');
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /prod\.rs:2.*Result/);
  assert.match(failed.output, /prod\.rs:3.*Result/);
  assert.doesNotMatch(failed.output, /old\.rs/);
  assert.doesNotMatch(failed.output, /integration\.rs/);
  assert.doesNotMatch(failed.output, /prod\.rs:6/);
  repo.write('yunfeng/desktop/src-tauri/src/prod.rs', [
    'pub fn ok(v: Option<i32>) -> Result<i32, ()> { v.ok_or(()) } // .unwrap() in comment',
    'pub const MSG: &str = "do not panic!()";',
    '#[cfg(test)]',
    'mod tests { #[test] fn allow() { Some(1).unwrap(); } }',
  ].join('\n'));
  assert.equal(repo.check().status, 0);
});

test('拦截前端业务代码改写全局主题、调用原生弹窗和注入原始 HTML', t => {
  const repo = project(t);
  repo.commit();
  repo.write('yunfeng/web/src/theme/ThemeProvider.tsx', 'export function apply(m: string) { document.documentElement.dataset.theme = m; }\n');
  repo.write('yunfeng/web/src/features/demo/Bad.tsx', [
    'export function Bad({ confirm }: { confirm: (v: string) => void }) {',
    '  document.documentElement.dataset.theme = "dark";',
    '  document.documentElement.style.colorScheme = "dark";',
    '  if (window.confirm("ok?")) window.alert("hi");',
    '  confirm("local-callback-ok");',
    '  return <div dangerouslySetInnerHTML={{ __html: "<b/>" }} />;',
    '}',
  ].join('\n'));
  const failed = repo.check();
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.output, /ThemeProvider\.tsx/);
  assert.match(failed.output, /Bad\.tsx:2.*useThemeMode/);
  assert.match(failed.output, /Bad\.tsx:3.*useThemeMode/);
  assert.match(failed.output, /Bad\.tsx:4.*App\.useApp/);
  assert.doesNotMatch(failed.output, /Bad\.tsx:5/);
  assert.match(failed.output, /Bad\.tsx:6.*dangerouslySetInnerHTML/);
  repo.write('yunfeng/web/src/features/demo/Bad.tsx', 'export function Bad({ confirm }: { confirm: (v: string) => void }) { confirm("ok"); return <div />; }\n');
  assert.equal(repo.check().status, 0);
});
