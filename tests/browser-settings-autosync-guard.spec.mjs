// Neus — settings modal isolation from optional AutoSync introspection (real browser)
//
// periodicSync.getTags() is display-only introspection for the status line. Chromium's
// headless shell can expose the API but reject getTags() with UnknownError; the modal must
// still open and fall back to "not registered" instead of letting the optional feature
// cancel the core settings UI.

import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createServer } from 'http';
import { readFileSync, existsSync, statSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
};

let server, baseURL;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let path = decodeURIComponent(req.url.split('?')[0]);
    if (path === '/') path = '/index.html';
    const file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404); res.end('not found'); return;
    }
    const ext = path.slice(path.lastIndexOf('.'));
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Service-Worker-Allowed': '/',
    });
    res.end(readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  baseURL = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('settings modal opens when periodicSync.getTags rejects', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    const text = m.text();
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.googleapis|fonts\.gstatic|favicon/i.test(text)) {
      errors.push('console: ' + text);
    }
  });

  await page.addInitScript(() => {
    if ('PeriodicSyncManager' in window) {
      Object.defineProperty(window.PeriodicSyncManager.prototype, 'getTags', {
        configurable: true,
        value: () => Promise.reject(new DOMException('Unknown error.', 'UnknownError')),
      });
    }
  });

  await page.goto(baseURL + '/index.html?test=1');
  await page.waitForFunction(() => window.__neus !== undefined, { timeout: 8000 });
  const periodicProbe = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const supported = !!(reg && 'periodicSync' in reg);
    if (!supported) return { supported, getTagsRejected: false };
    try {
      await reg.periodicSync.getTags();
      return { supported, getTagsRejected: false };
    } catch (e) {
      return { supported, getTagsRejected: e?.name === 'UnknownError' };
    }
  });
  expect(periodicProbe).toEqual({ supported: true, getTagsRejected: true });

  await page.evaluate(async () => {
    try { await window.__neus.Store.putSetting('onboarding-done', true); } catch {}
    document.querySelector('#onboarding')?.classList.remove('show');
  });
  await page.click('#btn-menu');
  await page.click('#btn-settings');

  await expect(page.locator('#modal-settings')).toHaveClass(/show/, { timeout: 6000 });
  await expect(page.locator('#sync-status')).toHaveText(/not registered|未登録/);
  await expect(page.locator('#set-lang')).not.toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-settings')).not.toHaveClass(/show/);
  expect(errors).toEqual([]);
});
