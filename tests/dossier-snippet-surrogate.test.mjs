// Neus — dossier export must not split a surrogate pair in item snippets.
//
// The dossier rendering cap is intentionally still 200 UTF-16 code units. When unit
// 200 falls between a high and low surrogate, raw slice(0, 200) writes the isolated
// high surrogate into exported Markdown. These tests exercise the real WordExporter
// extracted from index.html, not a mirrored copy.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction } from './helpers/from-source.mjs';

const REAL_TABLES = ['PRIOR_BELIEF_DEFS', 'VERDICT_DEFS'].map(extractConst).join('\n');

function makeExporter() {
  const code = `
    const currentLang = 'en';
    const toast = () => {};
    const downloadFile = () => {};
    const wordSlug = (t) => String(t).toLowerCase();
    const localDateKey = () => '2026-08-25';
    const cognitiveShift = () => ({ prior: 'curious', now: 'open', moved: false });
    const WORD_FEEDS = {};
    const escapeHtml = (x) => String(x);
    const yamlScalar = (x) => JSON.stringify(String(x ?? ''));
    const isoDate = () => '2026-08-25';
    const verdictOf = (w) => w?.verdict?.status || 'open';
    const priorBeliefOf = () => 'curious';
    const verdictStale = () => 0;
    const newSinceReview = () => [];
    const mdLink = (t) => String(t ?? '');
    const mdImgLink = (t) => String(t ?? '');
    const questionHits = () => [];
    const falsifierHits = () => [];
    const signalGaps = () => ({ active: [], silent: [], errored: [] });
    const socraticPrompts = () => [];
    const tierBreakdown = () => [];
    const relatedWords = () => [];
    const renderView = async () => {};
    const renderWordList = async () => {};
    const refreshCounts = async () => {};
    const confirmAsync = async () => true;
    const wordFromImport = (d) => d?.word ?? null;
    const withHashGate = (h, fn) => fn();
    const FTSIndex = { add: () => {}, addWord: () => {} };
    const uuid = () => 'id';
${extractFunction('capUtf16Units')}
${REAL_TABLES}
${extractConst('WordExporter')}
    return WordExporter;
  `;
  // eslint-disable-next-line no-new-func -- deliberate: exercise the REAL object
  return new Function('Store', code)({});
}

const word = {
  id: 'w1', term: 'boundary', normalized: 'boundary', lang: 'en',
  questions: [], verdict: { status: 'open', note: '' }, verdictHistory: [],
  questionHistory: [], sources: {}, wiki: null, falsifier: '', note: '',
};

const eventWithSnippet = (snippet) => ({
  id: 'e1', timestamp: 1, publishedAt: 1, url: 'https://example.test/a',
  content: { title: 'item', snippet },
  source: { id: 's', name: 'source', url: 'https://example.test' },
  meta: { autoTags: ['word:boundary'], userTags: [], score: 50 },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

const snippetLine = (snippet) => makeExporter()
  .toDossier(word, [eventWithSnippet(snippet)])
  .split('\n')
  .find(line => line.startsWith('  - '));

describe('dossier snippet truncation surrogate safety', () => {
  it('drops the isolated high surrogate when unit 200 splits an emoji', () => {
    const out = snippetLine('a'.repeat(199) + '😀' + 'tail');
    expect(out).toBe('  - ' + 'a'.repeat(199));
    expect(out.isWellFormed()).toBe(true);
  });

  it('keeps a complete pair that ends exactly at the 200-unit boundary', () => {
    const out = snippetLine('a'.repeat(198) + '😀' + 'tail');
    expect(out).toBe('  - ' + 'a'.repeat(198) + '😀');
    expect(out.isWellFormed()).toBe(true);
  });

  it('still truncates ordinary 201-unit input to 200 units', () => {
    const out = snippetLine('x'.repeat(201));
    expect(out).toBe('  - ' + 'x'.repeat(200));
    expect(out.isWellFormed()).toBe(true);
  });

  it('leaves ordinary short text byte-identical', () => {
    const out = snippetLine('short 😀 text');
    expect(out).toBe('  - short 😀 text');
    expect(out.isWellFormed()).toBe(true);
  });
});
