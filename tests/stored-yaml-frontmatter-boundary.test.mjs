// Neus — stored opaque strings are data in YAML frontmatter too.
//
// Restore deliberately accepts legacy/opaque string ids and status-like fields. That
// compatibility decision means the OUTPUT boundary must quote them: a newline-bearing
// value must not become a new YAML key when a note or word dossier is exported.
// The objects below are the real implementations extracted from index.html, with only
// unrelated analysis/IO dependencies stubbed.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate } from './helpers/from-source.mjs';

const { yamlScalar } = evaluate(extractConst('yamlScalar'), ['yamlScalar']);
const { verdictOf, priorBeliefOf } = evaluate([
  extractFunction('verdictOf'), extractFunction('priorBeliefOf'),
].join('\n'), ['verdictOf', 'priorBeliefOf']);

const { MarkdownExporter } = evaluate([
  extractConst('safeHref'),
  extractConst('yamlScalar'),
  extractConst('mdEsc'),
  extractConst('mdLink'),
  extractConst('isoDate'),
  extractFunction('renderExportTemplate'),
  extractConst('MarkdownExporter'),
].join('\n'), ['MarkdownExporter']);

const wordDeps = {
  yamlScalar,
  WORD_FEEDS: {},
  newSinceReview: () => [],
  signalGaps: () => ({ silent: [], errored: [] }),
  relatedWords: () => [],
  verdictStale: () => 0,
  verdictOf,
  cognitiveShift: (w) => ({ prior: priorBeliefOf(w), verdict: verdictOf(w), concluded: false, shifted: false }),
  priorBeliefOf,
  VERDICT_DEFS: [{ key: 'open', ja: '探究中', en: 'open' }],
  PRIOR_BELIEF_DEFS: [{ key: 'curious', ja: '好奇', en: 'curious' }],
  isoDate: (ms) => new Date(ms).toISOString(),
  mdLink: () => '', mdImgLink: () => '', falsifierHits: () => [], socraticPrompts: () => [],
  tierBreakdown: () => [], questionHits: () => [], capUtf16Units: (s) => s,
  Store: null, VaultWriter: null, renderWordList: () => {}, refreshCounts: () => {}, renderView: () => {},
  toast: () => {}, currentLang: 'en', confirmAsync: () => false, downloadFile: () => {},
  localDateKey: () => '2026-01-01', FTSIndex: null,
};
const { WordExporter } = evaluate(extractConst('WordExporter'), ['WordExporter'], wordDeps);

describe('MarkdownExporter frontmatter treats stored opaque strings as scalars', () => {
  it('a newline-bearing event id or hash cannot add YAML keys', () => {
    const ev = {
      id: 'x\ninjected: true', hash: 'h\npwned: yes', timestamp: 1,
      source: { name: 'Tech', url: 'https://e.com' },
      content: { title: 'T', snippet: '' },
      meta: { score: 50, userTags: [], autoTags: [] },
      user: {}, state: {}, links: [], url: 'https://e.com',
    };
    const md = MarkdownExporter.toMarkdown(ev);
    const fm = md.slice(0, md.indexOf('\n---\n'));
    expect(fm).not.toMatch(/^injected:/m);
    expect(fm).not.toMatch(/^pwned:/m);
    expect(md).toContain('neus_id: "x\\ninjected: true"');
    expect(md).toContain('hash: "h\\npwned: yes"');
  });
});

describe('word dossier frontmatter treats stored enum-shaped strings as scalars', () => {
  it('newline-bearing lang/priorBelief/verdict status cannot add YAML keys', () => {
    const word = {
      id: 'w1', term: 'T', normalized: 't',
      lang: 'en\ninjected: true',
      priorBelief: 'curious\npwned: yes',
      sources: {}, verdict: { status: 'answered\nbad: yes', note: '' },
      questions: [], createdAt: 1, reviewedAt: 1,
    };
    const md = WordExporter.toDossier(word, [], []);
    const fm = md.slice(0, md.indexOf('\n---\n'));
    expect(fm).not.toMatch(/^injected:/m);
    expect(fm).not.toMatch(/^pwned:/m);
    expect(fm).not.toMatch(/^bad:/m);
    expect(md).toContain('lang: "en\\ninjected: true"');
    expect(md).toContain('prior_belief: "curious\\npwned: yes"');
    expect(md).toContain('verdict_status: "answered\\nbad: yes"');
  });
});
