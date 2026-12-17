// 按函数比较手写脚本的控制流复杂度，保留独立的存量上限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createRequire } from 'node:module';

const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');

const control = new Set([
  ts.SyntaxKind.IfStatement, ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForOfStatement, ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.SwitchStatement, ts.SyntaxKind.CatchClause, ts.SyntaxKind.ConditionalExpression,
]);

const logical = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

function branch(node) {
  if (ts.isBinaryExpression(node)) return logical.has(node.operatorToken.kind);
  return ts.isCaseClause(node) || (control.has(node.kind) && !ts.isSwitchStatement(node));
}

function localName(node, tree) {
  const parent = node.parent;
  if (ts.isCallExpression(parent)) {
    const callee = parent.expression;
    const label = ts.isPropertyAccessExpression(callee) ? callee.name.getText(tree) : callee.getText(tree);
    return label + '[' + parent.arguments.indexOf(node) + ']';
  }
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  return node.name?.getText(tree) ?? parent.name?.getText(tree) ?? '<anonymous>';
}

function containerName(node, tree) {
  if (!ts.isClassLike(node) && !ts.isObjectLiteralExpression(node)) return '';
  const name = node.name?.getText(tree) ?? node.parent.name?.getText(tree) ?? '<object>';
  return name + '.';
}

function nestedDepth(node, depth) {
  if (!control.has(node.kind)) return depth;
  const sameLevel = ts.isIfStatement(node) && ts.isIfStatement(node.parent) && node.parent.elseStatement === node;
  return sameLevel ? depth : depth + 1;
}

// 使用包含作用域的名称与同名出现次序，行号变化不重置存量。
function functions(file, text) {
  const metrics = new Map();
  const occurrences = new Map();
  if (!text || file.endsWith('.rs') || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) return metrics;
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node, owner, depth = 0, scope = '') {
    scope += containerName(node, tree);
    if (ts.isFunctionLike(node) && node.body) {
      const name = scope + localName(node, tree);
      const occurrence = (occurrences.get(name) ?? 0) + 1;
      occurrences.set(name, occurrence);
      const key = name + '#' + occurrence;
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      depth = 0;
      owner = { name, line, paths: 1, nesting: 0 };
      metrics.set(key, owner);
      scope = key + '.';
    }
    if (owner) {
      if (branch(node)) owner.paths++;
      depth = nestedDepth(node, depth);
      owner.nesting = Math.max(depth, owner.nesting);
    }
    ts.forEachChild(node, child => visit(child, owner, depth, scope));
  }
  visit(tree);
  return metrics;
}

/** 函数的复杂度不能超过固定上限或该函数本身已有的较高值。 */
export function complexityFailures(file, before, after) {
  const original = functions(file, before);
  const failures = [];
  for (const [key, metric] of functions(file, after)) {
    for (const [field, name, limit] of [['paths', '圈复杂度', 10], ['nesting', '嵌套深度', 3]]) {
      const old = original.get(key)?.[field];
      if (metric[field] > Math.max(limit, old ?? 0)) {
        failures.push(`${file}:${metric.line} ${metric.name} ${name} ${old ?? '新增'} → ${metric[field]}，上限 ${limit}。`);
      }
    }
  }
  return failures;
}
