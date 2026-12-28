import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLISHED = {
  '@open-slide/core': 'packages/core',
  '@open-slide/cli': 'packages/cli',
};

const NOT_SHIPPED = [
  /\.test\.[cm]?[jt]sx?$/,
  /^packages\/[^/]+\/e2e\//,
  /^packages\/[^/]+\/CHANGELOG\.md$/,
  /^packages\/[^/]+\/package\.json$/,
];
const MAX_SUMMARY_LENGTH = 400;

export function parseChangeset(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const bumps = {};
  for (const line of match[1].split(/\r?\n/)) {
    const entry = line.match(/^\s*['"]?([^'":\s]+)['"]?\s*:\s*(\w+)\s*$/);
    if (entry) bumps[entry[1]] = entry[2];
  }
  return { bumps, summary: match[2].trim() };
}

export function lintChangeset(file, text) {
  const parsed = parseChangeset(text);
  if (!parsed) return [`${file}: missing the \`---\` frontmatter block. Run \`pnpm changeset\`.`];
  const errors = [];
  const { bumps, summary } = parsed;
  if (Object.keys(bumps).length === 0) errors.push(`${file}: names no package to bump.`);
  for (const [name, bump] of Object.entries(bumps)) {
    if (!(name in PUBLISHED)) {
      errors.push(
        `${file}: "${name}" is not a published package. Only ${Object.keys(PUBLISHED).join(' and ')} take changesets.`,
      );
    }
    if (!['patch', 'minor', 'major'].includes(bump)) {
      errors.push(`${file}: "${bump}" is not a bump type. Use patch, minor or major.`);
    }
  }
  const lines = summary.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length !== 1) {
    errors.push(
      `${file}: the summary must be one line, found ${lines.length}. Say what changed for a user, in the present tense, with no rationale.`,
    );
  } else {
    if (summary.length > MAX_SUMMARY_LENGTH) {
      errors.push(
        `${file}: the summary is ${summary.length} characters. Keep it under ${MAX_SUMMARY_LENGTH}.`,
      );
    }
    if (/^(this|these)\s+(pr|pull request|change|changes|commit|patch|update)\b/i.test(summary)) {
      errors.push(
        `${file}: start with the verb, not "${summary.split(/\s+/).slice(0, 2).join(' ')}…". Example: "Keep inline links clickable in the PPTX export."`,
      );
    }
    if (!/^[A-Z`]/.test(summary)) errors.push(`${file}: start the summary with a capital letter.`);
    if (!/[.!?)`]$/.test(summary)) errors.push(`${file}: end the summary with a period.`);
  }
  return errors;
}

export function checkChange({
  changedFiles,
  changesets,
  versionBumps = [],
  releaseBranch = false,
}) {
  if (releaseBranch) return [];
  const errors = [];
  const bumped = new Set(
    changesets.flatMap((c) => Object.keys(parseChangeset(c.text)?.bumps ?? {})),
  );
  for (const [name, dir] of Object.entries(PUBLISHED)) {
    const shipped = changedFiles.filter(
      (file) => file.startsWith(`${dir}/`) && !NOT_SHIPPED.some((re) => re.test(file)),
    );
    if (shipped.length > 0 && !bumped.has(name)) {
      errors.push(
        `${name} changed (${shipped[0]}${shipped.length > 1 ? ` and ${shipped.length - 1} more` : ''}) but no changeset bumps it. Run \`pnpm changeset\`: patch for fixes and polish, minor for new public API, major for breaking changes.`,
      );
    }
  }
  for (const file of changedFiles) {
    if (/(^|\/)CHANGELOG\.md$/.test(file)) {
      errors.push(
        `${file} is written by \`changeset version\`. Revert the edit and add a changeset.`,
      );
    }
  }
  for (const file of versionBumps) {
    errors.push(
      `${file}: the version is bumped by \`changeset version\`. Revert it and add a changeset.`,
    );
  }
  for (const c of changesets) errors.push(...lintChangeset(c.file, c.text));
  return errors;
}

function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function resolveBase(root) {
  for (const ref of [argument('base'), 'origin/main', 'main'].filter(Boolean)) {
    try {
      return git(root, 'merge-base', 'HEAD', ref);
    } catch {}
  }
  return null;
}

function versionAt(root, base, file) {
  try {
    return JSON.parse(git(root, 'show', `${base}:${file}`)).version;
  } catch {
    return undefined;
  }
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const base = resolveBase(root);
  if (!base) {
    console.error('check-changesets: no main branch to compare against. Pass --base <ref>.');
    process.exit(1);
  }
  const lines = (out) => out.split('\n').filter(Boolean);
  const changedFiles = [
    ...new Set([
      ...lines(git(root, 'diff', '--name-only', base)),
      ...lines(git(root, 'ls-files', '--others', '--exclude-standard')),
    ]),
  ];
  const changesets = changedFiles
    .filter((file) => /^\.changeset\/[^/]+\.md$/.test(file) && !file.endsWith('/README.md'))
    .flatMap((file) => {
      try {
        return [{ file, text: readFileSync(path.join(root, file), 'utf8') }];
      } catch {
        return [];
      }
    });
  const versionBumps = Object.values(PUBLISHED)
    .map((dir) => `${dir}/package.json`)
    .filter((file) => {
      const before = versionAt(root, base, file);
      const after = JSON.parse(readFileSync(path.join(root, file), 'utf8')).version;
      return before !== undefined && before !== after;
    });
  const branch = argument('branch') || git(root, 'rev-parse', '--abbrev-ref', 'HEAD');
  const errors = checkChange({
    changedFiles,
    changesets,
    versionBumps,
    releaseBranch: branch.startsWith('changeset-release/'),
  });
  if (errors.length > 0) {
    console.error('check-changesets:');
    for (const error of errors) console.error(`  ✗ ${error}`);
    process.exit(1);
  }
  console.log(`check-changesets: ${changedFiles.length} changed files, changesets in order.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
