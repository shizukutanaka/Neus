// Neus — file.text() 3入口のサイズ上限を実ブラウザで検証する。
//
// ここで見るのは DOMParser/JSON ではなく input → change handler → read guard という
// **実際の配線**である。巨大ファイルそのものを 256MiB 分転送するとテストが重いので、
// 小さな正当ファイルの File.size だけを上限超に見せる。File.size は読み込み前判定の
// 入力そのものなので、これで「size を見て text() を呼ばない」性質を直接検査できる。
// 対照群として、同じ内容を通常サイズのまま渡した場合は従来どおり取り込めることも見る。

import { test, expect } from '@playwright/test';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join, extname } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.opml': 'application/xml' };

let server, base;
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const p = (req.url || '/').split('?')[0];
    const file = join(root, p === '/' ? 'index.html' : p.replace(/^\/+/, ''));
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end('nf'); }
  });
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => new Promise(r => server.close(r)));

const CAPS = {
  opml: 1 * 1024 * 1024,
  dossier: 16 * 1024 * 1024,
  backup: 256 * 1024 * 1024,
};

async function openApp(page) {
  await page.addInitScript(() => {
    window.__fileTextCalls = 0;
    const original = File.prototype.text;
    File.prototype.text = function () {
      window.__fileTextCalls++;
      return original.call(this);
    };
  });
  await page.goto(`${base}/index.html`, { waitUntil: 'load' });
  // Onboarding is shown only after Store.init() completes, so it is also the DB-ready signal.
  await page.waitForSelector('#onboarding.show', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('#onboarding')?.classList.remove('show'));
}

async function chooseFile(page, selector, { name, mime, content, declaredSize }) {
  return page.evaluate(({ selector, name, mime, content, declaredSize }) => {
    const input = document.querySelector(selector);
    const file = new File([content], name, { type: mime });
    if (declaredSize !== undefined) Object.defineProperty(file, 'size', { value: declaredSize });
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    const sizeBeforeDispatch = file.size;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return sizeBeforeDispatch;
  }, { selector, name, mime, content, declaredSize });
}

const textCalls = (page) => page.evaluate(() => window.__fileTextCalls);

async function storeCount(page, store) {
  return page.evaluate((storeName) => new Promise((resolve, reject) => {
    const req = indexedDB.open('neus-v1');
    req.onsuccess = () => {
      const tx = req.result.transaction([storeName], 'readonly');
      const count = tx.objectStore(storeName).count();
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
    };
    req.onerror = () => reject(req.error);
  }), store);
}

async function putEvent(page, ev) {
  return page.evaluate((event) => new Promise((resolve, reject) => {
    const req = indexedDB.open('neus-v1');
    req.onsuccess = () => {
      const tx = req.result.transaction(['events'], 'readwrite');
      tx.objectStore('events').put(event);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }), ev);
}

const event = (id = 'ev-1') => ({
  id, timestamp: 1700000000000, publishedAt: 1700000000000,
  source: { id: 's1', type: 'rss', name: 'Example', url: 'https://example.test/feed' },
  content: { title: `title ${id}`, snippet: 'snippet', summary: undefined, body: undefined },
  meta: { autoTags: [], userTags: [], score: 50, lang: 'en', author: 'tester' },
  user: {}, state: { read: false, starred: false, archived: false, exported: false }, links: [],
  url: `https://example.test/${id}`, hash: `hash-${id}`,
});

const OPML = `<?xml version="1.0"?><opml version="2.0"><body><outline type="rss" text="Example" xmlUrl="https://example.test/feed"/></body></opml>`;
const dossier = () => JSON.stringify({
  app: 'neus', kind: 'word-dossier', schema: 2,
  word: { term: 'rust', lang: 'en', sources: {} },
  items: [event('dossier-ev')],
});
const backup = () => JSON.stringify({
  version: '1.0', exportedAt: '2026-01-01T00:00:00.000Z', app: 'neus',
  counts: { events: 1, sources: 0, words: 0 }, events: [event('backup-ev')], sources: [], words: [], settings: {},
});

test.describe('file size caps — oversized files fail before file.text()', () => {
  test('OPML over 1MiB is refused with size and limit, and nothing is read or imported', async ({ page }) => {
    await openApp(page);
    const seenSize = await chooseFile(page, '#opml-file', { name: 'big.opml', mime: 'application/xml', content: OPML, declaredSize: CAPS.opml + 1 });
    expect(seenSize).toBe(CAPS.opml + 1);
    await expect(page.locator('#toast')).toContainText('OPML file is too large', { timeout: 3000 });
    await expect(page.locator('#toast')).toContainText('limit 1MB');
    expect(await textCalls(page)).toBe(0);
    expect(await storeCount(page, 'sources')).toBe(0);
  });

  test('dossier over 16MiB is refused with size and limit, and nothing is read or imported', async ({ page }) => {
    await openApp(page);
    await chooseFile(page, '#word-import-file', { name: 'big.json', mime: 'application/json', content: dossier(), declaredSize: CAPS.dossier + 1 });
    await expect(page.locator('#toast')).toContainText('dossier JSON file is too large', { timeout: 3000 });
    await expect(page.locator('#toast')).toContainText('limit 16MB');
    expect(await textCalls(page)).toBe(0);
    expect(await storeCount(page, 'words')).toBe(0);
    expect(await storeCount(page, 'events')).toBe(0);
  });

  test('backup over 256MiB is refused before confirmation, and existing data is untouched', async ({ page }) => {
    await openApp(page);
    await putEvent(page, event('pre-existing'));
    await chooseFile(page, '#restore-file', { name: 'big.json', mime: 'application/json', content: backup(), declaredSize: CAPS.backup + 1 });
    await expect(page.locator('#toast')).toContainText('backup file is too large', { timeout: 3000 });
    await expect(page.locator('#toast')).toContainText('limit 256MB');
    expect(await textCalls(page)).toBe(0);
    expect(await page.locator('#modal-confirm.show').count()).toBe(0);
    expect(await storeCount(page, 'events')).toBe(1);
  });
});

test.describe('file size caps — ordinary files still import (control group)', () => {
  test('a normal OPML file is read and imports its source', async ({ page }) => {
    await openApp(page);
    await chooseFile(page, '#opml-file', { name: 'small.opml', mime: 'application/xml', content: OPML });
    await expect.poll(() => storeCount(page, 'sources'), { timeout: 5000 }).toBe(1);
    expect(await textCalls(page)).toBe(1);
  });

  test('a normal dossier JSON is read and imports its word and item', async ({ page }) => {
    await openApp(page);
    await chooseFile(page, '#word-import-file', { name: 'small.json', mime: 'application/json', content: dossier() });
    await expect.poll(() => storeCount(page, 'words'), { timeout: 5000 }).toBe(1);
    await expect.poll(() => storeCount(page, 'events'), { timeout: 5000 }).toBe(1);
    expect(await textCalls(page)).toBe(1);
  });

  test('a normal backup JSON is read and restores after confirmation', async ({ page }) => {
    await openApp(page);
    await chooseFile(page, '#restore-file', { name: 'small.json', mime: 'application/json', content: backup() });
    await expect(page.locator('#modal-confirm')).toHaveClass(/show/, { timeout: 5000 });
    await page.click('#confirm-ok');
    await expect.poll(() => storeCount(page, 'events'), { timeout: 8000 }).toBe(1);
    expect(await textCalls(page)).toBe(1);
  });
});
