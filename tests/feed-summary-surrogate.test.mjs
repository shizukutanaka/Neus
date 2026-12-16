// Neus — feed-generated summaries must not split a surrogate pair.
//
// RSS and Qiita parse third-party article text into raw.summary, which becomes
// content.snippet and then reaches IndexedDB, FTS, rendering, and exports. The cap is
// intentionally still 500 UTF-16 code units. The defect was narrower: when unit 500
// fell inside an astral character, raw slice(0, 500) retained only its high surrogate.
// These tests exercise the real parsers extracted from index.html, not mirrors.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const CONFIG = evaluate(extractConst('CONFIG'), ['CONFIG']).CONFIG;
const fns = evaluate(
  [
    extractFunction('normalizeUrl'),
    extractFunction('capUtf16Units'),
    extractFunction('capTitle'),
    extractFunction('sanePublishedAt'),
    extractFunction('engagementScore'),
  ].join('\n'),
  ['normalizeUrl', 'capUtf16Units', 'capTitle', 'sanePublishedAt', 'engagementScore'],
  { CONFIG });
const RSSPoller = evaluate(extractConst('RSSPoller'), ['RSSPoller'], { CONFIG, ...fns }).RSSPoller;
const normalizeSlugInput = evaluate(extractConst('normalizeSlugInput'), ['normalizeSlugInput']).normalizeSlugInput;
const WORD_FEEDS = evaluate(extractConst('WORD_FEEDS'), ['WORD_FEEDS'],
  { ...fns, RSSPoller, normalizeSlugInput }).WORD_FEEDS;

const rssSummary = (text) => RSSPoller.parseFeed(
  `<?xml version="1.0"?><rss version="2.0"><channel><item><title>t</title><link>https://example.test/a</link><description>${text}</description></item></channel></rss>`,
  { id: 'feed', url: 'https://example.test/feed.xml' })[0].raw.summary;

const qiitaSummary = (text) => WORD_FEEDS.qiita.parse(JSON.stringify([{
  title: 't', url: 'https://qiita.com/x/items/1', rendered_body: text,
  created_at: '2026-01-02T00:00:00+09:00', user: { id: 'u' }, tags: [], likes_count: 0,
}]))[0].summary;

const cases = [
  [
    'drops the isolated high surrogate when unit 500 splits an emoji',
    'a'.repeat(499) + '😀' + 'z'.repeat(100),
    'a'.repeat(499),
  ],
  [
    'keeps a complete pair that ends exactly at the 500-unit boundary',
    'a'.repeat(498) + '😀' + 'b',
    'a'.repeat(498) + '😀',
  ],
  [
    'still truncates ordinary 501-unit input to 500 units',
    'x'.repeat(501),
    'x'.repeat(500),
  ],
  [
    'leaves ordinary short text byte-identical',
    'short 😀 text',
    'short 😀 text',
  ],
];

for (const [name, parseSummary] of Object.entries({ RSS: rssSummary, Qiita: qiitaSummary })) {
  describe(`${name} feed summary truncation`, () => {
    it.each(cases)('%s', (_label, input, expected) => {
      const out = parseSummary(input);
      expect(out).toBe(expected);
      expect(out.length).toBeLessThanOrEqual(500);
      expect(out.isWellFormed()).toBe(true);
    });
  });
}

describe('capUtf16Units', () => {
  it('leaves within-cap input byte-identical, matching slice(0, 500)', () => {
    const input = 'within cap ' + '😀';
    expect(fns.capUtf16Units(input, 500)).toBe(input);
  });
});

describe('feed summary truncation wiring', () => {
  it('routes RSS, Qiita, and restore ingress through the same UTF-16 helper', () => {
    const html = source();
    expect(extractConst('validEvent')).toContain('capUtf16Units(ev.content.snippet,500)');
    expect(html).toContain('const summary=capUtf16Units(decodeEntities(summaryRaw)');
    const at = html.indexOf('parse:(text)=>{const d=JSON.parse(text);');
    expect(at, 'the Qiita parser must still exist').toBeGreaterThan(-1);
    expect(html.slice(at, at + 700)).toContain('summary:capUtf16Units(');
  });
});
