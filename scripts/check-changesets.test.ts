import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkChange, lintChangeset } from './check-changesets.mjs';

const changeset = (pkg: string, bump: string, summary: string) =>
  `---\n'${pkg}': ${bump}\n---\n\n${summary}\n`;
const core = (summary: string) => ({
  file: '.changeset/a.md',
  text: changeset('@open-slide/core', 'patch', summary),
});

describe('checkChange', () => {
  it('asks for a changeset when shipped core or cli files change', () => {
    const errors = checkChange({
      changedFiles: ['packages/core/src/app/lib/sdk.ts', 'packages/cli/template/AGENTS.md'],
      changesets: [],
    });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('@open-slide/core changed');
    expect(errors[1]).toContain('@open-slide/cli changed');
  });

  it('accepts a changeset that bumps the changed package', () => {
    expect(
      checkChange({
        changedFiles: ['packages/core/src/app/lib/sdk.ts', '.changeset/a.md'],
        changesets: [core('Keep inline links clickable in the PPTX export.')],
      }),
    ).toEqual([]);
  });

  it('does not count a changeset for the other package', () => {
    const errors = checkChange({
      changedFiles: ['packages/cli/src/init.ts'],
      changesets: [core('Keep inline links clickable in the PPTX export.')],
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('@open-slide/cli changed');
  });

  it('needs no changeset for apps, root tooling, tests, e2e or dependency bumps', () => {
    expect(
      checkChange({
        changedFiles: [
          'apps/demo/slides/anatomy/index.tsx',
          'apps/web/lib/changelog.ts',
          'biome.json',
          'packages/core/src/app/lib/sdk.test.ts',
          'packages/core/e2e/tests/export.spec.ts',
          'packages/core/package.json',
        ],
        changesets: [],
      }),
    ).toEqual([]);
  });

  it('rejects hand edits to a changelog or a version', () => {
    const errors = checkChange({
      changedFiles: ['packages/core/CHANGELOG.md'],
      changesets: [],
      versionBumps: ['packages/core/package.json'],
    });
    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('changeset version');
  });

  it('lets the release branch bump versions and changelogs', () => {
    expect(
      checkChange({
        changedFiles: ['packages/core/CHANGELOG.md', 'packages/core/src/index.ts'],
        changesets: [],
        versionBumps: ['packages/core/package.json'],
        releaseBranch: true,
      }),
    ).toEqual([]);
  });
});

describe('lintChangeset', () => {
  const lint = (text: string) => lintChangeset('.changeset/a.md', text);

  it('accepts a one-line summary', () => {
    expect(
      lint(changeset('@open-slide/core', 'minor', 'Add a Pause button to the presenter.')),
    ).toEqual([]);
    expect(
      lint(`---\n"@open-slide/cli": patch\n---\n\n\`init\` keeps an existing README.\n`),
    ).toEqual([]);
  });

  it('rejects paragraphs, rationale openers and unfinished sentences', () => {
    expect(lint(core('Add a thing.\n\nIt was needed because of reasons.').text)[0]).toContain(
      'one line',
    );
    expect(lint(core('This PR adds a thing.').text)[0]).toContain('start with the verb');
    expect(lint(core('add a thing.').text)[0]).toContain('capital letter');
    expect(lint(core('Add a thing').text)[0]).toContain('period');
    expect(lint(core(`Add ${'very '.repeat(100)}long thing.`).text)[0]).toContain('characters');
  });

  it('rejects private packages, unknown bumps and missing frontmatter', () => {
    expect(lint(changeset('demo', 'patch', 'Add a deck.'))[0]).toContain('not a published package');
    expect(lint(changeset('@open-slide/core', 'tiny', 'Add a thing.'))[0]).toContain(
      'not a bump type',
    );
    expect(lint('Add a thing.')[0]).toContain('frontmatter');
  });

  it('passes every pending changeset in the repo', () => {
    const dir = path.resolve(import.meta.dirname, '../.changeset');
    const errors = readdirSync(dir)
      .filter((name) => name.endsWith('.md') && name !== 'README.md')
      .flatMap((name) => lintChangeset(name, readFileSync(path.join(dir, name), 'utf8')));
    expect(errors).toEqual([]);
  });
});
