// Neus — OPML import must quarantine a bad item, not abort the whole file.
// The listener is extracted verbatim from index.html and run with a Store seam that
// applies the real validSource contract before throwing exactly as putSource does.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const handlerLine = html.split('\n').find(line => line.startsWith("$('#opml-file').addEventListener('change'"));

const runtime = evaluate([
  extractConst('CONFIG'),
  extractConst('safeHref'),
  extractConst('isObj'),
  extractFunction('capTitle'),
  extractConst('validSource'),
  extractFunction('isStorageError'),
].join('\n'), ['CONFIG', 'safeHref', 'capTitle', 'validSource', 'isStorageError']);

const { CONFIG, safeHref, capTitle, validSource, isStorageError } = runtime;
const longUrl = (length) => `https://example.test/${'u'.repeat(length - 'https://example.test/'.length)}`;

function installImportHandler(parsed, { failWrites = new Set(), writeError = null } = {}) {
  const input = {
    addEventListener(type, listener) { this.type = type; this.listener = listener; },
  };
  const saved = [];
  const toasts = [];
  const published = [];
  let opened = 0;
  let id = 0;
  let writes = 0;
  const Store = {
    async findSourceByUrl() { return undefined; },
    async putSource(src) {
      if (!validSource(src)) throw new TypeError('invalid source record');
      writes++;
      if (failWrites.has(writes)) throw writeError;
      saved.push({ ...src });
    },
  };
  const Bus = {
    publish(topic, payload) { published.push({ topic, payload }); },
  };
  const deps = [
    () => input,
    async () => '<opml/>',
    CONFIG,
    { parse: () => parsed },
    safeHref,
    Store,
    () => `id-${++id}`,
    capTitle,
    (message, kind) => toasts.push({ message, kind }),
    'en',
    () => { opened++; },
    () => 'too large',
    isStorageError,
    Bus,
    validSource,
  ];
  // eslint-disable-next-line no-new-func -- deliberate: run the real listener source, not a copy
  new Function(
    '$', 'readFileTextCapped', 'CONFIG', 'OPML', 'safeHref', 'Store', 'uuid', 'capTitle',
    'toast', 'currentLang', 'openSourcesModal', 'fileTooLargeMessage', 'isStorageError', 'Bus', 'validSource', handlerLine,
  )(...deps);
  return { input, saved, toasts, published, openedCount: () => opened };
}

async function importEntries(parsed, options) {
  const h = installImportHandler(parsed, options);
  const target = { files: [{ size: 1, text: async () => '<opml/>' }], value: 'chosen.opml' };
  await h.input.listener({ target });
  return h;
}

describe('OPML import item guard — real change listener', () => {
  it('is testing the listener bytes from index.html', () => {
    expect(handlerLine).toContain("for(const p of parsed)");
    expect(handlerLine).toContain('await Store.putSource(');
  });

  it('imports valid items before and after an over-long URL item', async () => {
    const before = 'https://before.test/feed';
    const after = 'https://after.test/feed';
    const bad = longUrl(2100);
    const h = await importEntries([
      { url: before, name: 'Before' },
      { url: bad, name: 'Bad' },
      { url: after, name: 'After' },
    ]);
    expect(h.saved.map(s => s.url)).toEqual([before, after]);
    expect(h.toasts).toEqual([{ message: 'imported 2, skipped 1', kind: 'ok' }]);
    expect(h.openedCount()).toBe(1);
  });

  it('counts an invalid item as skipped even when nothing else is imported', async () => {
    const h = await importEntries([{ url: longUrl(2049), name: 'Bad' }]);
    expect(h.saved).toEqual([]);
    expect(h.toasts).toEqual([{ message: 'imported 0, skipped 1', kind: 'ok' }]);
  });

  it('still imports every item when all entries are valid', async () => {
    const entries = [
      { url: 'https://one.test/feed', name: 'One' },
      { url: 'https://two.test/feed', name: 'Two' },
      { url: 'https://three.test/feed', name: 'Three' },
    ];
    const h = await importEntries(entries);
    expect(h.saved.map(s => s.url)).toEqual(entries.map(p => p.url));
    expect(h.toasts).toEqual([{ message: 'imported 3, skipped 0', kind: 'ok' }]);
  });

  it('reports storage write failures separately from malformed-item skips', async () => {
    const quota = Object.assign(new Error('The quota has been exceeded'), { name: 'QuotaExceededError' });
    const entries = [
      { url: 'https://one.test/feed', name: 'One' },
      { url: 'https://two.test/feed', name: 'Two' },
      { url: 'https://three.test/feed', name: 'Three' },
    ];
    const h = await importEntries(entries, { failWrites: new Set([2, 3]), writeError: quota });
    expect(h.saved.map(s => s.url)).toEqual(['https://one.test/feed']);
    expect(h.toasts).toEqual([{ message: 'imported 1, skipped 0, failed to save 2', kind: 'err' }]);
    expect(h.published.filter(p => p.topic === 'storage.write-failed')).toHaveLength(2);
  });

  it('treats non-quota IndexedDB write errors as write failures, not item skips', async () => {
    const closed = Object.assign(new Error('database connection is closing'), { name: 'InvalidStateError' });
    const first = { url: 'https://first.test/feed', name: 'First' };
    const second = { url: 'https://second.test/feed', name: 'Second' };
    const h = await importEntries([first, second], { failWrites: new Set([1]), writeError: closed });
    expect(h.saved.map(s => s.url)).toEqual([second.url]);
    expect(h.toasts).toEqual([{ message: 'imported 1, skipped 0, failed to save 1', kind: 'err' }]);
    expect(h.published).toEqual([]);
  });

  it('keeps validation failures item-local and does not blame storage', async () => {
    const malformed = { url: 'https://bad.test/\uD800', name: 'Bad' };
    const good = { url: 'https://good.test/feed', name: 'Good' };
    const h = await importEntries([malformed, good]);
    expect(h.saved.map(s => s.url)).toEqual([good.url]);
    expect(h.toasts).toEqual([{ message: 'imported 1, skipped 1', kind: 'ok' }]);
    expect(h.published).toEqual([]);
  });
});
