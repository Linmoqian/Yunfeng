// 桌面测试按实际运行器分组，Node 用 tsx 解析无扩展名引用，Vitest 加载 jsdom。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../app/desktop/', import.meta.url));
const tsx = createRequire(new URL('../server/package.json', import.meta.url)).resolve('tsx/cli');
const vitest = createRequire(join(cwd, 'package.json')).resolve('vitest/package.json');
const nodeTests = [];
const viewTests = [];
for (const path of globSync('tests/**/*.test.{ts,tsx}', { cwd })) {
  const source = readFileSync(join(cwd, path), 'utf8');
  const group = /from\s+['"]node:test['"]/.test(source) ? nodeTests : viewTests;
  group.push(path.replaceAll('\\', '/'));
}

function run(args, files) {
  if (!files.length) throw new Error(`未找到测试，请检查 ${cwd} 下的测试入口`);
  const result = spawnSync(process.execPath, [...args, ...files], { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}
run([tsx, '--test', '--test-concurrency=2'], nodeTests);
run([join(dirname(vitest), 'vitest.mjs'), 'run', '--environment', 'jsdom', '--maxWorkers=2', '--minWorkers=1'], viewTests);
