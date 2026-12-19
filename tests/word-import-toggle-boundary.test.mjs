// Neus — dossier import is a second ingress for the same word shape. These probes run
// the REAL wordFromImport extracted from index.html: string "false" must not become a
// truthy network-collection toggle, and malformed inquiry state must fall back visibly
// to defaults rather than being stored as type-confused values.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate } from './helpers/from-source.mjs';

const { wordFromImport } = evaluate([
  extractConst('uuid'), extractConst('normalizeTerm'), extractConst('safeHref'),
  extractConst('isObj'), extractConst('optNum'),
  extractFunction('defaultSources'), extractFunction('wordFromImport'),
].join('\n'), ['wordFromImport'], { currentLang: 'en' });

const dossier = (word) => ({ app: 'neus', kind: 'word-dossier', schema: 2, word });

describe('real wordFromImport toggle boundary', () => {
  it('rejects non-boolean source overrides instead of failing open into network egress', () => {
    expect(Boolean('false')).toBe(true);
    expect(wordFromImport(dossier({ term: 'rust', sources: { wikipedia: 'false' } }))).toBeNull();
    expect(wordFromImport(dossier({ term: 'rust', sources: { hatena: 1 } }))).toBeNull();
    const w = wordFromImport(dossier({ term: 'rust', sources: { qiita: true, github: false } }));
    expect(w.sources.qiita).toBe(true);
    expect(w.sources.github).toBe(false);
  });

  it('rejects a non-boolean enabled value instead of guessing its meaning', () => {
    expect(wordFromImport(dossier({ term: 'rust', enabled: 'false' }))).toBeNull();
    expect(wordFromImport(dossier({ term: 'rust', enabled: false })).enabled).toBe(false);
    expect(wordFromImport(dossier({ term: 'rust', enabled: true })).enabled).toBe(true);
  });

  it('keeps a well-formed round trip byte-identical in the fields under test', () => {
    const sources = { wikipedia: false, news: true, reddit: false, hn: false, arxiv: true, qiita: true, zenn: false, hatena: true, github: true };
    const w = wordFromImport(dossier({ term: 'rust', enabled: false, priorBelief: 'skeptical', sources }));
    expect(w.enabled).toBe(false);
    expect(w.priorBelief).toBe('skeptical');
    expect(w.sources).toEqual(sources);
  });

  it('drops malformed priorBelief and wiki.fetchedAt values', () => {
    const w = wordFromImport(dossier({
      term: 'rust', priorBelief: { kind: 'certain' },
      wiki: { title: 'Rust', extract: 'definition', fetchedAt: 'yesterday' },
    }));
    expect(w.priorBelief).toBe('curious');
    expect(w.wiki.fetchedAt).toBeUndefined();
    expect(w.wiki.title).toBe('Rust');
  });
});
