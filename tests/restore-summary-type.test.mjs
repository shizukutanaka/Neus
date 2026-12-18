// Neus — restored content.summary must satisfy the schema's optional-string contract.
//
// Generation paths initialize summary to undefined and Summarizer later writes a string.
// A backup is the one boundary where a hand-edited or foreign value can enter unchanged.
// Rejecting the whole event would be stronger than necessary: unlike required snippet,
// summary is optional, so the schema-faithful repair is to drop the malformed field back
// to the same undefined default while preserving every other field of the event.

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
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: ['rust'], block: [] } },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

describe('restore summary type contract', () => {
  it.each([
    ['number', 42],
    ['zero', 0],
    ['object', { text: 'crafted' }],
    ['array', ['crafted']],
    ['boolean', true],
    ['null', null],
  ])('drops a summary given as %s back to the undefined default', (_label, summary) => {
    const ev = baseEvent();
    ev.content.summary = summary;
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.summary).toBeUndefined();
  });

  it('preserves the rest of the event when dropping a malformed summary', () => {
    const ev = baseEvent();
    ev.content.summary = { text: 'crafted' };
    ev.content.body = 'body text';
    ev.publishedAt = 1700000000000;
    expect(validEvent(ev)).toBe(true);
    expect(ev).toEqual({
      ...baseEvent(),
      content: { ...baseEvent().content, summary: undefined, body: 'body text' },
      publishedAt: 1700000000000,
    });
  });

  it('keeps a string summary byte-identical', () => {
    const ev = baseEvent();
    ev.content.summary = 'a valid summary\nwith lines';
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.summary).toBe('a valid summary\nwith lines');
  });

  it('does not invent a summary for events that omit one', () => {
    const ev = baseEvent();
    expect(validEvent(ev)).toBe(true);
    expect('summary' in ev.content).toBe(false);
  });

  it('validates and mutates the same event objects that reach the atomic restore write', () => {
    const validateAt = html.indexOf('if(!dump.events.every(validEvent))');
    const writeAt = html.indexOf('await Store.replaceAll({events:dump.events', validateAt);
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });
});
