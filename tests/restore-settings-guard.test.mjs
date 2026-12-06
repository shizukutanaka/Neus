// Neus — restore must reject malformed lang / auto-sync / onboarding-done settings
// before replacing data. The real validators are extracted from index.html rather than mirrored here.

import { describe, it, expect } from 'vitest';
import { extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

const DICT = { ja: {}, en: {} };
const CONFIG = {
  syncIntervals: { '1h': 3600, '6h': 21600, '12h': 43200, '24h': 86400 },
};
const validLangSource = extractFunction('validLang');
const validAutoSyncSource = extractFunction('validAutoSync');
const validOnboardingDoneSource = extractFunction('validOnboardingDone');
const { validLang, validAutoSync, validOnboardingDone } = evaluate(
  [validLangSource, validAutoSyncSource, validOnboardingDoneSource].join('\n'),
  ['validLang', 'validAutoSync', 'validOnboardingDone'],
  { DICT, CONFIG }
);

describe('validLang — accepted shapes', () => {
  it('accepts the supported languages', () => {
    expect(validLang('ja')).toBe(true);
    expect(validLang('en')).toBe(true);
  });

  it('accepts unset settings', () => {
    expect(validLang(undefined)).toBe(true);
    expect(validLang(null)).toBe(true);
  });
});

describe('validLang — malformed shapes are rejected whole', () => {
  it('rejects non-strings', () => {
    expect(validLang(123)).toBe(false);
    expect(validLang({})).toBe(false);
    expect(validLang([])).toBe(false);
    expect(validLang(true)).toBe(false);
  });

  it('rejects strings that are not DICT keys', () => {
    expect(validLang('fr')).toBe(false);
    expect(validLang('')).toBe(false);
    expect(validLang('__proto__')).toBe(false);
  });
});

describe('validAutoSync — accepted shapes', () => {
  it('accepts the normal saved format', () => {
    expect(validAutoSync({ enabled: true, interval: '6h', notify: false })).toBe(true);
  });

  it('accepts unset settings and objects without optional fields', () => {
    expect(validAutoSync(undefined)).toBe(true);
    expect(validAutoSync(null)).toBe(true);
    expect(validAutoSync({})).toBe(true);
  });

  it('accepts every configured interval key', () => {
    for (const interval of Object.keys(CONFIG.syncIntervals)) {
      expect(validAutoSync({ enabled: true, interval, notify: true }), interval).toBe(true);
    }
  });

  it('does not reject unknown extra fields, for forward compatibility', () => {
    expect(validAutoSync({ enabled: false, interval: '1h', notify: false, futurePreference: true })).toBe(true);
  });
});

describe('validAutoSync — malformed shapes are rejected whole', () => {
  it('rejects non-object settings', () => {
    expect(validAutoSync('bad')).toBe(false);
    expect(validAutoSync(42)).toBe(false);
    expect(validAutoSync(true)).toBe(false);
    expect(validAutoSync([])).toBe(false);
  });

  it('rejects string boolean flags', () => {
    expect(validAutoSync({ enabled: 'false', interval: '6h', notify: false })).toBe(false);
    expect(validAutoSync({ enabled: 'true', interval: '6h', notify: false })).toBe(false);
    expect(validAutoSync({ enabled: false, interval: '6h', notify: 'false' })).toBe(false);
    expect(validAutoSync({ enabled: false, interval: '6h', notify: 1 })).toBe(false);
  });

  it('rejects intervals outside CONFIG.syncIntervals', () => {
    expect(validAutoSync({ enabled: true, interval: '30m', notify: false })).toBe(false);
    expect(validAutoSync({ enabled: true, interval: 3600, notify: false })).toBe(false);
    expect(validAutoSync({ enabled: true, interval: '__proto__', notify: false })).toBe(false);
  });
});

describe('validOnboardingDone — accepted shapes', () => {
  it('accepts booleans and unset settings', () => {
    expect(validOnboardingDone(true)).toBe(true);
    expect(validOnboardingDone(false)).toBe(true);
    expect(validOnboardingDone(undefined)).toBe(true);
    expect(validOnboardingDone(null)).toBe(true);
  });
});

describe('validOnboardingDone — malformed shapes are rejected whole', () => {
  it('rejects truthy non-booleans that would suppress onboarding', () => {
    expect(validOnboardingDone('false')).toBe(false);
    expect(validOnboardingDone(1)).toBe(false);
    expect(validOnboardingDone('true')).toBe(false);
    expect(validOnboardingDone({})).toBe(false);
    expect(validOnboardingDone([])).toBe(false);
  });
});

describe('restore wiring — settings validation', () => {
  it('validates all three settings before replaceAll can write them', () => {
    const replaceAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(replaceAt).toBeGreaterThan(-1);
    for (const guard of [
      "!validLang(dump.settings['lang'])",
      "!validAutoSync(dump.settings['auto-sync'])",
      "!validOnboardingDone(dump.settings['onboarding-done'])",
    ]) {
      const guardAt = html.indexOf(guard);
      expect(guardAt, guard).toBeGreaterThan(-1);
      expect(guardAt, guard).toBeLessThan(replaceAt);
    }
  });

  it('refuses malformed settings wholesale rather than importing parts of them', () => {
    expect(html).toContain("if(dump.settings&&'lang'in dump.settings&&!validLang(dump.settings['lang'])){");
    expect(html).toContain("if(dump.settings&&'auto-sync'in dump.settings&&!validAutoSync(dump.settings['auto-sync'])){");
    expect(html).toContain("if(dump.settings&&'onboarding-done'in dump.settings&&!validOnboardingDone(dump.settings['onboarding-done'])){");
  });

  it('uses the required bilingual error toasts', () => {
    expect(html).toContain("'バックアップの言語設定が不正です':'backup has malformed language settings'");
    expect(html).toContain("'バックアップの自動取得設定が不正です':'backup has malformed auto-sync settings'");
    expect(html).toContain("'バックアップのオンボーディング状態が不正です':'backup has malformed onboarding state'");
  });

  it('uses DICT and CONFIG.syncIntervals as the authorities', () => {
    expect(validLangSource).toContain('Object.prototype.hasOwnProperty.call(DICT,l)');
    expect(validAutoSyncSource).toContain('Object.prototype.hasOwnProperty.call(CONFIG.syncIntervals,s.interval)');
  });
});
