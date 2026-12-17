// 用 TypeScript 语法树检查新增的 Server 运行时依赖。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createRequire } from 'node:module';
import { posix } from 'node:path';

const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');
const runtime = 'server/src/runtime/';

function specifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) return node.arguments[0];
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal;
  if (ts.isExternalModuleReference(node)) return node.expression;
}

function dependencies(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = new Map();
  function visit(node) {
    const literal = specifier(node);
    if (literal && ts.isStringLiteralLike(literal)) {
      const name = literal.text;
      const id = name.startsWith('.') ? posix.join(posix.dirname(file), name) : name;
      const line = tree.getLineAndCharacterOfPosition(literal.getStart(tree)).line + 1;
      imports.set(id, line);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return imports;
}

function forbidden(file, id) {
  if (/^(?:yunfeng[/-](?:web|desktop|moblie)|@tauri-apps|@yunfeng\/ui|packages\/ui)(?:\/|$)/.test(id)) return '客户端';
  if (/^@(?:earendil-works|mariozechner)\/pi-/.test(id) && !file.startsWith(runtime + 'adapters/')) return '模型 SDK';
  if (/^(?:node:sqlite|sqlite3?|better-sqlite3)(?:\/|$)/.test(id) && !file.startsWith(runtime + 'storage/')) return '数据库驱动';
}

/** 按来源约束依赖方向，保留合法的展示字符串与注释。 */
export function runtimeFailures(file, original, before, after) {
  if (!file.startsWith(runtime)) return [];
  const previous = original.startsWith(runtime) ? dependencies(original, before) : new Map();
  const failures = [];
  for (const [id, line] of dependencies(file, after)) {
    if (previous.has(id) && forbidden(original, id)) continue;
    const rule = forbidden(file, id);
    if (rule) failures.push(`${file}:${line} 运行时此处不得直接依赖${rule} ${id}。`);
  }
  return failures;
}

const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];

function resolveFile(id, files) {
  if (!id.startsWith('server/src/')) return;
  const ext = posix.extname(id);
  if (extensions.includes(ext)) {
    const typed = id.replace(/\.([cm]?)js(x?)$/, '.$1ts$2');
    return [typed, typed + 'x', id].find(file => files.has(file));
  }
  for (const base of [id, id + '/index']) {
    const target = extensions.map(ext => base + ext).find(file => files.has(file));
    if (target) return target;
  }
}

// 只解析新增边可达的本地源码，多个起点复用已解析的依赖。
function graph(modified, files, read) {
  const cache = new Map();
  return file => {
    if (cache.has(file)) return cache.get(file);
    const imports = dependencies(file, modified.get(file)?.after ?? read(file));
    const paths = new Map();
    for (const [id, line] of imports) {
      const target = resolveFile(id, files);
      if (target) paths.set(target, line);
    }
    cache.set(file, paths);
    return paths;
  };
}

function findCycle(from, target, edges) {
  const queue = [[from, target]];
  const seen = new Set();
  for (const path of queue) {
    const last = path.at(-1);
    const relevant = path.some(part => part.startsWith(runtime));
    if (last === from) {
      if (relevant) return path;
      continue;
    }
    const key = relevant + ':' + last;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const next of edges(last).keys()) queue.push([...path, next]);
  }
}

/** 新增依赖若闭合经过运行时的路径，报告源位置和完整调用方向。 */
export function runtimeCycles(modified, base, files, read) {
  if (!modified.size || ![...files].some(file => file.startsWith(runtime))) return [];
  const edges = graph(modified, files, read);
  const failures = [];
  for (const [file, { original, before }] of modified) {
    const previous = new Set([...dependencies(original, before).keys()].map(id => resolveFile(id, base)));
    const entering = file.startsWith(runtime) && !original.startsWith(runtime);
    for (const [target, line] of edges(file)) {
      if (!entering && previous.has(modified.get(target)?.original ?? target)) continue;
      const cycle = findCycle(file, target, edges);
      if (cycle) failures.push(`${file}:${line} 新增运行时循环依赖 ${cycle.join(' → ')}。`);
    }
  }
  return failures;
}
