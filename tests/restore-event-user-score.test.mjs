// Neus — restored events must carry a schema-valid score and user container.
// These probes use the real validator extracted from index.html. The failures are
// boundary failures: JSON accepts 1e999 as a number syntax and JavaScript parses it
// to Infinity; a missing user object passes the old container check but the detail
// editor writes cur.user.note directly; a numeric quote reaches MarkdownExporter's
// quote.split() and makes export fail.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const { validEvent } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('isStrArray'), extractConst('optStrArray'), extractConst('optNum'), extractFunction('capTitle'), extractFunction('capUtf16Units'), extractConst('validEvent')].join('\n'),
  ['validEvent'], { CONFIG: { titleMaxChars: 300 } });

const baseEvent = () => ({
  id: 'e1', timestamp: 1, hash: 'h1', url: 'https://example.test/a',
  content: { title: 'title', snippet: 'snippet' },
  source: { id: 's1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: [], block: [] } },
  user: { note: 'note', quote: 'quote' },
  state: { read: false, starred: false, archived: false }, links: [],
});

describe('restored event score boundary', () => {
  it('rejects the non-finite value produced by valid JSON exponent overflow', () => {
    const ev = baseEvent();
    ev.meta.score = JSON.parse('1e999');
    expect(ev.meta.score).toBe(Infinity);
    expect(validEvent(ev)).toBe(false);
  });

  it.each([
    ['negative infinity', -Infinity],
    ['NaN', NaN],
    ['a numeric string', '80'],
    ['an object', { value: 80 }],
    ['null', null],
    ['a negative score', -1],
    ['a score above the schema maximum', 100.5],
    ['a huge finite score', 1e300],
  ])('rejects meta.score given as %s', (_label, score) => {
    const ev = baseEvent();
    ev.meta.score = score;
    expect(validEvent(ev)).toBe(false);
  });

  it('keeps in-range scores byte-identical, including both boundaries', () => {
    for (const score of [0, 50, 100]) {
      const ev = baseEvent();
      ev.meta.score = score;
      expect(validEvent(ev)).toBe(true);
      expect(ev.meta.score).toBe(score);
    }
  });

  it('uses the neutral schema default only when a legacy event omits score', () => {
    const ev = baseEvent();
    delete ev.meta.score;
    expect(validEvent(ev)).toBe(true);
    expect(ev.meta.score).toBe(50);
  });

  it('the rejected string shape is the one that corrupts digest arithmetic', () => {
    expect('80' + 20).toBe('8020');
    const ev = baseEvent();
    ev.meta.score = '80';
    expect(validEvent(ev)).toBe(false);
  });
});

describe('restored event user boundary', () => {
  it('restores a missing or null legacy user container as the empty object', () => {
    for (const value of [undefined, null]) {
      const ev = baseEvent();
      ev.user = value;
      expect(validEvent(ev)).toBe(true);
      expect(ev.user).toEqual({});
    }
  });

  it.each([
    ['a string', 'notes'],
    ['an array', []],
    ['a number', 1],
  ])('rejects user given as %s', (_label, user) => {
    const ev = baseEvent();
    ev.user = user;
    expect(validEvent(ev)).toBe(false);
  });

  it.each([
    ['note', 'note'],
    ['quote', 'quote'],
  ])('rejects a non-string user.%s', (field) => {
    for (const value of [1, {}, [], true]) {
      const ev = baseEvent();
      ev.user[field] = value;
      expect(validEvent(ev), JSON.stringify(value)).toBe(false);
    }
  });

  it('keeps ordinary notes and quotes byte-identical', () => {
    const ev = baseEvent();
    ev.user.note = 'line 1\nline 2';
    ev.user.quote = 'a quoted passage';
    expect(validEvent(ev)).toBe(true);
    expect(ev.user).toEqual({ note: 'line 1\nline 2', quote: 'a quoted passage' });
  });

  it('the missing-user shape is the one the detail save path dereferences', () => {
    const cur = {};
    expect(() => { cur.user.note = 'x'; }).toThrow(TypeError);
    const ev = baseEvent();
    delete ev.user;
    expect(validEvent(ev)).toBe(true);
    expect(() => { ev.user.note = 'x'; }).not.toThrow();
  });

  it('the rejected quote shape is the one MarkdownExporter splits', () => {
    const quote = 1;
    expect(() => quote.split('\n')).toThrow(TypeError);
    const ev = baseEvent();
    ev.user.quote = quote;
    expect(validEvent(ev)).toBe(false);
  });
});


describe('restored event state boundary', () => {
  it('accepts flags omitted by older backups without inventing values', () => {
    const ev = baseEvent();
    delete ev.state.later;
    delete ev.state.exported;
    expect(validEvent(ev)).toBe(true);
    expect(ev.state.later).toBeUndefined();
    expect(ev.state.exported).toBeUndefined();
    expect(Boolean(ev.state.later)).toBe(false);
    expect(Boolean(ev.state.exported)).toBe(false);
  });

  it.each([
    ['read', 'false'],
    ['starred', 'false'],
    ['archived', 'false'],
    ['later', 'false'],
    ['exported', 'false'],
    ['read', 0],
    ['starred', 1],
    ['archived', null],
  ])('rejects state.%s given as non-boolean %p', (field, value) => {
    const ev = baseEvent();
    ev.state[field] = value;
    expect(validEvent(ev)).toBe(false);
  });

  it('the rejected string shape is truthy and therefore hides an item from INBOX', () => {
    expect(Boolean('false')).toBe(true);
    const ev = baseEvent();
    ev.state.read = 'false';
    expect(validEvent(ev)).toBe(false);
  });

  it.each([
    ['readAt', 'yesterday'],
    ['archivedAt', Infinity],
    ['laterAt', NaN],
    ['exportedAt', {}],
  ])('rejects state.%s given as non-finite/non-number %p', (field, value) => {
    const ev = baseEvent();
    ev.state[field] = value;
    expect(validEvent(ev)).toBe(false);
  });

  it('keeps boolean flags and finite transition times byte-identical', () => {
    const ev = baseEvent();
    ev.state = {
      read: true, starred: true, archived: false, later: true, exported: true,
      readAt: 2, archivedAt: undefined, laterAt: 3, exportedAt: 4,
    };
    const before = structuredClone(ev.state);
    expect(validEvent(ev)).toBe(true);
    expect(ev.state).toMatchObject(before);
    expect(ev.state.read).toBe(true);
    expect(ev.state.starred).toBe(true);
    expect(ev.state.later).toBe(true);
    expect(ev.state.exported).toBe(true);
    expect(ev.state.readAt).toBe(2);
    expect(ev.state.laterAt).toBe(3);
    expect(ev.state.exportedAt).toBe(4);
  });
});


describe('restored event URL boundary', () => {
  it.each([
    ['event url is a number', (ev) => { ev.url = 42; }],
    ['event url is an object', (ev) => { ev.url = { href: 'https://evil.test/' }; }],
    ['source url is a number', (ev) => { ev.source.url = 42; }],
    ['source url is an object', (ev) => { ev.source.url = {}; }],
  ])('rejects a backup when %s', (_label, mutate) => {
    const ev = baseEvent();
    mutate(ev);
    expect(validEvent(ev)).toBe(false);
  });

  it('still neutralizes unsafe string schemes instead of rejecting the event', () => {
    const ev = baseEvent();
    ev.url = 'javascript:alert(1)';
    expect(validEvent(ev)).toBe(true);
    expect(ev.url).toBe('#');
  });

  it('keeps ordinary string URLs byte-identical', () => {
    const ev = baseEvent();
    ev.source.url = 'https://source.test/feed.xml';
    expect(validEvent(ev)).toBe(true);
    expect(ev.url).toBe('https://example.test/a');
    expect(ev.source.url).toBe('https://source.test/feed.xml');
  });
});

describe('restore wiring', () => {
  it('validates and mutates the same event objects before the atomic restore write', () => {
    const validateAt = html.indexOf('if(!dump.events.every(validEvent))');
    const writeAt = html.indexOf('await Store.replaceAll({events:dump.events', validateAt);
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });
});
