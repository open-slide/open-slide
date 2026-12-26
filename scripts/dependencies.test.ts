import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const RUNTIME_DEPENDENCIES: Record<string, string[]> = {
  'packages/core': [
    '@babel/parser',
    '@babel/types',
    '@base-ui/react',
    '@dnd-kit/core',
    '@dnd-kit/sortable',
    '@dnd-kit/utilities',
    '@fontsource-variable/geist',
    '@tailwindcss/vite',
    '@vitejs/plugin-react',
    'chalk',
    'class-variance-authority',
    'clsx',
    'cmdk',
    'commander',
    'emoji-picker-react',
    'fast-glob',
    'fflate',
    'html-to-image',
    'lucide-react',
    'next-themes',
    'react',
    'react-dom',
    'react-image-crop',
    'react-router-dom',
    'sonner',
    'tailwind-merge',
    'tailwindcss',
    'tw-animate-css',
    'use-sync-external-store',
    'vite',
  ],
  'packages/cli': ['@clack/prompts', 'chalk', 'commander'],
  'packages/cli/template': ['@open-slide/core', 'react', 'react-dom'],
};

it.each(Object.entries(RUNTIME_DEPENDENCIES))(
  '%s installs only reviewed runtime dependencies',
  (dir, reviewed) => {
    const manifest = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, '..', dir, 'package.json'), 'utf8'),
    );
    const installed = Object.keys(manifest.dependencies ?? {}).sort();
    expect(
      installed,
      `${dir}/package.json dependencies changed. Everything listed there is installed by every user, so prefer a few lines of inline code over a new package. If the change is agreed, update RUNTIME_DEPENDENCIES in scripts/dependencies.test.ts in the same PR.`,
    ).toEqual([...reviewed].sort());
  },
);
