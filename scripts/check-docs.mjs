// 检查项目规则、文档与模块 README 的本地链接，汇总错误而不改写历史原话。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const excluded = new Set(['node_modules', 'target', 'dist', 'build', 'coverage', 'vendor']);
function markdownFiles(directory, readmesOnly = false) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.name.startsWith('.') || excluded.has(entry.name) || entry.isSymbolicLink()) return [];
    if (entry.isDirectory()) return markdownFiles(path, readmesOnly);
    return (readmesOnly ? entry.name === 'README.md' : /\.mdx?$/.test(entry.name)) ? [path] : [];
  });
}

/** 收集项目规则、当前说明与模块 README，跳过第三方技能和构建目录。 */
export function collectDocuments(root) {
  const modules = ['yunfeng', 'site', 'cli', 'packages', 'server', 'gateway', 'team-service', 'hardware-service', 'server-rpc', 'pi-assets'];
  const rules = join(root, '.agents/rules');
  return [...new Set([
    ...markdownFiles(join(root, 'docs')),
    join(rules, 'README.md'),
    ...(existsSync(rules) ? markdownFiles(rules) : []),
    ...modules.filter((name) => existsSync(join(root, name))).flatMap((name) => markdownFiles(join(root, name), true)),
    ...['README.md', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', '.agents/README.md'].map((path) => join(root, path)),
  ])];
}

function checkRules(directory, source) {
  const errors = [];
  const ids = new Set();
  const names = readdirSync(directory).filter(name => name.endsWith('.md') && name !== 'README.md').sort();
  for (const name of names) {
    const id = /^(\d{2})-[a-z][a-z0-9-]*\.md$/.exec(name)?.[1];
    if (!id) errors.push(`规则文件应采用 01-topic.md 格式，发现 ${name}`);
    else if (ids.has(id)) errors.push(`规则编号重复 ${id}，请调整 ${name}`);
    ids.add(id);
  }
  const links = Array.from(source.matchAll(/\]\((?:\.\/)?([\w-]+\.md)\)/g), match => match[1]);
  if (names.join('\n') !== links.join('\n')) errors.push(`规则索引须按文件顺序逐项登记：${names.join('、')}`);
  return errors.map(error => '.agents/rules/README.md: ' + error);
}

/** 返回缺失文档、规则索引问题、非法编码与失效链接，不验证标题锚点或远程地址。 */
export function checkDocuments(root, files) {
  const failures = [];
  for (const file of files) {
    const label = relative(root, file).split(sep).join('/');
    if (!existsSync(file)) { failures.push(`${label}: 文档不存在`); continue; }
    const source = readFileSync(file, 'utf8').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
    if (label === '.agents/rules/README.md') failures.push(...checkRules(dirname(file), source));
    for (const match of source.matchAll(/!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^)]*["'])?\s*\)/g)) {
      const target = (match[1] ?? match[2]).split(/[?#]/)[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
      // 原话不重写；pi/ 是未入库的历史参考检出。
      if (/[/\\]0[1-4]-[^/\\]+\.md$/.test(file) && target.startsWith('../pi/')) continue;
      try {
        if (!existsSync(resolve(dirname(file), decodeURIComponent(target)))) failures.push(`${label}: ${target}`);
      } catch (error) {
        if (!(error instanceof URIError)) throw error;
        failures.push(`${label}: 链接编码无效 ${target}`);
      }
    }
  }
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const files = collectDocuments(root);
  const failures = checkDocuments(root, files);
  if (failures.length) {
    console.error(`[错误] ${failures.length} 个文档问题\n${failures.join('\n')}`);
    process.exitCode = 1;
  } else console.log(`[成功] ${files.length} 份文档的本地链接检查通过`);
}
