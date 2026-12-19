// Neus — backup collection containers must be the arrays/objects the exporter writes.
// `null` is especially dangerous because it is valid JSON and truthy checks do not
// distinguish it from a missing legacy key: the old restore treated it as an empty
// collection, so a hand-edited backup could silently drop every source, word, or setting.

import { describe, it, expect } from 'vitest';
import { extractConst, evaluate, source } from './helpers/from-source.mjs';

const { validBackupEnvelope, validBackupContainers } = evaluate(
  [extractConst('isObj'), extractConst('validBackupEnvelope'), extractConst('validBackupContainers')].join('\n'),
  ['validBackupEnvelope', 'validBackupContainers']);

const base = () => ({ app: 'neus', events: [], sources: [], words: [], settings: {} });


describe('backup envelope shape', () => {
  it('rejects JSON null without dereferencing it', () => {
    expect(() => validBackupEnvelope(null)).not.toThrow();
    expect(validBackupEnvelope(null)).toBe(false);
  });

  it.each([
    ['an array', []],
    ['a string', 'neus'],
    ['a number', 1],
    ['the wrong app marker', { app: 'other', events: [] }],
    ['events as an object', { app: 'neus', events: {} }],
  ])('rejects %s', (_label, dump) => {
    expect(validBackupEnvelope(dump)).toBe(false);
  });

  it('accepts the exporter envelope', () => {
    expect(validBackupEnvelope({ app: 'neus', events: [] })).toBe(true);
  });
});

describe('backup collection container shape', () => {
  it('accepts the exporter-written shape byte-identically', () => {
    const dump = base();
    expect(validBackupContainers(dump)).toBe(true);
    expect(dump).toEqual(base());
  });

  it.each([
    ['sources is null', 'sources', null],
    ['sources is an object', 'sources', {}],
    ['sources is a string', 'sources', '[]'],
    ['words is null', 'words', null],
    ['words is an object', 'words', {}],
    ['words is a number', 'words', 1],
    ['settings is null', 'settings', null],
    ['settings is an array', 'settings', []],
    ['settings is a string', 'settings', '{}'],
  ])('rejects a backup when %s', (_label, key, value) => {
    const dump = base();
    dump[key] = value;
    expect(validBackupContainers(dump)).toBe(false);
  });

  it('keeps accepting older backups that omit the newer collections', () => {
    expect(validBackupContainers({ app: 'neus', events: [] })).toBe(true);
    expect(validBackupContainers({ app: 'neus', events: [], sources: [] })).toBe(true);
  });

  it('the rejected null shape is the one that used to become an empty collection', () => {
    expect(null || []).toEqual([]);
    const dump = base();
    dump.sources = null;
    expect(validBackupContainers(dump)).toBe(false);
  });

  it('runs before the atomic restore write', () => {
    const html = source();
    const validateAt = html.indexOf('if(!validBackupContainers(dump))');
    const writeAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });
});
