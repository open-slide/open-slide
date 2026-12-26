import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type File,
  type JSXElement,
  type JSXFragment,
  type Node,
  VISITOR_KEYS,
} from '@babel/types';
import chalk from 'chalk';
import { tryParse } from '../editing/babel-walk.ts';
import { SLIDE_ID_RE } from '../editing/slide-ops.ts';
import { loadUserConfig } from '../vite/open-slide-plugin.ts';
import { glyph } from './ui.ts';

export type SlideProblem = { file: string; line?: number; message: string };

const ENTRY_NAMES = ['index.tsx', 'index.jsx', 'index.ts', 'index.js'];
const PAGE_ALIGNED = ['notes', 'durations'] as const;
const ALLOWED_PACKAGES = ['react', '@open-slide/core'];
const VIEWPORT_UNIT_RE = /(?<![\w.#-])\d*\.?\d+(rem|vw|vh|vmin|vmax)\b/;
const SCRIPT_FILE_RE = /\.(md|mdx|txt)$/i;

function unwrap(node: Node | null | undefined): Node | null {
  let inner = node ?? null;
  while (inner && (inner.type === 'TSAsExpression' || inner.type === 'TSSatisfiesExpression')) {
    inner = inner.expression;
  }
  return inner;
}

function findStepsOutsideSteps(ast: File): JSXElement[] {
  const found: JSXElement[] = [];
  const visit = (node: Node, parent: JSXElement | JSXFragment | null) => {
    let enclosing = parent;
    if (node.type === 'JSXElement') {
      const name = node.openingElement.name;
      const parentName = parent?.type === 'JSXElement' ? parent.openingElement.name : null;
      const insideSteps = parentName?.type === 'JSXIdentifier' && parentName.name === 'Steps';
      if (name.type === 'JSXIdentifier' && name.name === 'Step' && parent && !insideSteps) {
        found.push(node);
      }
      enclosing = node;
    } else if (node.type === 'JSXFragment') {
      enclosing = node;
    }
    for (const key of VISITOR_KEYS[node.type] ?? []) {
      const child = (node as unknown as Record<string, Node | Node[] | null>)[key];
      if (Array.isArray(child)) {
        for (const item of child) if (item) visit(item, enclosing);
      } else if (child) {
        visit(child, enclosing);
      }
    }
  };
  visit(ast.program, null);
  return found;
}

function isAllowedImport(spec: string): boolean {
  if (spec.startsWith('.') || spec.startsWith('@assets/')) return true;
  return ALLOWED_PACKAGES.some((name) => spec === name || spec.startsWith(`${name}/`));
}

export function checkSlideSource(
  file: string,
  source: string,
  themeIds?: string[],
): SlideProblem[] {
  const ast = tryParse(source);
  if (!ast) return [{ file, message: 'does not parse as TypeScript + JSX.' }];
  const problems: SlideProblem[] = [];
  const add = (node: Node | null, message: string) =>
    problems.push({ file, line: node?.loc?.start.line, message });

  const exported = new Map<string, Node | null>();
  let pages: Node | null | undefined;
  let hasDefault = false;

  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      const spec = node.source.value;
      if (!isAllowedImport(spec)) {
        add(
          node,
          `imports "${spec}". A slide may import only react, @open-slide/core, its own files, and @assets/…; adding a package breaks decks for everyone who opens them.`,
        );
      }
    } else if (node.type === 'ExportDefaultDeclaration') {
      hasDefault = true;
      pages = unwrap(node.declaration as Node);
      if (pages?.type === 'Identifier') {
        const name = pages.name;
        const decl = ast.program.body
          .flatMap((n) => (n.type === 'VariableDeclaration' ? n.declarations : []))
          .find((d) => d.id.type === 'Identifier' && d.id.name === name);
        if (decl) pages = unwrap(decl.init);
      }
    } else if (
      node.type === 'ExportNamedDeclaration' &&
      node.declaration?.type === 'VariableDeclaration'
    ) {
      for (const decl of node.declaration.declarations) {
        if (decl.id.type === 'Identifier') exported.set(decl.id.name, unwrap(decl.init));
      }
    }
  }

  const importsStep = ast.program.body.some(
    (node) =>
      node.type === 'ImportDeclaration' &&
      node.source.value === '@open-slide/core' &&
      node.specifiers.some((spec) => spec.local.name === 'Step'),
  );
  if (importsStep) {
    for (const step of findStepsOutsideSteps(ast)) {
      add(
        step,
        '`<Step>` is not a direct child of `<Steps>`, so it renders already revealed and never waits for a click. Move the wrapper element inside the `<Step>`.',
      );
    }
  }

  let pageCount: number | null = null;
  if (!hasDefault) {
    add(
      null,
      'has no default export. Export the pages: `export default [Cover, Agenda] satisfies Page[]`.',
    );
  } else if (pages?.type !== 'ArrayExpression') {
    add(
      pages ?? null,
      'default export must be an array literal of page components. The editor reads and rewrites it in place.',
    );
  } else if (pages.elements.length === 0) {
    add(pages, 'default export is an empty array. A deck needs at least one page.');
  } else {
    pageCount = pages.elements.length;
  }

  for (const name of PAGE_ALIGNED) {
    const value = exported.get(name);
    if (value === undefined) continue;
    if (value?.type !== 'ArrayExpression') {
      add(
        value,
        `\`${name}\` must be an array literal with one entry per page, in page order. Use undefined for a page with none.`,
      );
    } else if (pageCount !== null && value.elements.length > pageCount) {
      add(
        value,
        `\`${name}\` has ${value.elements.length} entries but the deck has ${pageCount} pages. Entries pair with pages by index, so the extras are never shown.`,
      );
    }
  }

  const meta = exported.get('meta');
  if (meta?.type === 'ObjectExpression') {
    for (const prop of meta.properties) {
      if (prop.type !== 'ObjectProperty' || prop.key.type !== 'Identifier') continue;
      const value = unwrap(prop.value as Node);
      if (prop.key.name === 'title' && value?.type === 'StringLiteral' && !value.value.trim()) {
        add(prop, '`meta.title` is empty. It names the deck on the home page.');
      }
      if (prop.key.name === 'theme' && themeIds) {
        if (value?.type !== 'StringLiteral') {
          add(prop, '`meta.theme` must be a string literal. It is read without running the file.');
        } else if (!themeIds.includes(value.value)) {
          const known = themeIds.length > 0 ? themeIds.join(', ') : 'none yet';
          add(prop, `\`meta.theme\` is "${value.value}" but themes/ has: ${known}.`);
        }
      }
      if (prop.key.name === 'createdAt') {
        if (value?.type !== 'StringLiteral' || Number.isNaN(Date.parse(value.value))) {
          add(
            prop,
            '`meta.createdAt` must be an ISO date string literal, e.g. "2026-01-31T09:00:00.000Z".',
          );
        }
      }
    }
  }

  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const unit = lines[i].match(VIEWPORT_UNIT_RE);
    if (unit && /['"`]/.test(lines[i]) && !/^\s*(\/\/|\*)/.test(lines[i])) {
      problems.push({
        file,
        line: i + 1,
        message: `uses \`${unit[1]}\`. Pages are a fixed 1920×1080 canvas that is scaled as a whole, so size everything in px.`,
      });
    }
  }
  return problems;
}

