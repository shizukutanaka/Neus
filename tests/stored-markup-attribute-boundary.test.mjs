// Neus — stored identifiers are data, not HTML markup.
//
// Restore and dossier import intentionally treat ids as opaque strings for backwards
// compatibility. That means a hand-edited backup can carry characters which are meaningful
// in an HTML attribute. Rendering must therefore encode ids at the attribute boundary;
// tightening the id schema would be a destructive data-model decision and is not the fix.

import { describe, it, expect } from 'vitest';
import { extractFunction, extractConst, evaluate, source } from './helpers/from-source.mjs';

const html = source();

const { validEvent } = evaluate([
  extractConst('isObj'), extractConst('optStrArray'), extractConst('isStrArray'),
  extractConst('safeHref'), extractFunction('capTitle'), extractFunction('capUtf16Units'),
  extractConst('validEvent'),
].join('\n'), ['validEvent'], { CONFIG: { titleMaxChars: 300 } });

const { cardHtml } = evaluate([
  extractConst('HE'), extractConst('escapeHtml'), extractConst('escapeAttr'), extractConst('safeHref'),
  extractFunction('renderTags'), extractFunction('renderVaultLinks'), extractFunction('cardHtml'),
].join('\n'), ['cardHtml'], { t: (k) => k, fmtTime: () => 'now' });

const payload = 'x"><a href="https://attacker.example/">injected</a><z data-x="';
const eventWith = (id) => ({
  id, timestamp: 1,
  source: { id: 'source-1', type: 'rss', name: 'source' },
  content: { title: 'title', snippet: 'snippet', summary: '' },
  meta: { userTags: [], autoTags: [], keywordMatched: { watch: [], block: [] }, score: 50 },
  user: {}, state: { read: false, starred: false, archived: false, exported: false }, links: [],
});

describe('a restored opaque id cannot inject markup through cardHtml', () => {
  it('the restore boundary accepts the id as an opaque legacy-compatible string', () => {
    expect(validEvent(eventWith(payload))).toBe(true);
  });

  it('the rendered card keeps the exact id in dataset but creates no attacker element', () => {
    const host = document.createElement('div');
    host.innerHTML = cardHtml(eventWith(payload));
    expect(host.querySelector('a[href="https://attacker.example/"]')).toBeNull();
    const card = host.querySelector('article.card');
    expect(card).not.toBeNull();
    expect(card.dataset.id).toBe(payload);
  });
});

describe('every stored id interpolated into an HTML attribute is encoded', () => {
  it('has no raw event/word id interpolation in an attribute', () => {
    const raw = [...html.matchAll(/(?:data-[a-z0-9-]+|id|aria-labelledby)="[^"`]*\$\{(?:w|ev)\.id\}/g)];
    expect(raw.map((m) => m[0])).toEqual([]);
  });

  it('has no raw verdict-status interpolation in a class attribute', () => {
    const raw = [...html.matchAll(/class="[^"`]*\$\{verdictOf\(w\)\}/g)];
    expect(raw.map((m) => m[0])).toEqual([]);
  });
});
