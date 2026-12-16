import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const { validSource } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractFunction('capTitle'), extractConst('validSource')].join('\n'),
  ['validSource'], { CONFIG: { titleMaxChars: 300, sourceUrlMaxChars: 2048 } });

const base = () => ({
  id: 's1', url: 'https://example.test/feed', name: 'Example', enabled: true, addedAt: 1,
});
const urlOfLength = (len) => `https://example.test/${'u'.repeat(len - 'https://example.test/'.length)}`;

describe('validSource ingress matrix', () => {
  it('accepts a normal source without changing it', () => {
    const src = base();
    expect(validSource(src)).toBe(true);
    expect(src).toEqual(base());
  });

  it('accepts Unicode text that is well-formed, including astral characters', () => {
    const src = { ...base(), name: '日本語 😀 𠮷' };
    expect(validSource(src)).toBe(true);
    expect(src.name).toBe('日本語 😀 𠮷');
  });

  it.each([
    ['null', null],
    ['a primitive', 'x'],
    ['an array', Object.assign([], { id: 's1', url: 'https://example.test/f' })],
    ['missing id', { url: 'https://example.test/f' }],
    ['empty id', { ...base(), id: '' }],
    ['numeric id', { ...base(), id: 42 }],
    ['object id', { ...base(), id: { x: 1 } }],
    ['missing url', { id: 's1', name: 'x' }],
    ['numeric url', { ...base(), url: 42 }],
    ['unsafe url', { ...base(), url: 'javascript:alert(1)' }],
    ['empty url', { ...base(), url: '' }],
  ])('rejects %s', (_label, src) => {
    expect(validSource(src)).toBe(false);
  });

  it('does not rewrite an unsafe URL into the shared placeholder "#"', () => {
    const src = { ...base(), url: 'javascript:alert(1)' };
    validSource(src);
    expect(src.url).toBe('javascript:alert(1)');
  });

  it.each([
    ['name', 'bad\uD800name'],
    ['url', 'https://example.test/bad\uD800feed'],
  ])('rejects a lone surrogate in %s', (field, value) => {
    expect(validSource({ ...base(), [field]: value })).toBe(false);
  });

  it.each([
    ['number', 42],
    ['object', { x: 1 }],
    ['array', ['x']],
    ['null', null],
  ])('rejects a non-string name (%s)', (_label, name) => {
    expect(validSource({ ...base(), name })).toBe(false);
  });

  it('truncates an over-long string name at the shared character cap', () => {
    const src = { ...base(), name: 'n'.repeat(5000) };
    expect(validSource(src)).toBe(true);
    expect(src.name).toBe('n'.repeat(300));
    expect(Array.from(src.name)).toHaveLength(300);
  });

  it('accepts a source URL at the configured boundary and rejects one character beyond it', () => {
    const atCap = { ...base(), url: urlOfLength(2048) };
    expect(atCap.url).toHaveLength(2048);
    expect(validSource(atCap)).toBe(true);

    const beyondCap = { ...base(), url: urlOfLength(2049) };
    expect(beyondCap.url).toHaveLength(2049);
    expect(validSource(beyondCap)).toBe(false);
    expect(beyondCap.url).toHaveLength(2049); // reject, never truncate into a different feed
  });

  it.each([
    ['enabled', 'false'],
    ['enabled', 0],
    ['addedAt', '1'],
    ['addedAt', null],
    ['addedAt', Infinity],
    ['type', 42],
    ['etag', 42],
    ['etag', '日本語'],
    ['etag', 'bad\uD800value'],
    ['etag', 'a\rb'],
    ['etag', 'a\nb'],
    ['etag', 'a\0b'],
    ['lastModified', { x: 1 }],
    ['lastModified', '日本語'],
  ])('rejects a type-confused or header-unsafe optional field (%s)', (field, value) => {
    expect(validSource({ ...base(), [field]: value })).toBe(false);
  });

  it('accepts well-formed optional fields, including Latin-1 header values', () => {
    const src = {
      ...base(), type: 'rss', etag: 'v1-é', lastModified: 'Wed, 21 Oct 2015 07:28:00 GMT',
    };
    expect(validSource(src)).toBe(true);
  });

  it('leaves unknown extension fields untouched for forwards compatibility', () => {
    const src = { ...base(), futureField: { nested: ['json', 1, null] } };
    expect(validSource(src)).toBe(true);
    expect(src.futureField).toEqual({ nested: ['json', 1, null] });
  });

  it('keeps legacy-tolerant optional fields absent rather than inventing them', () => {
    const src = base();
    delete src.name;
    delete src.enabled;
    delete src.addedAt;
    expect(validSource(src)).toBe(true);
    expect('name' in src).toBe(false);
    expect('enabled' in src).toBe(false);
    expect('addedAt' in src).toBe(false);
  });
});

describe('putSource ingress wiring', () => {
  it('the persistence method applies the same validator instead of relying on each caller', () => {
    const start = html.indexOf('async putSource(src)');
    expect(start).toBeGreaterThan(-1);
    const body = html.slice(start, start + 180);
    expect(body).toContain('validSource(src)');
  });
});
