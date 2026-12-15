// Neus — capTitle のサロゲートペア分断防止
//
// String.length / String.slice は UTF-16 code unit 基準なので、上限境界に
// 絵文字や CJK Extension 漢字(𠮷など)が来ると high surrogate だけを残す。
// その壊れた title / source.name が表示・IndexedDB・FTS索引・export へ進む。
// titleMaxChars は「文字数」の上限なので、count と slice を Unicode code point
// 基準の反復へ揃える。ASCII/BMP の正常なタイトルでは挙動は従来どおり。

import { describe, it, expect } from 'vitest';
import { loadFunctions } from './helpers/from-source.mjs';

const CONFIG = { titleMaxChars: 300 };
const { capTitle } = loadFunctions(['capTitle'], { CONFIG });
const codePoints = (s) => Array.from(s).length;

describe('capTitle surrogate safety', () => {
  it('does not split a surrogate pair exactly at the cap boundary', () => {
    const input = 'a'.repeat(299) + '😀' + 'x'.repeat(100);
    const out = capTitle(input);
    expect(out).toBe('a'.repeat(299) + '😀');
    expect(codePoints(out)).toBe(CONFIG.titleMaxChars);
    expect(out.isWellFormed()).toBe(true);
  });

  it('counts an astral character as one character, not two UTF-16 units', () => {
    // 𠮷 (U+20BB7) is one visible character but two UTF-16 code units.
    // 250 of them exceed 300 code units, yet are well under the 300-character cap.
    const input = '𠮷'.repeat(250);
    expect(input.length).toBe(500);
    expect(capTitle(input)).toBe(input);
  });

  it('still caps at the configured number of characters for astral-only input', () => {
    const out = capTitle('😀'.repeat(301));
    expect(out).toBe('😀'.repeat(300));
    expect(codePoints(out)).toBe(CONFIG.titleMaxChars);
    expect(out.isWellFormed()).toBe(true);
  });

  it('leaves ordinary ASCII and Japanese titles byte-identical', () => {
    for (const input of ['ordinary headline', 'Rustの所有権とライフタイム入門', 'a'.repeat(300)]) {
      expect(capTitle(input)).toBe(input);
    }
  });
});
