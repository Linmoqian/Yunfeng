// 复用 Server 的 TypeScript 编译器与轻量 Rust 词法扫描，识别类型逃逸、禁用依赖、反向依赖和生产 panic。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createRequire } from 'node:module';

const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');

const BANNED_IMPORTS = [
  [/^@ant-design\/icons(?:\/|$)/, '图标请使用 lucide-react，不要引入 @ant-design/icons。'],
  [/^tailwindcss(?:\/|$)/, '桌面端样式请使用 Ant Design Design Token + CSS Modules，不要引入 tailwindcss。'],
  [/^redux-(?:saga|observable)(?:\/|$)/, '跨组件工作流状态请使用 @reduxjs/toolkit，不要引入 redux-saga 或 redux-observable。'],
  [/^(?:@playwright\/test|playwright)(?:\/|$)/, '前端测试请使用 vitest、@testing-library/react 与 jsdom，不要引入 playwright。'],
];

function dependency(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) return node.arguments[0];
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal;
}

function preserveLines(segment) {
  return segment.replace(/[^\n]/g, ' ');
}

/** 剥离 Rust 注释、字符串和 #[cfg(test)] 代码块，保持行号不变。 */
function stripRustNonProd(source) {
  const clean = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|r(#*)"[\s\S]*?"\1|"(?:\\.|[^"\\])*"/g, preserveLines);
  const chars = [...clean];
  for (const match of clean.matchAll(/#\[\s*cfg\s*\(\s*test\s*\)\s*\]/g)) {
    let i = match.index + match[0].length;
    while (i < chars.length && chars[i] !== '{' && chars[i] !== ';') i++;
    if (chars[i] !== '{') continue;
    let depth = 0;
    for (; i < chars.length; i++) {
      if (chars[i] === '{') depth++;
      else if (chars[i] === '}') depth--;
      if (chars[i] !== '\n') chars[i] = ' ';
      if (depth === 0) break;
    }
  }
  return chars.join('');
}

function inspectRust(file, text) {
  if (/(?:^|\/)tests\/|_test\.rs$/.test(file)) return [];
  const prod = stripRustNonProd(text);
  const issues = [];
  let line = 1;
  let last = 0;
  for (const match of prod.matchAll(/(?:\.\s*(unwrap|expect)\s*\(|(panic!)\s*\()/g)) {
    for (let i = last; i < match.index; i++) if (prod[i] === '\n') line++;
    last = match.index;
    const token = match[1] ? `.${match[1]}()` : 'panic!()';
    issues.push({ rule: 'rust:' + token, size: 1, line, message: `生产路径请返回 Result 并用 ? 处理错误，不要新增 ${token}。` });
  }
  return issues;
}

function checkImport(specifier, shared, sharedPackage, report) {
  const pos = specifier.getStart();
  const target = specifier.text;
  for (const [pattern, message] of BANNED_IMPORTS) {
    if (pattern.test(target)) report(pos, 'banned:' + target, message);
  }
  if (shared && /(^|\/)features(\/|$)/.test(target)) {
    report(pos, 'dependency:' + target, '公共层不得依赖 features，请由业务层传入数据或回调。');
  }
  if (sharedPackage && /(^|\/)(?:yunfeng|server)(\/|$)/.test(target)) {
    report(pos, 'package-boundary:' + target, '共享基础包不得反向依赖客户端或服务端模块，请由业务层传入数据或回调。');
  }
}

function checkFrontendNode(node, tree, file, report) {
  if (!/^(?:yunfeng\/(?:web|moblie)\/src|packages\/ui\/src)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    && !file.endsWith('/theme/ThemeProvider.tsx')
    && /^(?:window\.)?document\.documentElement\.(?:dataset\.theme|style\.colorScheme)$/.test(node.left.getText(tree))) {
    report(node.left.getStart(tree), 'theme-write', '请通过 useThemeMode() 读取或切换主题，不要直接改写全局主题属性。');
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && /^(?:window|globalThis)$/.test(node.expression.expression.getText(tree))
    && /^(?:alert|confirm|prompt)$/.test(node.expression.name.text)) {
    report(node.getStart(tree), 'native-dialog', `请使用 Ant Design App.useApp() 的 modal/message，不要调用原生 ${node.expression.name.text} 弹窗。`);
  }
  if (ts.isJsxAttribute(node) && node.name.getText(tree) === 'dangerouslySetInnerHTML') {
    report(node.getStart(tree), 'raw-html', '不要使用 dangerouslySetInnerHTML，请改用安全组件或 ReactMarkdown 渲染。');
  }
}

/** 返回带位置的违规项。不同种类的违规不能通过删除其他问题抵消。 */
export function inspectSource(file, text) {
  if (!text) return [];
  if (file.endsWith('.rs')) return inspectRust(file, text);
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const sharedPackage = /^packages\/(?:ui|design-tokens)\//.test(file);
  const shared = sharedPackage || /^yunfeng\/(?:web|moblie)\/src\/(?:components\/common|shared)\//.test(file);
  const issues = [];
  const seen = new Set();
  function report(position, rule, message, size = 1) {
    const id = rule + ':' + position;
    if (seen.has(id)) return;
    seen.add(id);
    issues.push({ rule, message, size, line: tree.getLineAndCharacterOfPosition(position).line + 1 });
  }
  function visit(node) {
    if (ts.isFunctionLike(node) && node.body && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) {
      const start = node.getStart(tree);
      const span = tree.getLineAndCharacterOfPosition(node.end).line - tree.getLineAndCharacterOfPosition(start).line + 1;
      if (span > 100) {
        const name = node.name?.getText(tree) ?? node.parent.name?.getText(tree) ?? '<anonymous>';
        report(start, 'function:' + name, `函数 ${name} 共 ${span} 行，请按职责拆分到 100 行以内。`, span);
      }
    }
    const specifier = dependency(node);
    if (specifier && ts.isStringLiteralLike(specifier)) checkImport(specifier, shared, sharedPackage, report);
    checkFrontendNode(node, tree, file, report);
    if (node.kind === ts.SyntaxKind.AnyKeyword) report(node.getStart(tree), 'any', '请指定领域类型，外部输入用 unknown 并校验。');
    if (ts.isAsExpression(node) && ts.isAsExpression(node.expression)
      && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword) {
      report(node.getStart(tree), 'cast', '请用类型守卫代替双重断言。');
    }
    for (const { pos, end } of ts.getLeadingCommentRanges(text, node.pos) ?? []) {
      const directive = /^\/[/*]+\s*(@ts-ignore|@ts-nocheck)\b/.exec(text.slice(pos, end));
      if (directive) report(pos, directive[1], `请修复类型错误，移除 ${directive[1]}。`);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return issues;
}
