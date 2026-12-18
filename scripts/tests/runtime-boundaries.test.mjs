// 在隔离 Git 仓库中验证运行时依赖门禁使用的基准和工作区视图。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict';
import test from 'node:test';
import { project } from './quality-project.mjs';

const runtime = 'server/src/runtime/';

test('运行时不能反向依赖 Web 界面和 Tauri 客户端', t => {
  const repo = project(t);
  repo.commit();
  repo.write(runtime + 'domain/plan.ts', [
    'export { Page } from "../../../../yunfeng/web/src/Page.js";',
    'void import("@tauri-apps/api/core");',
  ].join('\n'));
  const result = repo.check();
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /plan\.ts:1.*yunfeng\/web/);
  assert.match(result.output, /plan\.ts:2.*@tauri-apps/);
  repo.write(runtime + 'domain/plan.ts', 'const label = "@tauri-apps/api"; // import "yunfeng-web";');
  assert.equal(repo.check().status, 0);
});

test('运行时隔离驱动和模型 SDK，允许存储与模型适配器各自的依赖', t => {
  const repo = project(t);
  repo.commit();
  const db = 'import store = require("node:sqlite");';
  const model = 'type Agent = import("@earendil-works/pi-coding-agent").Agent;';
  repo.write(runtime + 'adapters/pi.ts', model);
  repo.write(runtime + 'storage/store.ts', db);
  repo.write(runtime + 'domain/run.ts', db + '\n' + model);
  const result = repo.check();
  assert.match(result.output, /run\.ts:1.*node:sqlite/);
  assert.match(result.output, /run\.ts:2.*pi-coding-agent/);
  assert.doesNotMatch(result.output, /adapters|storage/);
  repo.write(runtime + 'domain/run.ts', 'import type { Agent } from "./contracts.js";');
  assert.equal(repo.check().status, 0);
});

test('留存旧越界依赖但拦截新增对象，暂存视图不读取工作树或迁移前的豁免', t => {
  const repo = project(t);
  const legacy = runtime + 'legacy.ts';
  const db = 'const db = require("better-sqlite3");';
  repo.write(legacy, 'import "yunfeng-web";');
  repo.write(runtime + 'storage/db.ts', db);
  const base = repo.commit();
  repo.write(legacy, '// moved\nimport "yunfeng-web";');
  assert.equal(repo.check().status, 0);
  repo.write(legacy, 'const input = require("yunfeng-desktop");');
  repo.stage(legacy);
  repo.move(runtime + 'storage/db.ts', runtime + 'db.ts');
  repo.write(legacy, 'export {};');
  repo.write(runtime + 'db.ts', 'export {};');
  const staged = repo.check('--staged');
  assert.match(staged.output, /legacy\.ts:1.*yunfeng-desktop/);
  assert.match(staged.output, /runtime\/db\.ts:1.*better-sqlite3/);
  assert.equal(repo.check(base).status, 0);
});

test('运行时间接依赖通过业务层形成新环时给出闭合链，旧环与无关环不阻断', t => {
  const repo = project(t);
  repo.write(runtime + 'run.ts', 'import "../task/dispatch.js";');
  repo.write('server/src/task/dispatch.ts', 'export * from "./shared.js";');
  repo.write('server/src/task/shared.ts', 'export {};');
  repo.write(runtime + 'legacy.ts', 'import "./legacy.js";');
  const base = repo.commit();
  repo.write(runtime + 'legacy.ts', 'import "./legacy.js"; // existing');
  repo.write('server/src/task/other.ts', 'import "./other.js";');
  assert.equal(repo.check(base).status, 0);
  repo.write('server/src/task/shared.ts', 'void import("../runtime/run.js");');
  repo.commit();
  const bad = repo.check(base);
  assert.equal(bad.status, 1, bad.output);
  assert.match(bad.output, /shared\.ts:1.*循环依赖.*shared\.ts.*run\.ts.*dispatch\.ts.*shared\.ts/);
  assert.doesNotMatch(bad.output, /legacy\.ts|other\.ts/);
});

test('环检查按工作树与暂存内容解析省略扩展名、目录入口和 ESM 源文件', t => {
  const repo = project(t);
  repo.write(runtime + 'flow.mts', 'export {};');
  repo.write(runtime + 'steps/index.ts', 'export * from "../flow.mjs";');
  repo.commit();
  repo.write(runtime + 'flow.mts', 'import "./steps";');
  repo.stage(runtime + 'flow.mts');
  repo.write(runtime + 'steps/index.ts', 'export {};');
  const staged = repo.check('--staged');
  assert.match(staged.output, /flow\.mts:1.*循环依赖.*index\.ts/);
  assert.equal(repo.check().status, 0);
  repo.write(runtime + 'steps/index.ts', 'export * from "./new";');
  repo.write(runtime + 'steps/new.ts', 'import "../flow.mjs";');
  assert.match(repo.check().output, /new\.ts:1.*循环依赖/);
});

test('单纯迁移旧环不算新增，迁移后再引入另一条回路仍须拦截', t => {
  const repo = project(t);
  repo.write(runtime + 'init.ts', 'import "./store.js";');
  repo.write(runtime + 'store.ts', 'import "./init.js";\nexport const active = true;\n');
  repo.write(runtime + 'audit.ts', 'import "./init.js";');
  repo.commit();
  repo.move(runtime + 'store.ts', runtime + 'record.ts');
  repo.write(runtime + 'init.ts', 'import "./record.js";');
  assert.equal(repo.check().status, 0);
  repo.write(runtime + 'record.ts', 'import "./init.js";\nexport const active = true;\nimport "./audit.js";');
  const failed = repo.check();
  assert.match(failed.output, /record\.ts:3.*循环依赖.*audit\.ts/);
  assert.doesNotMatch(failed.output, /init\.ts:1.*循环依赖/);
});
