// 为质量命令准备隔离的 Git 项目，分别控制基准、索引和工作树。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../check-quality.mjs', import.meta.url));

/** 建立隔离仓库并通过实际质量脚本读取退出码与输出。 */
export function project(t) {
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
