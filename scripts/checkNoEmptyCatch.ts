import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSync } from 'rolldown/experimental';

export interface NoEmptyCatchViolation {
  file: string;
  line: number;
  column: number;
  rule: 'no-empty' | 'no-empty-catch-comment' | 'no-empty-promise-catch';
  message: string;
}

interface AstComment {
  start: number;
  end: number;
  value: string;
}

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  body?: unknown;
  callee?: AstNode;
  property?: AstNode;
  computed?: boolean;
  name?: string;
  arguments?: AstNode[];
  [key: string]: unknown;
}

const BARE_IGNORE_COMMENT_RE =
  /^(?:ignore|ignored|noop|no-op|todo|fixme|\.\.\.)?$/i;

const FUNCTION_LIKE_PARENT_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'MethodDefinition',
  'StaticBlock',
]);

const SOURCE_EXTENSIONS_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'data', 'public', '.git']);

function computeLineAndColumn(
  source: string,
  offset: number
): { line: number; column: number } {
  const safeOffset = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < safeOffset; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: safeOffset - lastNewline };
}

function getCommentsInsideSpan(
  comments: readonly AstComment[],
  start: number,
  end: number
): AstComment[] {
  return comments.filter((c) => c.start >= start && c.end <= end);
}

function hasOnlyBareIgnoreComments(comments: readonly AstComment[]): boolean {
  if (comments.length === 0) return false;
  return comments.every((c) => BARE_IGNORE_COMMENT_RE.test(c.value.trim()));
}

function visitAst(
  node: unknown,
  parent: AstNode | null,
  visitor: (node: AstNode, parent: AstNode | null) => void
): void {
  if (!node || typeof node !== 'object') return;
  const astNode = node as AstNode;
  if (typeof astNode.type === 'string') {
    visitor(astNode, parent);
    for (const key of Object.keys(astNode)) {
      const value = astNode[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          visitAst(item, astNode, visitor);
        }
      } else if (value && typeof value === 'object') {
        visitAst(value, astNode, visitor);
      }
    }
  }
}

export function checkNoEmptyCatchInSource(
  filename: string,
  source: string
): NoEmptyCatchViolation[] {
  const parsed = parseSync(filename, source);
  const violations: NoEmptyCatchViolation[] = [];

  if (parsed.errors && parsed.errors.length > 0) {
    violations.push({
      file: filename,
      line: 1,
      column: 1,
      rule: 'no-empty',
      message: `Failed to parse ${filename}: ${parsed.errors[0].message}`,
    });
    return violations;
  }

  const comments = (parsed.comments ?? []) as readonly AstComment[];

  visitAst(parsed.program, null, (node, parent) => {
    // 1. ESLint `no-empty` with `allowEmptyCatch: false` on all non-function BlockStatements
    if (
      node.type === 'BlockStatement' &&
      Array.isArray(node.body) &&
      node.body.length === 0 &&
      typeof node.start === 'number' &&
      typeof node.end === 'number' &&
      parent &&
      !FUNCTION_LIKE_PARENT_TYPES.has(parent.type)
    ) {
      const innerComments = getCommentsInsideSpan(comments, node.start, node.end);
      const loc = computeLineAndColumn(source, node.start);

      if (innerComments.length === 0) {
        violations.push({
          file: filename,
          line: loc.line,
          column: loc.column,
          rule: 'no-empty',
          message:
            parent.type === 'CatchClause'
              ? 'Empty `catch` block is forbidden (`no-empty` with `allowEmptyCatch: false`). Handle, log, or document why the exception is intentionally benign (`// intentional: ...`).'
              : `Empty block statement in ${parent.type} is forbidden (\`no-empty\`).`,
        });
      } else if (
        parent.type === 'CatchClause' &&
        hasOnlyBareIgnoreComments(innerComments)
      ) {
        violations.push({
          file: filename,
          line: loc.line,
          column: loc.column,
          rule: 'no-empty-catch-comment',
          message:
            'Unexplanatory `// ignore` in empty `catch` block. Handle the error or explain why it is benign (e.g. `// intentional: ...`).',
        });
      }
    }

    // 2. Empty Promise `.catch(() => {})` or `.catch(function () {})`
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.property?.type === 'Identifier' &&
      node.callee.property.name === 'catch' &&
      Array.isArray(node.arguments) &&
      node.arguments.length >= 1
    ) {
      const handler = node.arguments[0];
      if (
        handler &&
        (handler.type === 'ArrowFunctionExpression' ||
          handler.type === 'FunctionExpression') &&
        handler.body &&
        typeof handler.body === 'object' &&
        (handler.body as AstNode).type === 'BlockStatement'
      ) {
        const block = handler.body as AstNode;
        if (
          Array.isArray(block.body) &&
          block.body.length === 0 &&
          typeof block.start === 'number' &&
          typeof block.end === 'number'
        ) {
          const innerComments = getCommentsInsideSpan(
            comments,
            block.start,
            block.end
          );
          const loc = computeLineAndColumn(source, block.start);
          if (innerComments.length === 0 || hasOnlyBareIgnoreComments(innerComments)) {
            violations.push({
              file: filename,
              line: loc.line,
              column: loc.column,
              rule: 'no-empty-promise-catch',
              message:
                'Empty `.catch(() => {})` handler is forbidden. Handle, log, or add an explicit `// intentional: ...` comment inside the block.',
            });
          }
        }
      }
    }
  });

  return violations;
}

