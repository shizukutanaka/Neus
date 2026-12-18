// Neus — restore/dossier ingress must not split a surrogate pair in snippets.
//
// The snippet cap is intentionally still 500 UTF-16 code units: changing the unit
// would move the truncation point for long snippets that already contain astral
// characters. The defect is narrower than that. When unit 500 falls between a
// high and low surrogate, the raw slice keeps only the high surrogate and the
// imported event silently carries a malformed string into IndexedDB, FTS, and exports.
// The repair keeps the same cap and drops only that trailing isolated high surrogate.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate } from './helpers/from-source.mjs';

const { validEvent } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('isStrArray'), extractConst('optStrArray'), extractConst('optNum'), extractFunction('capTitle'), extractFunction('capUtf16Units'), extractConst('validEvent')].join('\n'),
  ['validEvent'], { CONFIG: { titleMaxChars: 300 } });

const baseEvent = () => ({
  id: 'e1', timestamp: 1, hash: 'h1', url: 'https://example.test/a',
  content: { title: 'title', snippet: 'snippet' },
  source: { id: 's1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: ['rust'], block: [] } },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

describe('restore snippet truncation surrogate safety', () => {
  it('drops an isolated high surrogate created exactly at the 500-unit boundary', () => {
    const ev = baseEvent();
    ev.content.snippet = 'a'.repeat(499) + '😀' + 'b'.repeat(100);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toBe('a'.repeat(499));
    expect(ev.content.snippet).toHaveLength(499);
    expect(ev.content.snippet.isWellFormed()).toBe(true);
  });

  it('leaves exactly 500 UTF-16 units of ASCII byte-identical', () => {
    const ev = baseEvent();
    ev.content.snippet = 'x'.repeat(500);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toBe('x'.repeat(500));
  });

  it('still truncates ordinary 501-unit input to 500 units', () => {
    const ev = baseEvent();
    ev.content.snippet = 'y'.repeat(501);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toBe('y'.repeat(500));
    expect(ev.content.snippet).toHaveLength(500);
  });

  it('leaves an astral character fully inside the boundary intact', () => {
    const ev = baseEvent();
    const input = 'a'.repeat(498) + '😀';
    expect(input).toHaveLength(500);
    ev.content.snippet = input;
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toBe(input);
    expect(ev.content.snippet.isWellFormed()).toBe(true);
  });

  it('keeps a complete pair when it ends exactly at the boundary and cuts only later overflow', () => {
    const ev = baseEvent();
    ev.content.snippet = 'a'.repeat(498) + '😀' + 'b';
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toBe('a'.repeat(498) + '😀');
    expect(ev.content.snippet).toHaveLength(500);
    expect(ev.content.snippet.isWellFormed()).toBe(true);
  });
});

describe('restore content text field types', () => {
  it.each([
    ['number', 42],
    ['object', { text: 'crafted' }],
    ['array', ['crafted']],
    ['boolean', true],
    ['null', null],
  ])('rejects a snippet given as %s', (_label, snippet) => {
    const ev = baseEvent();
    ev.content.snippet = snippet;
    expect(validEvent(ev)).toBe(false);
  });

  it('rejects an event with no snippet at all', () => {
    const ev = baseEvent();
    delete ev.content.snippet;
    expect(validEvent(ev)).toBe(false);
  });

  it('accepts the empty snippet written by the share and feed ingestion paths', () => {
    const ev = baseEvent();
    ev.content.snippet = '';
    expect(validEvent(ev)).toBe(true);
  });

  it('rejects a non-string optional body because Summarizer truncates it as text', () => {
    const ev = baseEvent();
    ev.content.body = 42;
    expect(validEvent(ev)).toBe(false);
  });

  it('accepts a string optional body without changing it', () => {
    const ev = baseEvent();
    ev.content.body = 'text';
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.body).toBe('text');
  });
});
