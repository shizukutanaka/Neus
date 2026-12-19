// Neus — Qiita JSON feed parse: per-item robustness (real source, via from-source extraction)
//
// The Qiita response is third-party-shaped data (the same premise engagementScore was
// hardened under). Before this fix, ONE malformed item failed the whole page:
//   [null]                       -> TypeError (reading 'title')
//   tags: 'Rust' / {} / 3        -> TypeError ((it.tags||[]).map is not a function)
//   rendered_body: 123 / ['x']   -> TypeError ((...).replace is not a function)
//   [good, null]                 -> threw; the GOOD item was lost too
// fetchFeed converts a throw into {error:'parse'}, so the word's Qiita source silently
// contributed 0 items on every collect while the bad item stayed in the response window.
// RSSPoller.parseFeed already follows "skip malformed item, keep the rest"; the JSON
// parser now does the same. Malformed JSON itself still throws (the collector's 'parse'
// signal depends on it), and a valid-but-non-array body still yields [].

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate } from './helpers/from-source.mjs';

const CONFIG = evaluate(extractConst('CONFIG'), ['CONFIG']).CONFIG;
const fns = evaluate(
  [extractFunction('normalizeUrl'), extractFunction('capUtf16Units'), extractFunction('capTitle'), extractFunction('sanePublishedAt'), extractFunction('engagementScore')].join('\n'),
  ['normalizeUrl', 'capUtf16Units', 'capTitle', 'sanePublishedAt', 'engagementScore'], { CONFIG });
const RSSPoller = evaluate(extractConst('RSSPoller'), ['RSSPoller'], { CONFIG, ...fns }).RSSPoller;
const normalizeSlugInput = evaluate(extractConst('normalizeSlugInput'), ['normalizeSlugInput']).normalizeSlugInput;
const WORD_FEEDS = evaluate(extractConst('WORD_FEEDS'), ['WORD_FEEDS'],
  { ...fns, RSSPoller, normalizeSlugInput }).WORD_FEEDS;
const parse = WORD_FEEDS.qiita.parse;

const good = (over = {}) => ({
  title: 'Rust入門', url: 'https://qiita.com/a/items/1',
  rendered_body: '<p>Rust is <b>great</b>.</p>', body: '# md',
  created_at: '2026-01-02T03:04:05+09:00', user: { id: 'alice' },
  tags: [{ name: 'Rust' }], likes_count: 9, ...over,
});
const parseArr = (arr) => parse(JSON.stringify(arr));

describe('Qiita parse — malformed items are skipped, the rest survive', () => {
  it('skips a null element and keeps the valid items around it', () => {
    const out = parseArr([good(), null, good({ title: 'Second', url: 'https://qiita.com/a/items/2' })]);
    expect(out.map(r => r.title)).toEqual(['Rust入門', 'Second']);
  });

  it('skips an item whose tags is not an array (string / object / number)', () => {
    for (const tags of ['Rust', { name: 'Rust' }, 3]) {
      const out = parseArr([good({ tags }), good({ title: 'Kept' })]);
      expect(out.map(r => r.title), `tags=${JSON.stringify(tags)}`).toEqual(['Kept']);
    }
  });

  it('skips an item whose body fields are not strings', () => {
    for (const over of [{ rendered_body: 123 }, { rendered_body: ['x'] }, { rendered_body: '', body: {} }]) {
      const out = parseArr([good(over), good({ title: 'Kept' })]);
      expect(out.map(r => r.title), `over=${JSON.stringify(over)}`).toEqual(['Kept']);
    }
  });

  it('skips primitive elements instead of turning them into phantom untitled items', () => {
    expect(() => parseArr([42, 'hello', good()])).not.toThrow();
    const out = parseArr([42, 'hello', good()]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('Rust入門');
  });

  it.each([
    ['a number title', { title: 42 }],
    ['an object title', { title: { text: 'crafted' } }],
    ['a missing title', { title: undefined }],
    ['a number url', { url: 42 }],
    ['an object url', { url: { href: 'https://evil.test/' } }],
    ['a missing url', { url: undefined }],
  ])('skips an item with %s rather than coercing it into an event', (_label, over) => {
    const out = parseArr([good(over), good({ title: 'Kept' })]);
    expect(out.map(r => r.title)).toEqual(['Kept']);
  });

  it('drops a non-string author id instead of writing type-confused text downstream', () => {
    const [r] = parseArr([good({ user: { id: 42 } })]);
    expect(r.author).toBe('');
  });
});

describe('Qiita parse — contracts that must not change', () => {
  it('still throws on malformed JSON so the collector records a parse error', () => {
    expect(() => parse('not json')).toThrow();
  });

  it('returns no items for a valid-but-non-array body', () => {
    expect(parse('{"message":"rate limit"}')).toEqual([]);
    expect(parse('null')).toEqual([]);
    expect(parse('[]')).toEqual([]);
  });

  it('converts a valid item exactly as before (title cap, summary, tags, score, date)', () => {
    const [r] = parseArr([good()]);
    expect(r.title).toBe('Rust入門');
    expect(r.link).toBe('https://qiita.com/a/items/1');
    expect(r.summary).toBe('Rust is great.');
    expect(r.author).toBe('alice');
    expect(r.tags).toEqual(['Rust']);
    expect(r.score).toBe(fns.engagementScore(9));
    expect(r.publishedAt).toBe(Date.parse('2026-01-02T03:04:05+09:00'));
    const [capped] = parseArr([good({ title: 'x'.repeat(CONFIG.titleMaxChars + 50) })]);
    expect(capped.title).toHaveLength(CONFIG.titleMaxChars);
  });
});
