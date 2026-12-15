import { test, expect } from '@playwright/test';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join, extname } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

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

async function openApp(page) {
  await page.goto(`${base}/index.html?test=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__neus !== undefined, { timeout: 10000 });
  await page.evaluate(() => document.querySelector('#onboarding')?.classList.remove('show'));
}

async function putSourceResult(page, expression) {
  return page.evaluate(async (expr) => {
    const { Store } = window.__neus;
    const value = eval(expr);
    try {
      const key = await Store.putSource(value);
      const stored = await Store.getSource(key);
      return {
        outcome: 'accepted', keyType: typeof key,
        idType: typeof stored?.id, urlType: typeof stored?.url,
        url: typeof stored?.url === 'string' ? stored.url.slice(0, 100) : String(stored?.url),
        nameType: typeof stored?.name,
        nameLength: typeof stored?.name === 'string' ? Array.from(stored.name).length : null,
        name: typeof stored?.name === 'string' ? stored.name.slice(0, 80) : String(stored?.name),
      };
    } catch (err) {
      return { outcome: 'rejected', error: err?.name || 'Error' };
    }
  }, expression);
}

test.describe('Store.putSource ingress matrix in real IndexedDB', () => {
  test('rejects malformed kinds, missing required fields, unsafe URLs, and malformed Unicode', async ({ page }) => {
    await openApp(page);
    const cases = [
      ['null', 'null'],
      ['primitive string', "'x'"],
      ['array with id', "Object.assign([],{id:'arr',url:'https://example.test/a'})"],
      ['missing id', "({url:'https://example.test/f'})"],
      ['empty id', "({id:'',url:'https://example.test/f'})"],
      ['numeric id', "({id:42,url:'https://example.test/f'})"],
      ['object id', "({id:{x:1},url:'https://example.test/f'})"],
      ['missing url', "({id:'missing-url',name:'x'})"],
      ['numeric url', "({id:'numeric-url',url:42})"],
      ['unsafe url', "({id:'unsafe-url',url:'javascript:alert(1)'})"],
      ['empty url', "({id:'empty-url',url:''})"],
      ['lone surrogate in name', "({id:'bad-name-encoding',url:'https://example.test/f',name:'bad\\uD800name'})"],
      ['lone surrogate in url', "({id:'bad-url-encoding',url:'https://example.test/bad\\uD800feed'})"],
      ['over-long url', "({id:'long-url',url:'https://example.test/'+'u'.repeat(2028)})"],
      ['string enabled', "({id:'bad-enabled',url:'https://example.test/f',enabled:'false'})"],
      ['string addedAt', "({id:'bad-addedAt',url:'https://example.test/f',addedAt:'1'})"],
      ['numeric type', "({id:'bad-type',url:'https://example.test/f',type:42})"],
      ['unicode etag', "({id:'bad-etag',url:'https://example.test/f',etag:'日本語'})"],
      ['CR in etag', "({id:'bad-etag-cr',url:'https://example.test/f',etag:'a\\rb'})"],
      ['object lastModified', "({id:'bad-lastmod',url:'https://example.test/f',lastModified:{x:1}})"],
    ];
    for (const [label, expression] of cases) {
      const result = await putSourceResult(page, expression);
      expect(result.outcome, label).toBe('rejected');
    }
  });

  test('accepts normal Unicode, caps over-long names, and preserves required update semantics', async ({ page }) => {
    await openApp(page);
    const normal = await putSourceResult(page, "({id:'normal',url:'https://example.test/f',name:'日本語 😀 𠮷',enabled:true,addedAt:1})");
    expect(normal).toMatchObject({ outcome: 'accepted', nameLength: 7, name: '日本語 😀 𠮷' });

    const longName = await putSourceResult(page, "({id:'long-name',url:'https://example.test/long',name:'n'.repeat(5000)})");
    expect(longName.outcome).toBe('accepted');
    expect(longName.nameLength).toBe(300);

    const urlAtCap = await putSourceResult(page, "({id:'url-at-cap',url:'https://example.test/'+'u'.repeat(2027),etag:'v1-é',lastModified:'Wed, 21 Oct 2015 07:28:00 GMT',type:'rss'})");
    expect(urlAtCap.outcome).toBe('accepted');

    const duplicate = await page.evaluate(async () => {
      const { Store } = window.__neus;
      await Store.putSource({ id: 'same-id', url: 'https://example.test/first', name: 'First' });
      await Store.putSource({ id: 'same-id', url: 'https://example.test/second', name: 'Second' });
      const overwritten = await Store.getSource('same-id');
      await Store.putSource({ id: 'url-a', url: 'https://example.test/same', name: 'A' });
      await Store.putSource({ id: 'url-b', url: 'https://example.test/same', name: 'B' });
      const list = await Store.listSources();
      return {
        overwrittenUrl: overwritten.url,
        sameUrlCount: list.filter(s => s.url === 'https://example.test/same').length,
      };
    });
    expect(duplicate.overwrittenUrl).toBe('https://example.test/second');
    expect(duplicate.sameUrlCount).toBe(2);
  });

  test('the manual-add route cannot bypass the source-name cap with an over-long hostname', async ({ page }) => {
    await openApp(page);
    await page.click('#btn-menu');
    await page.click('#btn-sources');
    const host = `${'a'.repeat(1000)}.com`;
    await page.fill('#src-url', `https://${host}/feed`);
    await page.click('#src-add');
    await expect.poll(() => page.evaluate(async () => {
      const found = await window.__neus.Store.findSourceByUrl(`https://${'a'.repeat(1000)}.com/feed`);
      return found ? Array.from(found.name).length : -1;
    }), { timeout: 5000 }).toBe(300);
  });

  test('an HTML-bearing id remains inert when the sources list renders it', async ({ page }) => {
    await openApp(page);
    const evilId = 'evil"><img src=x data-injected="yes">';
    await page.evaluate(async (id) => {
      await window.__neus.Store.putSource({ id, url: 'https://example.test/inert', name: 'inert' });
    }, evilId);
    await page.click('#btn-menu');
    await page.click('#btn-sources');
    await expect(page.locator('#modal-sources')).toHaveClass(/show/);
    await expect(page.locator('[data-injected]')).toHaveCount(0);
    const roundTripId = await page.locator('[data-src-del]').first().getAttribute('data-src-del');
    expect(roundTripId).toBe(evilId);
  });

  test('a pre-hardening over-long source still parses when its validator update cannot be saved', async ({ page }) => {
    await openApp(page);
    await page.route('**/neus-proxy.example.workers.dev/**', route => route.fulfill({
      status: 200,
      contentType: 'application/rss+xml',
      headers: { etag: '"legacy-v1"' },
      body: '<?xml version="1.0"?><rss version="2.0"><channel><title>c</title><item><title>legacy item</title><link>https://ex.test/legacy</link><description>d</description></item></channel></rss>',
    }));
    const result = await page.evaluate(async () => {
      const id = 'legacy-long-url';
      const url = `https://example.test/${'u'.repeat(3000)}`;
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('neus-v1');
        req.onsuccess = () => {
          const tx = req.result.transaction(['sources'], 'readwrite');
          tx.objectStore('sources').put({ id, url, name: 'legacy' });
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
      const count = await window.__neus.RSSPoller.fetchOne({ id, url, name: 'legacy' });
      const stored = await window.__neus.Store.getSource(id);
      return { count, hasEtag: Object.prototype.hasOwnProperty.call(stored, 'etag') };
    });
    expect(result).toEqual({ count: 1, hasEtag: false });
  });
});
