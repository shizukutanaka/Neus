// Neus — validEvent must reject non-string hash values. The app only ever writes
// sha256 hex strings; a crafted dossier carrying an object/number/array hash used to
// pass validEvent and reach IndexedDB index get, aborting the import mid-loop.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate } from './helpers/from-source.mjs';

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

const withHash = (hash) => ({ ...baseEvent(), hash });

describe('dossier import hash type guard', () => {
  it('accepts an event with a string hash', () => {
    expect(validEvent(withHash('a'.repeat(64)))).toBe(true);
  });

  it.each([
    ['object', { h: 'x' }],
    ['number', 42],
    ['array', ['h1']],
    ['boolean', true],
  ])('rejects an event whose hash is %s', (_name, hash) => {
    expect(validEvent(withHash(hash))).toBe(false);
  });

  it('accepts an event without a hash (absence stays a caller-side contract)', () => {
    const ev = baseEvent();
    delete ev.hash;
    expect(validEvent(ev)).toBe(true);
  });
});
