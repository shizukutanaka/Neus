// Neus — dossier imports must apply the same event-shape validation as backup restore.
// A malformed dossier item used to reach Store.putEvent before FTSIndex.add threw while
// reading content/meta fields, persisting a poison record that crashed every later rebuild.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
// validEvent now also applies the ingest text caps via capTitle (see
// tests/restore-count-limits.test.mjs), so the extraction must carry it and its CONFIG.
const { validEvent } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('isStrArray'), extractConst('optStrArray'), extractFunction('capTitle'), extractFunction('capUtf16Units'), extractConst('validEvent')].join('\n'),
  ['validEvent'], { CONFIG: { titleMaxChars: 300 } });

const baseEvent = () => ({
  id: 'e1', timestamp: 1, hash: 'h1', url: 'https://example.test/a',
  content: { title: 'title', snippet: 'snippet' },
  source: { id: 's1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: ['rust'], block: [] } },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

const without = (obj, key) => {
  const out = obj();
  delete out[key];
  return out;
};

const mutate = (base, path, value) => {
  const out = base();
  let host = out;
  for (const key of path.slice(0, -1)) host = host[key];
  host[path[path.length - 1]] = value;
  return out;
};

describe('dossier import event shape', () => {
  it('accepts a well-formed event in the shape Neus exports', () => {
    expect(validEvent(baseEvent())).toBe(true);
  });

  it.each([
    ['content is missing', without(baseEvent, 'content')],
    ['meta is missing', without(baseEvent, 'meta')],
    ['state is missing', without(baseEvent, 'state')],
    ['source is missing', without(baseEvent, 'source')],
    ['timestamp is not finite', mutate(baseEvent, ['timestamp'], Number.POSITIVE_INFINITY)],
    ['meta.userTags is an object', mutate(baseEvent, ['meta', 'userTags'], { not: 'an array' })],
    ['links is an object', mutate(baseEvent, ['links'], { not: 'an array' })],
  ])('rejects an item when %s', (_name, event) => {
    expect(validEvent(event)).toBe(false);
  });
});

describe('dossier import wiring (index.html)', () => {
  it('validates each item before Store.putEvent or FTSIndex.add can persist/index it', () => {
    const start = html.indexOf('  async importJson(file){');
    const end = html.indexOf('\n};', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = html.slice(start, end);
    const loopAt = body.indexOf('for(const ev of (Array.isArray(dump.items)?dump.items:[])){');
    const guardAt = body.indexOf('if(!validEvent(ev))continue;', loopAt);
    const putAt = body.indexOf('await Store.putEvent(ev)', loopAt);
    const ftsAt = body.indexOf('FTSIndex.add(ev)', loopAt);
    expect(loopAt).toBeGreaterThan(-1);
    expect(guardAt).toBeGreaterThan(loopAt);
    expect(putAt).toBeGreaterThan(guardAt);
    expect(ftsAt).toBeGreaterThan(guardAt);
  });
});
