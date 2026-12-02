// Neus — restore must reject malformed interest profiles before replacing data.
// The real validator is extracted from index.html rather than mirrored here.

import { describe, it, expect } from 'vitest';
import { extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const { validInterestProfile } = evaluate(
  [extractFunction('validInterestVocabEntry'), extractFunction('validInterestProfile')].join('\n'),
  ['validInterestProfile']
);

const validProfile = () => ({
  vocab: [
    ['rust', { pos: 3, neg: 0 }],
    ['crypto', { pos: 0, neg: 2 }],
  ],
  updatedAt: 1_700_000_000_000,
});

describe('validInterestProfile — accepted shapes', () => {
  it('accepts the normal saved format', () => {
    expect(validInterestProfile(validProfile())).toBe(true);
  });

  it('accepts an unset profile', () => {
    expect(validInterestProfile(undefined)).toBe(true);
    expect(validInterestProfile(null)).toBe(true);
  });

  it('accepts a profile without optional fields', () => {
    expect(validInterestProfile({})).toBe(true);
    expect(validInterestProfile({ vocab: [] })).toBe(true);
  });
});

describe('validInterestProfile — malformed shapes are rejected whole', () => {
  it('rejects a non-object profile', () => {
    expect(validInterestProfile('bad')).toBe(false);
    expect(validInterestProfile([])).toBe(false);
  });

  it('rejects a string updatedAt', () => {
    expect(validInterestProfile({ ...validProfile(), updatedAt: 'not-a-date' })).toBe(false);
  });

  it('rejects non-finite updatedAt values', () => {
    expect(validInterestProfile({ ...validProfile(), updatedAt: NaN })).toBe(false);
    expect(validInterestProfile({ ...validProfile(), updatedAt: Infinity })).toBe(false);
  });

  it('rejects vocab when it is not an array', () => {
    expect(validInterestProfile({ ...validProfile(), vocab: {} })).toBe(false);
    expect(validInterestProfile({ ...validProfile(), vocab: 'bad' })).toBe(false);
  });

  it('rejects an entry that is not a pair', () => {
    expect(validInterestProfile({ vocab: ['rust'] })).toBe(false);
    expect(validInterestProfile({ vocab: [['rust']] })).toBe(false);
    expect(validInterestProfile({ vocab: [['rust', { pos: 1, neg: 0 }, 'extra']] })).toBe(false);
  });

  it('rejects an entry whose word is not a string', () => {
    expect(validInterestProfile({ vocab: [[42, { pos: 1, neg: 0 }]] })).toBe(false);
  });

  it('rejects non-numeric pos values', () => {
    expect(validInterestProfile({ vocab: [['rust', { pos: {}, neg: 0 }]] })).toBe(false);
    expect(validInterestProfile({ vocab: [['rust', { pos: 'many', neg: 0 }]] })).toBe(false);
    expect(validInterestProfile({ vocab: [['rust', { pos: NaN, neg: 0 }]] })).toBe(false);
  });

  it('rejects an entry whose neg is missing', () => {
    expect(validInterestProfile({ vocab: [['rust', { pos: 1 }]] })).toBe(false);
  });

  it('rejects non-finite neg values', () => {
    expect(validInterestProfile({ vocab: [['rust', { pos: 1, neg: Infinity }]] })).toBe(false);
  });
});

describe('restore wiring — interest profile validation', () => {
  it('validates the setting before replaceAll can write it', () => {
    const guardAt = html.indexOf("!validInterestProfile(dump.settings['interest-profile'])");
    const replaceAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(guardAt).toBeGreaterThan(-1);
    expect(replaceAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(replaceAt);
  });

  it('uses the required bilingual error toast', () => {
    expect(html).toContain("'バックアップの興味プロファイルが不正です':'backup has malformed interest profile'");
  });

  it('refuses the malformed profile wholesale rather than importing parts of it', () => {
    expect(html).toContain("if(dump.settings&&'interest-profile'in dump.settings&&!validInterestProfile(dump.settings['interest-profile'])){");
  });

  it('load sanitises legacy malformed local data before applying decay', () => {
    expect(html).toContain('updatedAt:Number.isFinite(raw.updatedAt)?raw.updatedAt:undefined');
    expect(html).toContain('.filter(validInterestVocabEntry)');
  });
});
