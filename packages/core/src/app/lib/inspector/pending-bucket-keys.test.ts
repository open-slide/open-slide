import { describe, expect, it } from 'vitest';
import {
  followBucketKey,
  recordBucketMove,
  relocationDecision,
  resolveBucketKey,
} from './pending-bucket-keys.ts';

describe('relocationDecision', () => {
  it('keeps the bucket on its current key when the destination is occupied', () => {
    expect(relocationDecision('pages.tsx:12:4', '12:4', true)).toBe('stay');
  });

  it('moves the bucket when the destination key is free', () => {
    expect(relocationDecision('pages.tsx:12:4', '12:4', false)).toBe('move');
  });

  it('updates in place when the key does not change', () => {
    expect(relocationDecision('pages.tsx:12:4', 'pages.tsx:12:4', false)).toBe('update');
  });
});

describe('followBucketKey', () => {
  it('finds the bucket after replay relocates it to another file', () => {
    const aliases = new Map<string, string>();
    recordBucketMove(aliases, 'pages.tsx:12:4', '12:4');
    expect(followBucketKey(aliases, 'pages.tsx:12:4')).toBe('12:4');
  });

  it('follows a chain of relocations', () => {
    const aliases = new Map<string, string>();
    recordBucketMove(aliases, 'pages.tsx:12:4', '12:4');
    recordBucketMove(aliases, '12:4', 'components/Card.tsx:3:4');
    expect(followBucketKey(aliases, 'pages.tsx:12:4')).toBe('components/Card.tsx:3:4');
  });
});

describe('resolveBucketKey', () => {
  it('keeps a fresh source hit on the current loc even when an alias exists', () => {
    const aliases = new Map<string, string>();
    recordBucketMove(aliases, 'pages.tsx:12:4', '12:4');
    expect(resolveBucketKey(aliases, 'pages.tsx:12:4', false)).toBe('pages.tsx:12:4');
  });

  it('lets history follow the alias when the original loc is vacant', () => {
    const aliases = new Map<string, string>();
    recordBucketMove(aliases, 'pages.tsx:12:4', '12:4');
    expect(resolveBucketKey(aliases, 'pages.tsx:12:4', true, false)).toBe('12:4');
  });

  it('does not send history into the alias when a new bucket occupies the original loc', () => {
    const aliases = new Map<string, string>();
    recordBucketMove(aliases, 'pages.tsx:12:4', '12:4');
    expect(resolveBucketKey(aliases, 'pages.tsx:12:4', true, true)).toBe('pages.tsx:12:4');
  });
});
