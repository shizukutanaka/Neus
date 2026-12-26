// Neus — dossier import must isolate a write failure to the item being written.
// The importJson method is extracted verbatim from index.html and run with a Store seam:
// one putEvent failure must not make later items silently disappear from the batch.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

function extractImportJsonMethod() {
  const lines = html.split('\n');
  const start = lines.findIndex(line => line === '  async importJson(file){');
  if (start < 0) throw new Error('importJson method not found');
  let end = start + 1;
  while (end < lines.length && lines[end] !== '  },') end++;
  if (end >= lines.length) throw new Error('importJson method terminator not found');
  return lines.slice(start, end + 1).join('\n');
}

const importJsonMethod = extractImportJsonMethod();
const names = [
  'CONFIG', 'safeHref', 'isObj', 'isStrArray', 'optStrArray', 'optNum', 'normalizeTerm',
  'capUtf16Units', 'capTitle', 'defaultSources', 'wordFromImport', 'validEvent',
  'hashGates', 'withHashGate', 'readFileTextCapped', 'isStorageError',
];
const runtime = evaluate([
  extractConst('CONFIG'),
  extractConst('safeHref'),
  extractConst('isObj'),
  extractConst('isStrArray'),
  extractConst('optStrArray'),
  extractConst('optNum'),
  extractConst('normalizeTerm'),
  extractFunction('capUtf16Units'),
  extractFunction('capTitle'),
  extractFunction('defaultSources'),
  extractFunction('wordFromImport'),
  extractConst('validEvent'),
  extractConst('hashGates'),
  extractFunction('withHashGate'),
  extractFunction('readFileTextCapped'),
  extractFunction('isStorageError'),
].join('\n'), names, { uuid: () => 'word-test-id', currentLang: 'en' });

function makeImporter({ lang = 'en', failWrites = new Set(), writeError = null } = {}) {
  const savedEvents = [];
  const savedWords = [];
  const toasts = [];
  const published = [];
  let writes = 0;
  const Store = {
    async findWordByTerm() { return undefined; },
    async putWord(word) { savedWords.push({ ...word }); },
    async findByHash(hash) { return savedEvents.find(ev => ev.hash === hash); },
    async putEvent(ev) {
      writes++;
      if (failWrites.has(writes)) throw writeError;
      savedEvents.push({ ...ev });
    },
  };
  const deps = {
    ...runtime,
    Store,
    FTSIndex: { addWord() {}, add() {} },
    Bus: { publish(topic, payload) { published.push({ topic, payload }); } },
    toast(message, kind) { toasts.push({ message, kind }); },
    currentLang: lang,
    confirmAsync: async () => true,
    fileTooLargeMessage: () => 'too large',
    renderWordList: async () => {},
    refreshCounts: async () => {},
    renderView: async () => {},
  };
  const depNames = Object.keys(deps);
  // eslint-disable-next-line no-new-func -- deliberate: run the real method source, not a copy
  const exporter = new Function(...depNames, `return {${importJsonMethod}};`)(...depNames.map(name => deps[name]));
  return { importJson: exporter.importJson, savedEvents, savedWords, toasts, published };
}

const event = (id, hash) => ({
  id, timestamp: 1, hash, url: `https://example.test/${id}`,
  content: { title: `title ${id}`, snippet: 'snippet' },
  source: { id: 'source-1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50 },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

const dossierFile = (items) => {
  const text = JSON.stringify({ app: 'neus', kind: 'word-dossier', schema: 2, word: { term: 'Dossier' }, items });
  return { size: text.length, text: async () => text };
};

describe('dossier import write-failure isolation — real importJson source', () => {
  it('is testing the method bytes from index.html', () => {
    expect(importJsonMethod).toContain('for(const ev of (Array.isArray(dump.items)?dump.items:[])){');
    expect(importJsonMethod).toContain('await Store.putEvent(ev)');
  });

  it('imports items before and after one quota write failure and reports the failed count', async () => {
    const quota = Object.assign(new Error('The quota has been exceeded'), { name: 'QuotaExceededError' });
    const h = makeImporter({ failWrites: new Set([2]), writeError: quota });
    await expect(h.importJson(dossierFile([event('e1', 'h1'), event('e2', 'h2'), event('e3', 'h3')]))).resolves.toBeUndefined();
    expect(h.savedEvents.map(ev => ev.id)).toEqual(['e1', 'e3']);
    expect(h.savedWords).toHaveLength(1);
    expect(h.toasts).toEqual([{ message: 'imported "Dossier" (2 items), failed to save 1', kind: 'err' }]);
    expect(h.published).toEqual([{ topic: 'storage.write-failed', payload: { err: quota } }]);
  });

  it('keeps malformed items separate from write failures and does not blame storage for other write errors', async () => {
    const closed = Object.assign(new Error('database connection is closing'), { name: 'InvalidStateError' });
    const malformed = { ...event('bad', 'hb'), content: null };
    const h = makeImporter({ failWrites: new Set([2]), writeError: closed });
    await h.importJson(dossierFile([event('e1', 'h1'), event('e2', 'h2'), malformed, event('e3', 'h3')]));
    expect(h.savedEvents.map(ev => ev.id)).toEqual(['e1', 'e3']);
    expect(h.toasts).toEqual([{ message: 'imported "Dossier" (2 items), failed to save 1', kind: 'err' }]);
    expect(h.published).toEqual([]);
  });

  it('uses the existing success toast unchanged when every write succeeds', async () => {
    const h = makeImporter();
    await h.importJson(dossierFile([event('e1', 'h1'), event('e2', 'h2')]));
    expect(h.savedEvents.map(ev => ev.id)).toEqual(['e1', 'e2']);
    expect(h.toasts).toEqual([{ message: 'imported "Dossier" (2 items)', kind: 'ok' }]);
  });

  it('reports the write-failure count separately in Japanese', async () => {
    const quota = Object.assign(new Error('The quota has been exceeded'), { name: 'QuotaExceededError' });
    const h = makeImporter({ lang: 'ja', failWrites: new Set([1]), writeError: quota });
    await h.importJson(dossierFile([event('e1', 'h1'), event('e2', 'h2')]));
    expect(h.savedEvents.map(ev => ev.id)).toEqual(['e2']);
    expect(h.toasts).toEqual([{ message: '「Dossier」を取込(1件)、1件保存失敗', kind: 'err' }]);
  });
});
