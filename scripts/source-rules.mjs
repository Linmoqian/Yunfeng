// 复用 Server 的 TypeScript 编译器，按语法节点识别类型逃逸与依赖越界。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createRequire } from 'node:module';

const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');

function dependency(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) return node.arguments[0];
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal;
}

/** 返回带位置的违规项。不同种类的违规不能通过删除其他问题抵消。 */
export function inspectSource(file, text) {
  if (!text || file.endsWith('.rs')) return [];
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const shared = /^(?:packages\/(?:ui|design-tokens)|app\/(?:desktop|mobile)\/src\/(?:components\/common|shared))\//.test(file);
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
    const specifier = shared && dependency(node);
    if (specifier && ts.isStringLiteralLike(specifier) && /(^|\/)features(\/|$)/.test(specifier.text)) {
      report(specifier.getStart(tree), 'dependency:' + specifier.text, '公共层不得依赖 features，请由业务层传入数据或回调。');
    }
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      report(node.getStart(tree), 'any', '请指定领域类型，外部输入用 unknown 并校验。');
    }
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
