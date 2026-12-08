// Neus — restore must reject backups whose collections contain duplicate ids.
// Without the guard, Store.replaceAll writes with `put`, so later records silently
// overwrite earlier ones: the restored count falls short of the backup and the
// completion toast (dump.events.length) overstates what was imported. The real
// validator is extracted from index.html rather than mirrored here.

import { describe, it, expect } from 'vitest';
import { extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

const hasDuplicateIdsSource = extractFunction('hasDuplicateIds');
const { hasDuplicateIds } = evaluate(hasDuplicateIdsSource, ['hasDuplicateIds']);

describe('hasDuplicateIds — pure function', () => {
  it('returns true when ids repeat', () => {
    expect(hasDuplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'a' }])).toBe(true);
    expect(hasDuplicateIds([{ id: 'x' }, { id: 'x' }])).toBe(true);
  });

  it('returns false when all ids are unique', () => {
    expect(hasDuplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe(false);
    expect(hasDuplicateIds([{ id: 'a' }])).toBe(false);
  });

  it('returns false for an empty array', () => {
    expect(hasDuplicateIds([])).toBe(false);
  });

  it('ignores elements without a string id, as shape validation owns those', () => {
    // validEvent / validSource / validWord already reject records lacking a string id,
    // so this function must not double-report them as duplicates of each other.
    expect(hasDuplicateIds([{}, {}])).toBe(false);
    expect(hasDuplicateIds([{ id: 1 }, { id: 1 }])).toBe(false);
    expect(hasDuplicateIds([{ id: 'a' }, {}, { id: 'a' }])).toBe(true);
  });

  it('is a pure function with no external dependencies', () => {
    expect(hasDuplicateIdsSource).not.toContain('CONFIG');
    expect(hasDuplicateIdsSource).not.toContain('DICT');
  });
});

describe('restore wiring — duplicate id guards', () => {
  it('checks all three collections before replaceAll can write them', () => {
    const replaceAt = html.indexOf('await Store.replaceAll({events:dump.events');
    expect(replaceAt).toBeGreaterThan(-1);
    for (const guard of [
      'hasDuplicateIds(dump.events)',
      'hasDuplicateIds(dump.sources)',
      'hasDuplicateIds(dump.words)',
    ]) {
      const guardAt = html.indexOf(guard);
      expect(guardAt, guard).toBeGreaterThan(-1);
      expect(guardAt, guard).toBeLessThan(replaceAt);
    }
  });

  it('runs the duplicate checks after shape validation and before the confirm dialog', () => {
    const shapeAt = html.indexOf('!dump.events.every(validEvent)');
    const dupAt = html.indexOf('hasDuplicateIds(dump.events)');
    const confirmAt = html.indexOf("if(!await confirmAsync(t('backup.confirm')))return;");
    expect(shapeAt).toBeGreaterThan(-1);
    expect(dupAt).toBeGreaterThan(-1);
    expect(confirmAt).toBeGreaterThan(-1);
    expect(dupAt).toBeGreaterThan(shapeAt);
    expect(dupAt).toBeLessThan(confirmAt);
  });

  it('guards sources and words behind the same Array.isArray checks as shape validation', () => {
    expect(html).toContain('if(Array.isArray(dump.sources)&&hasDuplicateIds(dump.sources)){');
    expect(html).toContain('if(Array.isArray(dump.words)&&hasDuplicateIds(dump.words)){');
  });

  it('uses the required bilingual error toasts in the malformed-data family', () => {
    expect(html).toContain("'バックアップのイベントデータにidの重複があります':'backup events have duplicate ids'");
    expect(html).toContain("'バックアップのソースデータにidの重複があります':'backup sources have duplicate ids'");
    expect(html).toContain("'バックアップの単語データにidの重複があります':'backup words have duplicate ids'");
  });

  it('rejects the backup wholesale with an err toast, never silently deduping', () => {
    const dupAt = html.indexOf('hasDuplicateIds(dump.events)');
    const line = html.slice(dupAt, html.indexOf('\n', dupAt));
    expect(line).toContain("toast(");
    expect(line).toContain("'err'");
    expect(line).toContain('return;');
    // No silent dedup path anywhere in the restore flow.
    const handler = html.slice(html.indexOf("$('#restore-file').addEventListener"));
    expect(handler).not.toContain('dedup');
    expect(handler).not.toContain('new Set(dump.events');
  });
});
