// Neus — wiki data crosses two boundaries: the Wikipedia JSON response and backup
// restore. Both must produce the same string/number shape because the word view
// calls wiki.title.trim() and dossier export treats extract as Markdown text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const CONFIG = evaluate(extractConst('CONFIG'), ['CONFIG']).CONFIG;
const { validWord } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('optNum'), extractConst('validWord')].join('\n'),
  ['validWord']);
const { WordCollector } = evaluate(extractConst('WordCollector'), ['WordCollector'], { CONFIG });

const baseWord = () => ({
  id: 'w1', term: 'rust', normalized: 'rust', lang: 'en', note: '',
  sources: { wikipedia: true }, enabled: true, createdAt: 1, reviewedAt: 1,
  verdict: { status: 'open', note: '' }, falsifier: '', questions: [],
  questionHistory: [], verdictHistory: [], wiki: {
    title: 'Rust', extract: 'A programming language', url: 'https://en.wikipedia.org/wiki/Rust',
    thumbnail: 'https://upload.wikimedia.org/rust.png', fetchedAt: 1,
  }, lastErrors: null,
});

afterEach(() => vi.unstubAllGlobals());

function stubWikiJson(payload) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => payload })));
}

describe('Wikipedia response boundary', () => {
  it('preserves a well-formed summary response byte-identically', async () => {
    stubWikiJson({
      title: 'Rust (programming language)', extract: 'A programming language', type: 'standard',
      content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Rust' } },
      thumbnail: { source: 'https://upload.wikimedia.org/rust.png' },
    });
    await expect(WordCollector.fetchWiki({ term: 'rust', lang: 'en' })).resolves.toEqual({
      title: 'Rust (programming language)', extract: 'A programming language',
      url: 'https://en.wikipedia.org/wiki/Rust', thumbnail: 'https://upload.wikimedia.org/rust.png',
    });
  });

  it.each([
    ['a number', 42],
    ['an object', { text: 'crafted' }],
    ['an array', ['crafted']],
  ])('returns no wiki record when extract is %s', (_label, extract) => {
    stubWikiJson({ title: 'Rust', extract, type: 'standard' });
    return expect(WordCollector.fetchWiki({ term: 'rust', lang: 'en' })).resolves.toBeNull();
  });

  it('falls back to the search term and empty optional URLs when their types are wrong', async () => {
    stubWikiJson({
      title: 42, extract: 'A programming language', type: 'standard',
      content_urls: { desktop: { page: 42 } }, thumbnail: { source: {} },
    });
    await expect(WordCollector.fetchWiki({ term: 'rust', lang: 'en' })).resolves.toEqual({
      title: 'rust', extract: 'A programming language', url: '', thumbnail: '',
    });
  });
});

describe('backup word wiki boundary', () => {
  it('accepts a well-formed wiki object byte-identically', () => {
    const w = baseWord();
    const before = structuredClone(w.wiki);
    expect(validWord(w)).toBe(true);
    expect(w.wiki).toEqual(before);
  });

  it.each([
    ['title is a number', 'title', 42],
    ['extract is an object', 'extract', { text: 'crafted' }],
    ['url is a number', 'url', 42],
    ['thumbnail is an object', 'thumbnail', {}],
    ['fetchedAt is Infinity', 'fetchedAt', Infinity],
    ['fetchedAt is a string', 'fetchedAt', 'yesterday'],
  ])('rejects a backup when wiki.%s', (_label, key, value) => {
    const w = baseWord();
    w.wiki[key] = value;
    expect(validWord(w)).toBe(false);
  });

  it('the rejected title shape is the one the word view trims', () => {
    const title = 42;
    expect(() => title.trim()).toThrow(TypeError);
    const w = baseWord();
    w.wiki.title = title;
    expect(validWord(w)).toBe(false);
  });

  it('still sanitizes unsafe string URLs instead of rejecting the whole word', () => {
    const w = baseWord();
    w.wiki.url = 'javascript:alert(1)';
    w.wiki.thumbnail = 'javascript:alert(1)';
    expect(validWord(w)).toBe(true);
    expect(w.wiki.url).toBe('#');
    expect(w.wiki.thumbnail).toBe('#');
  });

  it('keeps accepting older words with no wiki object or with partial wiki data', () => {
    expect(validWord({ id: 'old', term: 'old', normalized: 'old' })).toBe(true);
    const partial = baseWord();
    partial.wiki = { extract: 'definition only' };
    expect(validWord(partial)).toBe(true);
  });
});

describe('restore wiring', () => {
  it('runs the real wiki validation before Store.replaceAll', () => {
    const validateAt = html.indexOf('backup has malformed words');
    const writeAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });
});
