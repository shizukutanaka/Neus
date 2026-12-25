// Neus — source.name は全ての取り込み入口で同じ型・長さ契約を持つ。
// 型違いは sourceTier / feedLabelOf の `.split('·')` を落とすので拒否し、
// 長さ超過だけは title と同じ capTitle(CONFIG.titleMaxChars) で切り詰める。

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

const validationSource = [
  extractConst('safeHref'),
  extractConst('isObj'),
  extractConst('isStrArray'),
  extractConst('optStrArray'),
  extractConst('optNum'),
  extractFunction('capTitle'),
  extractFunction('capUtf16Units'),
  extractConst('validEvent'),
].join('\n');
const { validEvent } = evaluate(validationSource, ['validEvent'], { CONFIG: { titleMaxChars: 300 } });
const { validSource } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractFunction('capTitle'), extractConst('validSource')].join('\n'),
  ['validSource'], { CONFIG: { titleMaxChars: 300, sourceUrlMaxChars: 2048 } });

const baseEvent = () => ({
  id: 'e1', timestamp: 1, hash: 'h1', url: 'https://example.test/a',
  content: { title: 'title', snippet: 'snippet' },
  source: { id: 's1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: ['rust'], block: [] } },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});
const baseSource = () => ({ id: 's1', url: 'https://example.test/feed.xml', name: 'source' });

describe('validEvent source.name guard', () => {
  it.each([
    ['number', 123],
    ['object', { x: 1 }],
    ['array', ['source']],
    ['null', null],
  ])('rejects an event whose source.name is %s', (_label, name) => {
    const ev = baseEvent();
    ev.source.name = name;
    expect(validEvent(ev)).toBe(false);
  });

  it('accepts and truncates an over-long string name at CONFIG.titleMaxChars', () => {
    const ev = baseEvent();
    ev.source.name = 'n'.repeat(5000);
    expect(validEvent(ev)).toBe(true);
    expect(ev.source.name).toHaveLength(300);
    expect(ev.source.name).toBe('n'.repeat(300));
  });

  it('accepts an absent or ordinary name without changing the value', () => {
    const absent = baseEvent();
    delete absent.source.name;
    expect(validEvent(absent)).toBe(true);
    expect('name' in absent.source).toBe(false);

    const ordinary = baseEvent();
    expect(validEvent(ordinary)).toBe(true);
    expect(ordinary.source.name).toBe('source');
  });

  it('leaves an at-boundary name byte-identical', () => {
    const ev = baseEvent();
    ev.source.name = 'x'.repeat(300);
    expect(validEvent(ev)).toBe(true);
    expect(ev.source.name).toBe('x'.repeat(300));
  });
});

describe('validSource name guard', () => {
  it.each([
    ['number', 123],
    ['object', { x: 1 }],
    ['array', ['source']],
    ['null', null],
  ])('rejects a source whose name is %s', (_label, name) => {
    expect(validSource({ ...baseSource(), name })).toBe(false);
  });

  it('accepts and truncates an over-long string name at the same boundary', () => {
    const src = baseSource();
    src.name = 's'.repeat(5000);
    expect(validSource(src)).toBe(true);
    expect(src.name).toHaveLength(300);
    expect(src.name).toBe('s'.repeat(300));
  });

  it('accepts an absent or ordinary name without changing the value', () => {
    const absent = baseSource();
    delete absent.name;
    expect(validSource(absent)).toBe(true);
    expect('name' in absent).toBe(false);

    const ordinary = baseSource();
    expect(validSource(ordinary)).toBe(true);
    expect(ordinary.name).toBe('source');
  });
});

describe('OPML import source.name cap wiring', () => {
  it('truncates parsed OPML names before Store.putSource', () => {
    const start = html.indexOf("$('#opml-file').addEventListener('change'");
    const end = html.indexOf("$('#opml-export')", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const handler = html.slice(start, end);
    expect(handler).toContain('const rec={id:uuid(),url:p.url,name:capTitle(p.name),enabled:true,addedAt:Date.now()};');
    expect(handler).toContain('await Store.putSource(rec);');
    expect(handler.indexOf('name:capTitle(p.name)')).toBeLessThan(handler.indexOf('await Store.putSource(rec);'));
  });
});