export function collectTargetSourceFiles(repoRoot: string): string[] {
  const files: string[] = [];
  const rootServer = path.join(repoRoot, 'server.ts');
  if (fs.existsSync(rootServer)) {
    files.push(rootServer);
  }

  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (SOURCE_EXTENSIONS_RE.test(entry.name)) {
        files.push(fullPath);
      }
    }
  };

  walk(path.join(repoRoot, 'src'));
  walk(path.join(repoRoot, 'scripts'));
  files.sort();
  return files;
}

export async function verifyEslintNoEmptyConfig(
  repoRoot: string
): Promise<{ ok: boolean; error?: string }> {
  const configPath = path.join(repoRoot, 'eslint.config.mjs');
  if (!fs.existsSync(configPath)) {
    return {
      ok: false,
      error: 'Missing eslint.config.mjs at repository root.',
    };
  }

  const mod = (await import(pathToFileURL(configPath).href)) as {
    default?: unknown;
  };
  const entries = Array.isArray(mod.default) ? mod.default : [];
  const hasRule = entries.some((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const rules = (entry as { rules?: Record<string, unknown> }).rules;
    const noEmpty = rules?.['no-empty'];
    if (!Array.isArray(noEmpty) || noEmpty.length < 2) return false;
    const [severity, options] = noEmpty;
    return (
      (severity === 'error' || severity === 2) &&
      typeof options === 'object' &&
      options !== null &&
      (options as { allowEmptyCatch?: unknown }).allowEmptyCatch === false
    );
  });

  if (!hasRule) {
    return {
      ok: false,
      error:
        'eslint.config.mjs must configure "no-empty": ["error", { "allowEmptyCatch": false }].',
    };
  }

  return { ok: true };
}

export function scanRepositoryNoEmptyCatch(
  repoRoot: string
): NoEmptyCatchViolation[] {
  const files = collectTargetSourceFiles(repoRoot);
  const violations: NoEmptyCatchViolation[] = [];
  for (const absPath of files) {
    const relPath = path.relative(repoRoot, absPath).split(path.sep).join('/');
    const source = fs.readFileSync(absPath, 'utf8');
    violations.push(...checkNoEmptyCatchInSource(relPath, source));
  }
  return violations;
}

async function main(): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const repoRoot = path.resolve(__dirname, '..');

  const configCheck = await verifyEslintNoEmptyConfig(repoRoot);
  if (!configCheck.ok) {
    console.error(`[no-empty-catch] ${configCheck.error}`);
    process.exit(1);
  }

  const violations = scanRepositoryNoEmptyCatch(repoRoot);
  if (violations.length > 0) {
    console.error(
      `[no-empty-catch] Found ${violations.length} violation(s) of no-empty (allowEmptyCatch: false):`
    );
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}:${v.column} [${v.rule}] ${v.message}`);
    }
    process.exit(1);
  }

  console.log(
    '[no-empty-catch] OK — 0 empty catch blocks or undocumented empty promise catches across server.ts, src/, and scripts/.'
  );
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err: unknown) => {
    console.error('[no-empty-catch] Unexpected error:', err);
    process.exit(1);
  });
}
