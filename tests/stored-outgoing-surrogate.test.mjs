// Neus — stored note fields and outgoing LLM prompts must not split surrogate pairs.
//
// The caps are intentionally still 280/4000 UTF-16 code units. The defect was narrower:
// when the cap fell inside an astral character, raw slice retained only its high surrogate,
// then either persisted that ill-formed string or transmitted it to a BYOK provider.
// These tests exercise the real functions extracted from index.html, not mirrors.

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const CONFIG = evaluate(extractConst('CONFIG'), ['CONFIG']).CONFIG;
const helpers = evaluate(
  [
    extractFunction('capUtf16Units'),
    extractFunction('verdictOf'),
    extractFunction('verdictNotePatch'),
    extractFunction('falsifierPatch'),
  ].join('\n'),
  ['capUtf16Units', 'verdictOf', 'verdictNotePatch', 'falsifierPatch']);

async function promptContentFor(body) {
  const requests = [];
  const fetch = async (_url, init) => {
    requests.push(init);
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'summary' } }] }) };
  };
  const Store = {
    getSetting: async (key) => key === 'byok'
      ? { enabled: true, provider: 'openai' }
      : null,
    putSetting: async () => {},
  };
  const Summarizer = evaluate(extractConst('Summarizer'), ['Summarizer'], {
    CONFIG,
    capUtf16Units: helpers.capUtf16Units,
    localDateKey: () => '2026-12-17',
    Store,
    getApiKey: async () => 'test-key',
    Bus: { publish: () => {} },
    fetch,
  }).Summarizer;

  const result = await Summarizer.summarize({
    id: 'e1',
    content: { title: 'boundary', body },
  });
  expect(result).toBe('summary');
  expect(requests).toHaveLength(1);
  const payload = JSON.parse(requests[0].body);
  const prompt = payload.messages[0].content;
  const marker = '\n\nContent:\n';
  expect(prompt).toContain(marker);
  return prompt.slice(prompt.indexOf(marker) + marker.length);
}

describe('LLM prompt content truncation surrogate safety', () => {
  it('drops the isolated high surrogate when unit 4000 splits an emoji', async () => {
    const out = await promptContentFor('a'.repeat(3999) + '😀' + 'tail');
    expect(out).toBe('a'.repeat(3999));
    expect(out.isWellFormed()).toBe(true);
  });

  it('keeps a complete pair that ends exactly at the 4000-unit boundary', async () => {
    const out = await promptContentFor('a'.repeat(3998) + '😀' + 'tail');
    expect(out).toBe('a'.repeat(3998) + '😀');
    expect(out.isWellFormed()).toBe(true);
  });

  it('still truncates ordinary 4001-unit input to 4000 units', async () => {
    const out = await promptContentFor('x'.repeat(4001));
    expect(out).toBe('x'.repeat(4000));
    expect(out.isWellFormed()).toBe(true);
  });

  it('leaves ordinary short text byte-identical', async () => {
    const out = await promptContentFor('short 😀 text');
    expect(out).toBe('short 😀 text');
    expect(out.isWellFormed()).toBe(true);
  });
});

describe('stored note truncation surrogate safety', () => {
  const cases = [
    [
      'drops the isolated high surrogate when unit 280 splits an emoji',
      'a'.repeat(279) + '😀' + 'tail',
      'a'.repeat(279),
    ],
    [
      'keeps a complete pair that ends exactly at the 280-unit boundary',
      'a'.repeat(278) + '😀' + 'tail',
      'a'.repeat(278) + '😀',
    ],
    [
      'still truncates ordinary 281-unit input to 280 units',
      'x'.repeat(281),
      'x'.repeat(280),
    ],
    [
      'leaves ordinary short text byte-identical',
      'short 😀 text',
      'short 😀 text',
    ],
  ];

  it.each(cases)('verdict note: %s', (_label, input, expected) => {
    const patch = helpers.verdictNotePatch({ verdict: { status: 'answered', note: '' } }, input);
    expect(patch.verdict.note).toBe(expected);
    expect(patch.verdict.note.isWellFormed()).toBe(true);
  });

  it.each(cases)('falsifier: %s', (_label, input, expected) => {
    const patch = helpers.falsifierPatch({ falsifier: '' }, input);
    expect(patch.falsifier).toBe(expected);
    expect(patch.falsifier.isWellFormed()).toBe(true);
  });
});

describe('stored/outgoing truncation wiring', () => {
  it('routes all three real paths through capUtf16Units without changing their caps', () => {
    const html = source();
    expect(html).toContain("replace('{content}',capUtf16Units(ev.content.body||ev.content.snippet||'',4000))");
    expect(extractFunction('verdictNotePatch')).toContain('capUtf16Units((newText||\'\').trim(),280)');
    expect(extractFunction('falsifierPatch')).toContain('capUtf16Units((newText||\'\').trim(),280)');
    expect(html).not.toContain("(ev.content.body||ev.content.snippet||'').slice(0,4000)");
    expect(html).not.toContain("(newText||'').trim().slice(0,280)");
  });
});
