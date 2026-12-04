// Neus — restore must reject malformed BYOK settings before replacing data.
// The real validator is extracted from index.html rather than mirrored here.

import { describe, it, expect } from 'vitest';
import { extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

function byokKeys() {
  const at = html.indexOf('byokDefaults: {');
  expect(at, 'byokDefaults block found').toBeGreaterThan(-1);
  const block = html.slice(at, at + 2000);
  return [...block.matchAll(/^\s{4}([a-z0-9]+):\s*\{/gm)].map(m => m[1]);
}

const providerKeys = byokKeys();
const CONFIG = {
  byokDefaults: Object.fromEntries(
    providerKeys.map(k => [k, { model: 'test-model', endpoint: 'https://example.com' }])
  ),
};
const validByokSource = extractFunction('validByok');
const { validByok } = evaluate(validByokSource, ['validByok'], { CONFIG });

const validSettings = () => ({
  enabled: true,
  provider: 'anthropic',
  model: 'claude-haiku-4-5-20251001',
  budget: 100,
  encrypted: true,
  apiKey: 'encrypted-or-plaintext-key',
});

describe('validByok — accepted shapes', () => {
  it('accepts the normal saved format', () => {
    expect(validByok(validSettings())).toBe(true);
  });

  it('accepts unset settings', () => {
    expect(validByok(undefined)).toBe(true);
    expect(validByok(null)).toBe(true);
  });

  it('accepts settings without optional fields', () => {
    expect(validByok({})).toBe(true);
    expect(validByok({ enabled: false })).toBe(true);
    expect(validByok({ provider: 'anthropic', budget: 100 })).toBe(true);
  });

  it('accepts an explicitly undefined model, matching the save format', () => {
    expect(validByok({ ...validSettings(), model: undefined })).toBe(true);
  });

  it('accepts every provider declared in byokDefaults', () => {
    expect(providerKeys.length).toBeGreaterThan(0);
    for (const provider of providerKeys) {
      expect(validByok({ ...validSettings(), provider }), provider).toBe(true);
    }
  });

  it('keeps byokDefaults at the documented seven providers', () => {
    expect([...providerKeys].sort()).toEqual([
      'anthropic', 'gemini', 'gemma', 'glm', 'ollama', 'openai', 'qwen',
    ].sort());
  });

  it('does not reject unknown extra fields, for forward compatibility', () => {
    expect(validByok({ ...validSettings(), futurePreference: { nested: true } })).toBe(true);
  });
});

describe('validByok — malformed shapes are rejected whole', () => {
  it('rejects non-object settings', () => {
    expect(validByok('bad')).toBe(false);
    expect(validByok(42)).toBe(false);
    expect(validByok(true)).toBe(false);
    expect(validByok([])).toBe(false);
  });

  it('rejects a non-boolean enabled flag', () => {
    expect(validByok({ ...validSettings(), enabled: 'false' })).toBe(false);
    expect(validByok({ ...validSettings(), enabled: 'true' })).toBe(false);
    expect(validByok({ ...validSettings(), enabled: 1 })).toBe(false);
  });

  it('rejects an unknown provider', () => {
    expect(validByok({ ...validSettings(), provider: 'unknown-provider' })).toBe(false);
  });

  it('rejects a non-string provider', () => {
    expect(validByok({ ...validSettings(), provider: 42 })).toBe(false);
    expect(validByok({ ...validSettings(), provider: null })).toBe(false);
  });

  it('rejects a non-string model', () => {
    expect(validByok({ ...validSettings(), model: 42 })).toBe(false);
    expect(validByok({ ...validSettings(), model: null })).toBe(false);
  });

  it('rejects a non-numeric, non-finite, or negative budget', () => {
    expect(validByok({ ...validSettings(), budget: '100' })).toBe(false);
    expect(validByok({ ...validSettings(), budget: NaN })).toBe(false);
    expect(validByok({ ...validSettings(), budget: Infinity })).toBe(false);
    expect(validByok({ ...validSettings(), budget: -Infinity })).toBe(false);
    expect(validByok({ ...validSettings(), budget: -1 })).toBe(false);
  });

  it('accepts an explicit zero budget', () => {
    expect(validByok({ ...validSettings(), budget: 0 })).toBe(true);
  });

  it('rejects a non-boolean encrypted flag', () => {
    expect(validByok({ ...validSettings(), encrypted: 'false' })).toBe(false);
    expect(validByok({ ...validSettings(), encrypted: 1 })).toBe(false);
  });

  it('rejects a non-string apiKey', () => {
    expect(validByok({ ...validSettings(), apiKey: 42 })).toBe(false);
    expect(validByok({ ...validSettings(), apiKey: null })).toBe(false);
  });
});

describe('restore wiring — BYOK validation', () => {
  it('validates the setting before replaceAll can write it', () => {
    const guardAt = html.indexOf("!validByok(dump.settings['byok'])");
    const replaceAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(guardAt).toBeGreaterThan(-1);
    expect(replaceAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(replaceAt);
  });

  it('runs immediately after the interest-profile guard', () => {
    const interestGuardAt = html.indexOf("if(dump.settings&&'interest-profile'in dump.settings");
    const interestCloseAt = html.indexOf('\n  }\n', interestGuardAt);
    const byokGuardStart = html.indexOf("  if(dump.settings&&'byok'in dump.settings");
    expect(interestGuardAt).toBeGreaterThan(-1);
    expect(interestCloseAt).toBeGreaterThan(interestGuardAt);
    expect(byokGuardStart).toBe(interestCloseAt + '\n  }\n'.length);
  });

  it('uses the required bilingual error toast', () => {
    expect(html).toContain("'バックアップのBYOK設定が不正です':'backup has malformed BYOK settings'");
  });

  it('refuses malformed settings wholesale rather than importing parts of them', () => {
    expect(html).toContain("if(dump.settings&&'byok'in dump.settings&&!validByok(dump.settings['byok'])){");
  });

  it('uses CONFIG.byokDefaults as the provider authority', () => {
    expect(validByokSource).toContain('CONFIG.byokDefaults');
  });
});