export function checkSlideDir(id: string, entries: string[]): SlideProblem[] {
  const problems: SlideProblem[] = [];
  if (!SLIDE_ID_RE.test(id)) {
    problems.push({
      file: id,
      message:
        'is not a valid slide id. Use letters, digits, - and _ only; the folder name is the URL.',
    });
  }
  if (!ENTRY_NAMES.some((name) => entries.includes(name))) {
    problems.push({ file: id, message: 'has no index.tsx, so the deck is never listed.' });
  }
  for (const name of entries) {
    if (SCRIPT_FILE_RE.test(name)) {
      problems.push({
        file: `${id}/${name}`,
        message:
          'looks like a script or notes file. Speaker notes belong in `export const notes` in index.tsx, where the presenter view shows them.',
      });
    }
  }
  return problems;
}

export async function checkProject(cwd: string): Promise<SlideProblem[]> {
  const config = await loadUserConfig(cwd);
  const slidesRoot = path.resolve(cwd, config.slidesDir ?? 'slides');
  const themesRoot = path.resolve(cwd, config.themesDir ?? 'themes');
  if (!existsSync(slidesRoot)) {
    return [{ file: path.relative(cwd, slidesRoot), message: 'does not exist.' }];
  }
  const themeIds = existsSync(themesRoot)
    ? (await fs.readdir(themesRoot))
        .filter((name) => name.endsWith('.md'))
        .map((name) => name.slice(0, -3))
    : [];
  const problems: SlideProblem[] = [];
  const dirs = (await fs.readdir(slidesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  for (const id of dirs) {
    const dir = path.join(slidesRoot, id);
    const entries = await fs.readdir(dir);
    const rel = (name: string) => path.relative(cwd, path.join(dir, name));
    for (const problem of checkSlideDir(id, entries)) {
      problems.push({ ...problem, file: path.relative(cwd, path.join(slidesRoot, problem.file)) });
    }
    const entry = ENTRY_NAMES.find((name) => entries.includes(name));
    if (!entry) continue;
    const source = await fs.readFile(path.join(dir, entry), 'utf8');
    problems.push(...checkSlideSource(rel(entry), source, themeIds));
  }
  return problems;
}

export async function check(): Promise<void> {
  const problems = await checkProject(process.cwd());
  if (problems.length === 0) {
    process.stdout.write(`${chalk.green('✓')} slides follow the file contract\n`);
    return;
  }
  for (const problem of problems) {
    const where = problem.line ? `${problem.file}:${problem.line}` : problem.file;
    process.stderr.write(`${chalk.red(glyph.cross)} ${chalk.bold(where)} ${problem.message}\n`);
  }
  process.stderr.write(
    `\n${problems.length} problem${problems.length === 1 ? '' : 's'} found by open-slide check.\n`,
  );
  process.exitCode = 1;
}
