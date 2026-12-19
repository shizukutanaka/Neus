// Neus — Watchword dossier import tests (round-trip the inquiry)
// A complete JSON export is only half the loop; you must be able to import it
// back. wordFromImport reconstructs a word object from a dossier JSON
// (schema 1 legacy or 2), with safe defaults and validation.
// Mirrors wordFromImport in index.html (id/timestamps are non-deterministic).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');

// ===== Mirrors =====
const normalizeTerm = (s) => (s || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
let _id = 0;
const uuid = () => 'id-' + (++_id);
// Mirror of defaultSources() with currentLang='en' (the common test default).
const defaultSources = () => ({ wikipedia: true, news: true, reddit: true, hn: true, arxiv: false, qiita: false, zenn: false, hatena: false, github: false });
// Mirrors of the shared predicates wordFromImport relies on (index.html).
const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const optNum = (n) => n === undefined || n === null || Number.isFinite(n);
const safeHref = (url) => { try { const p = new URL(url || '').protocol; return (p === 'https:' || p === 'http:') ? url : '#'; } catch { return '#'; } };
function wordFromImport(dump) {
  if (!dump || dump.kind !== 'word-dossier' || !dump.word) return null;
  const w = dump.word;
  if (typeof w.term !== 'string') return null;
  const term = w.term.trim();
  if (!term) return null;
  if (w.enabled !== undefined && typeof w.enabled !== 'boolean') return null;
  if (isObj(w.sources) && Object.values(w.sources).some(v => v !== undefined && typeof v !== 'boolean')) return null;
  const now = Date.now();
  const strOr = (v, dflt) => typeof v === 'string' ? v : dflt;
  const numOr = (v, dflt) => Number.isFinite(v) ? v : dflt;
  const wiki = isObj(w.wiki) ? { ...w.wiki } : null;
  if (wiki) {
    if (typeof wiki.title !== 'string') delete wiki.title;
    if (typeof wiki.extract !== 'string') delete wiki.extract;
    if (wiki.fetchedAt !== undefined && !Number.isFinite(wiki.fetchedAt)) delete wiki.fetchedAt;
    if (wiki.url) wiki.url = safeHref(wiki.url);
    if (wiki.thumbnail) wiki.thumbnail = safeHref(wiki.thumbnail);
  }
  const sourceOverrides = isObj(w.sources)
    ? Object.fromEntries(Object.entries(w.sources).filter(([, v]) => typeof v === 'boolean'))
    : {};
  return {
    id: uuid(), term, normalized: normalizeTerm(term), lang: strOr(w.lang, 'en'),
    note: strOr(w.note, ''), questionHistory: Array.isArray(w.questionHistory) ? w.questionHistory.filter(q => isObj(q) && typeof q.text === 'string' && optNum(q.at)) : [],
    priorBelief: strOr(w.priorBelief, 'curious'),
    sources: { ...defaultSources(), ...sourceOverrides },
    enabled: typeof w.enabled === 'boolean' ? w.enabled : true,
    verdict: { status: isObj(w.verdict) ? strOr(w.verdict.status, 'open') : 'open', note: isObj(w.verdict) ? strOr(w.verdict.note, '') : '' }, verdictAt: numOr(w.verdictAt, null),
    verdictHistory: Array.isArray(w.verdictHistory) ? w.verdictHistory.filter(v => isObj(v) && typeof v.status === 'string' && (v.note === undefined || typeof v.note === 'string') && optNum(v.at)) : [], falsifier: typeof w.falsifier === 'string' ? w.falsifier : '',
    questions: Array.isArray(w.questions) ? w.questions.filter(q => isObj(q) && typeof q.id === 'string' && typeof q.text === 'string' && optNum(q.createdAt) && optNum(q.resolvedAt)) : [],
    createdAt: numOr(w.createdAt, now), reviewedAt: numOr(w.reviewedAt, now),
    lastCollectedAt: numOr(w.lastCollectedAt, null), lastFetched: numOr(w.lastFetched, 0),
    wiki, lastErrors: isObj(w.lastErrors) ? w.lastErrors : null,
  };
}

const dossier = (word) => ({ app: 'neus', kind: 'word-dossier', schema: 2, word });

describe('wordFromImport — validation', () => {
  it('rejects nullish or non-dossier payloads', () => {
    expect(wordFromImport(null)).toBeNull();
    expect(wordFromImport({})).toBeNull();
    expect(wordFromImport({ kind: 'something-else', word: { term: 'x' } })).toBeNull();
  });
  it('rejects a dossier with no usable term', () => {
    expect(wordFromImport(dossier({ term: '   ' }))).toBeNull();
    expect(wordFromImport(dossier({}))).toBeNull();
  });
});

describe('wordFromImport — reconstruction', () => {
  it('restores the full inquiry from a schema-2 export', () => {
    const w = wordFromImport(dossier({
      term: 'WebGPU', lang: 'en', note: 'ready?', questionHistory: [{ text: 'old', at: 1 }],
      priorBelief: 'skeptical', sources: { arxiv: true }, enabled: true,
      verdict: { status: 'converging', note: 'leaning yes' }, verdictAt: 99,
      questions: [{ id: 'q', text: 'drivers?', createdAt: 2 }],
      createdAt: 10, reviewedAt: 20, lastCollectedAt: 30, lastFetched: 5,
      wiki: { title: 'WebGPU', extract: 'x' },
    }));
    expect(w.term).toBe('WebGPU');
    expect(w.normalized).toBe('webgpu');
    expect(w.note).toBe('ready?');
    expect(w.priorBelief).toBe('skeptical');
    expect(w.verdict).toEqual({ status: 'converging', note: 'leaning yes' });
    expect(w.verdictAt).toBe(99);
    expect(w.questions).toHaveLength(1);
    expect(w.questionHistory).toHaveLength(1);
    // Stored sources are merged with current defaults: explicit key wins, missing keys get defaults.
    expect(w.sources).toMatchObject({ arxiv: true });
    expect(w.sources).toHaveProperty('github');   // new keys filled in by the merge
    expect(w.lastFetched).toBe(5);
    expect(w.wiki.title).toBe('WebGPU');
  });

  it('normalizes the term to a fresh matching key', () => {
    expect(wordFromImport(dossier({ term: '  ＷｅｂＧＰＵ ' })).normalized).toBe('webgpu');
  });

  it('fills safe defaults for a legacy (schema 1) export missing new fields', () => {
    const w = wordFromImport(dossier({ term: 'Rust', lang: 'en', normalized: 'rust', wiki: null }));
    expect(w.note).toBe('');
    expect(w.priorBelief).toBe('curious');
    expect(w.verdict).toEqual({ status: 'open', note: '' });
    expect(w.questions).toEqual([]);
    expect(w.questionHistory).toEqual([]);
    expect(w.enabled).toBe(true);
    expect(w.sources).toEqual({ wikipedia: true, news: true, reddit: true, hn: true, arxiv: false, qiita: false, zenn: false, hatena: false, github: false });
  });

  it('honors a disabled flag', () => {
    expect(wordFromImport(dossier({ term: 'x', enabled: false })).enabled).toBe(false);
  });

  it('preserves lastErrors for signal-gap display after round-trip', () => {
    const errors = { 'Google News': 'http_429', Wikipedia: 'fetch' };
    const w = wordFromImport(dossier({ term: 'x', lastErrors: errors }));
    expect(w.lastErrors).toEqual(errors);
  });

  it('defaults lastErrors to null when absent', () => {
    const w = wordFromImport(dossier({ term: 'x' }));
    expect(w.lastErrors).toBeNull();
  });

  it('preserves verdictHistory (the dialectic trace) after round-trip', () => {
    const vh = [{ status: 'open', note: '', at: 1 }, { status: 'converging', note: 'leaning yes', at: 2 }];
    const w = wordFromImport(dossier({ term: 'x', verdictHistory: vh }));
    expect(w.verdictHistory).toEqual(vh);
  });

  it('defaults verdictHistory to an empty array when absent or malformed', () => {
    expect(wordFromImport(dossier({ term: 'x' })).verdictHistory).toEqual([]);
    expect(wordFromImport(dossier({ term: 'x', verdictHistory: 'nope' })).verdictHistory).toEqual([]);
  });

  it('preserves the falsifier (falsification condition) after round-trip', () => {
    const w = wordFromImport(dossier({ term: 'x', falsifier: 'a replicated counter-study' }));
    expect(w.falsifier).toBe('a replicated counter-study');
  });

  it('defaults falsifier to an empty string when absent or non-string', () => {
    expect(wordFromImport(dossier({ term: 'x' })).falsifier).toBe('');
    expect(wordFromImport(dossier({ term: 'x', falsifier: 42 })).falsifier).toBe('');
  });

  it('guards against malformed arrays', () => {
    const w = wordFromImport(dossier({ term: 'x', questions: 'nope', questionHistory: 5 }));
    expect(w.questions).toEqual([]);
    expect(w.questionHistory).toEqual([]);
  });

  it('assigns a fresh id on each import', () => {
    const a = wordFromImport(dossier({ term: 'a' }));
    const b = wordFromImport(dossier({ term: 'b' }));
    expect(a.id).not.toBe(b.id);
  });

  it('fills missing source keys from current defaults when importing a word from an older dossier', () => {
    // An older export only had wikipedia/news/reddit/hn/arxiv; newer sources (qiita/zenn/hatena/github)
    // were absent. After import the word should have all keys (new ones default to false).
    const oldSources = { wikipedia: true, news: true, reddit: true, hn: true, arxiv: false };
    const w = wordFromImport(dossier({ term: 'WebGPU', sources: oldSources }));
    expect(w.sources.wikipedia).toBe(true);   // preserved
    expect(w.sources.news).toBe(true);         // preserved
    expect(w.sources.arxiv).toBe(false);       // preserved
    expect(w.sources.qiita).toBe(false);       // filled with default
    expect(w.sources.zenn).toBe(false);        // filled with default
    expect(w.sources.hatena).toBe(false);      // filled with default
    expect(w.sources.github).toBe(false);      // filled with default
  });

  it('explicit source values in the dossier override the defaults (user choices survive round-trip)', () => {
    // A user who had explicitly enabled qiita and hatena should keep them after import.
    const w = wordFromImport(dossier({ term: 'Rust', sources: { qiita: true, hatena: true } }));
    expect(w.sources.qiita).toBe(true);
    expect(w.sources.hatena).toBe(true);
    expect(w.sources.github).toBe(false);   // not in dossier, gets default
  });
});

describe('wordFromImport — malformed field guards (P-13)', () => {
  // Measured harm before the fix: each of these either threw inside wordFromImport
  // (import died silently — importJson does not catch) or was stored verbatim and
  // threw later in render / FTS indexing / dossier export, permanently breaking
  // the word. The restore path's validWord already enforced every one of these
  // shapes; the dossier import was the asymmetric gap.
  it('rejects a non-string term instead of throwing on .trim()', () => {
    expect(wordFromImport(dossier({ term: 123 }))).toBeNull();
    expect(wordFromImport(dossier({ term: { x: 1 } }))).toBeNull();
    expect(wordFromImport(dossier({ term: ['x'] }))).toBeNull();
  });
  it('drops malformed question items, keeps well-formed ones (incl. resolvedAt)', () => {
    const good = { id: 'q1', text: 'drivers?', createdAt: 2, resolvedAt: 9 };
    const w = wordFromImport(dossier({
      term: 'x',
      questions: [good, null, 'why?', { id: 7, text: 'numeric id' }, { id: 'q2', text: 5 }, { id: 'q3', text: 'bad clock', createdAt: 'soon' }],
    }));
    expect(w.questions).toEqual([good]);
  });
  it('drops malformed questionHistory / verdictHistory items', () => {
    const w = wordFromImport(dossier({
      term: 'x',
      questionHistory: [{ text: 'old', at: 1 }, null, { text: 3, at: 2 }, 'bare'],
      verdictHistory: [{ status: 'open', at: 1 }, null, { status: 9, at: 2 }, { status: 'answered', note: 4, at: 3 }],
    }));
    expect(w.questionHistory).toEqual([{ text: 'old', at: 1 }]);
    expect(w.verdictHistory).toEqual([{ status: 'open', at: 1 }]);
  });
  it('coerces non-string note / verdict fields to safe defaults', () => {
    const w = wordFromImport(dossier({ term: 'x', note: 123, verdict: { status: 'answered', note: { a: 1 } } }));
    expect(w.note).toBe('');
    expect(w.verdict).toEqual({ status: 'answered', note: '' });
    const w2 = wordFromImport(dossier({ term: 'x', verdict: 'answered' }));
    expect(w2.verdict).toEqual({ status: 'open', note: '' });
  });
  it('sanitizes wiki: drops non-string title/extract, safeHref on url/thumbnail, non-object to null', () => {
    const w = wordFromImport(dossier({
      term: 'x',
      wiki: { title: 123, extract: 'def', url: 'javascript:alert(1)', thumbnail: 'https://upload.wikimedia.org/a.png', fetchedAt: 7 },
    }));
    expect(w.wiki.title).toBeUndefined();
    expect(w.wiki.extract).toBe('def');
    expect(w.wiki.url).toBe('#');
    expect(w.wiki.thumbnail).toBe('https://upload.wikimedia.org/a.png');
    expect(w.wiki.fetchedAt).toBe(7);
    expect(wordFromImport(dossier({ term: 'x', wiki: 'a string' })).wiki).toBeNull();
  });
  it('coerces non-finite numeric fields to defaults instead of storing them verbatim', () => {
    const before = Date.now();
    const w = wordFromImport(dossier({ term: 'x', createdAt: 'abc', reviewedAt: {}, verdictAt: 'x', lastCollectedAt: 'y', lastFetched: '5' }));
    expect(Number.isFinite(w.createdAt)).toBe(true);
    expect(w.createdAt).toBeGreaterThanOrEqual(before);
    expect(Number.isFinite(w.reviewedAt)).toBe(true);
    expect(w.verdictAt).toBeNull();
    expect(w.lastCollectedAt).toBeNull();
    expect(w.lastFetched).toBe(0);
  });
  it('falls back to defaults for array sources / string lastErrors / numeric lang', () => {
    const w = wordFromImport(dossier({ term: 'x', sources: ['q'], lastErrors: 'oops', lang: 42 }));
    expect(w.sources).toEqual(defaultSources());
    expect(w.lastErrors).toBeNull();
    expect(w.lang).toBe('en');
  });
  it('rejects non-boolean source toggles and enabled flags instead of failing open', () => {
    expect(wordFromImport(dossier({ term: 'x', enabled: 'false' }))).toBeNull();
    expect(wordFromImport(dossier({ term: 'x', sources: { wikipedia: 'false' } }))).toBeNull();
    expect(wordFromImport(dossier({ term: 'x', sources: { hatena: 1 } }))).toBeNull();
    const w = wordFromImport(dossier({ term: 'x', enabled: false, sources: { qiita: true, github: false } }));
    expect(w.enabled).toBe(false);
    expect(w.sources.qiita).toBe(true);
    expect(w.sources.github).toBe(false);
  });
  it('coerces a non-string priorBelief and drops a non-finite wiki.fetchedAt', () => {
    const w = wordFromImport(dossier({
      term: 'x', priorBelief: { kind: 'certain' },
      wiki: { title: 'x', extract: 'def', fetchedAt: 'yesterday' },
    }));
    expect(w.priorBelief).toBe('curious');
    expect(w.wiki.fetchedAt).toBeUndefined();
  });
  it('round-trips a complete well-formed schema-2 word without losing inquiry state', () => {
    const stored = {
      term: 'WebGPU', lang: 'ja', note: 'ready?', questionHistory: [{ text: 'old q', at: 11 }],
      priorBelief: 'skeptical', sources: { arxiv: true, wikipedia: false }, enabled: false,
      verdict: { status: 'answered', note: 'settled' }, verdictAt: 99,
      verdictHistory: [{ status: 'open', note: '', at: 1 }, { status: 'answered', note: 'settled', at: 99 }],
      falsifier: 'a counter-study',
      questions: [{ id: 'q1', text: 'open?', createdAt: 2 }, { id: 'q2', text: 'done?', createdAt: 3, resolvedAt: 8 }],
      createdAt: 10, reviewedAt: 20, lastCollectedAt: 30, lastFetched: 5,
      wiki: { title: 'WebGPU', extract: 'def', url: 'https://en.wikipedia.org/wiki/WebGPU', thumbnail: 'https://upload.wikimedia.org/t.png', fetchedAt: 40 },
      lastErrors: { Wikipedia: 'fetch' },
    };
    const w = wordFromImport(dossier(stored));
    expect(w.term).toBe('WebGPU');
    expect(w.note).toBe('ready?');
    expect(w.questionHistory).toEqual(stored.questionHistory);
    expect(w.verdictHistory).toEqual(stored.verdictHistory);
    expect(w.questions).toEqual(stored.questions);
    expect(w.verdict).toEqual(stored.verdict);
    expect(w.verdictAt).toBe(99);
    expect(w.createdAt).toBe(10);
    expect(w.lastErrors).toEqual(stored.lastErrors);
    expect(w.wiki).toEqual(stored.wiki);
    expect(w.sources.arxiv).toBe(true);
    expect(w.sources.wikipedia).toBe(false);
  });
});

describe('import wiring (index.html)', () => {
  it('declares wordFromImport and an importJson exporter method', () => {
    expect(html).toContain('function wordFromImport');
    expect(html).toContain('async importJson(file)');
  });
  it('round-trips items, skipping hash duplicates', () => {
    expect(html).toContain('await Store.findByHash(ev.hash)');
    expect(html).toContain('FTSIndex.add(ev)');
  });
  it('preserves an existing word id when replacing', () => {
    expect(html).toContain('word.id=existing.id');
  });
  it('exposes an IMPORT control wired to a file input', () => {
    expect(html).toContain('id="word-import"');
    expect(html).toContain('id="word-import-file"');
    expect(html).toContain("WordExporter.importJson(f)");
  });
  it('preserves verdictHistory in the wordFromImport wiring', () => {
    expect(html).toContain("verdictHistory:Array.isArray(w.verdictHistory)?w.verdictHistory.filter(v=>isObj(v)&&typeof v.status==='string'");
  });
  it('preserves lastErrors in the wordFromImport wiring', () => {
    expect(html).toContain('lastErrors:isObj(w.lastErrors)?w.lastErrors:null');
  });
});
