// Neus — backup word scalar fields have operational meaning. A string "false" in
// enabled or a source toggle is truthy in JavaScript and silently re-enables collection;
// a non-object verdict falls back to "open" in the UI, erasing the restored inquiry state.

import { describe, it, expect } from 'vitest';
import { extractConst, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const { validWord } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('optNum'), extractConst('validWord')].join('\n'),
  ['validWord']);

const baseWord = () => ({
  id: 'w1', term: 'rust', normalized: 'rust', lang: 'en', note: '',
  sources: { wikipedia: true, news: false }, enabled: true,
  createdAt: 1, reviewedAt: 2, lastCollectedAt: 3, lastFetched: 4,
  priorBelief: 'curious', verdict: { status: 'open', note: '' }, verdictAt: 5,
  verdictHistory: [], falsifier: '', questions: [], questionHistory: [], wiki: null, lastErrors: null,
});

describe('backup word scalar shape', () => {
  it('accepts an exporter-shaped word byte-identically', () => {
    const w = baseWord();
    const before = structuredClone(w);
    expect(validWord(w)).toBe(true);
    expect(w).toEqual(before);
  });

  it.each([
    ['enabled is string false', 'enabled', 'false'],
    ['enabled is a number', 'enabled', 1],
    ['lang is a number', 'lang', 42],
    ['priorBelief is an object', 'priorBelief', {}],
    ['reviewedAt is a string', 'reviewedAt', 'yesterday'],
    ['lastCollectedAt is Infinity', 'lastCollectedAt', Infinity],
    ['lastFetched is a numeric string', 'lastFetched', '5'],
    ['verdictAt is an object', 'verdictAt', {}],
  ])('rejects a backup when %s', (_label, key, value) => {
    const w = baseWord();
    w[key] = value;
    expect(validWord(w)).toBe(false);
  });

  it.each([
    ['wikipedia', 'false'],
    ['news', 1],
    ['github', {}],
  ])('rejects a non-boolean sources.%s toggle', (key, value) => {
    const w = baseWord();
    w.sources[key] = value;
    expect(validWord(w)).toBe(false);
  });

  it('the rejected string toggle is truthy and therefore re-enables collection', () => {
    expect(Boolean('false')).toBe(true);
    const w = baseWord();
    w.sources.wikipedia = 'false';
    expect(validWord(w)).toBe(false);
  });

  it.each([
    ['a string', 'answered'],
    ['a number', 1],
    ['an array', []],
  ])('rejects verdict given as %s', (_label, verdict) => {
    const w = baseWord();
    w.verdict = verdict;
    expect(validWord(w)).toBe(false);
  });

  it.each([
    ['status is a number', 'status', 1],
    ['note is an object', 'note', {}],
  ])('rejects a verdict whose %s', (_label, key, value) => {
    const w = baseWord();
    w.verdict[key] = value;
    expect(validWord(w)).toBe(false);
  });

  it('keeps legacy omissions and explicit null timestamps valid', () => {
    expect(validWord({ id: 'old', term: 'old', normalized: 'old' })).toBe(true);
    const w = baseWord();
    w.reviewedAt = null;
    w.lastCollectedAt = null;
    w.verdictAt = null;
    expect(validWord(w)).toBe(true);
  });

  it('runs the real validation before the atomic restore write', () => {
    const validateAt = html.indexOf('backup has malformed words');
    const writeAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });
});
