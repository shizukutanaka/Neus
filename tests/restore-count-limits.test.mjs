// Neus — 復元の「件数」には上限を置かないこと、そして「1件の大きさ」の上限は
// 取り込みと復元で同じであることを固定する。
//
// ## 実測 (実物の検証関数と FTSIndex を index.html から抽出して Node で測定)
//   - 形の検証と重複 id チェックは 100,000 件でも線形で軽い (検証 約0.3秒 / 重複 約0.4秒)。
//     JSON.parse は 182MB・100,000 件のファイルで 約2秒。
//   - 支配的なのは FTS rebuild で 約0.7ms/件。これは復元固有の費用ではなく、
//     蓄積したデータ全般に毎回の起動で掛かる費用で、round 85 が実 Chromium で
//     測定・記録済みの設計特性 (約7KB/件、20,000 件で検索 9.1ms、メモリ増は
//     「欠陥ではなく記録されていなかった設計特性」と判定済み)。
//
// ## 判断: 件数上限は置かない
//   1. 件数そのものは正しさの契約を破らない。壊すのは形の不正で、それは既存の
//      検証群 (validEvent / validSource / validWord / hasDuplicateIds) が担う。
//   2. 製品は量を件数ではなく容量で管理する設計: StorageGuard が quota 85% で
//      書き出し済みアーカイブを退避し、表示は maxViewItems でページングされる。
//      件数の不変条件は製品のどこにも無い。
//   3. 「永久に貯め続ける」製品の正当な長期利用 (数万〜十万件) を拒否しない
//      上限値の根拠になる定数が repo 内に無い。恣意的な上限は、復元 = 回復の
//      経路で利用者自身の正当なバックアップを拒否するという最悪の結果を招く。
//   4. 収集で溜めた同じデータが合法で、復元で持ち込むと違法、という非対称は
//      成り立たない。件数が問題になるなら、それは全データに対する索引側の
//      設計課題であって、復元の入口で弾く話ではない。
//
// ## 一方で、1件の大きさの上限欠落は実害だった (こちらは直した)
//   取り込み時の上限 (title は capTitle で 300、snippet はパーサの 500 切り詰め) は
//   全ての生成経路の不変条件で、アプリ自身が書き出したバックアップは常に範囲内にある。
//   ところが復元とドシエ取り込みの validEvent は上限を見ておらず、細工したファイルの
//   1件 (title+snippet で 10MB) が素通りした。実測ではその1件の FTS add だけで
//   1.5秒 / heap +108MB — tests/fts-scaling-envelope が固定する「1文書の gram 数は
//   有界」という前提が、入る経路によって崩れていた。取り込みと同じく拒否ではなく
//   切り詰めで揃える (アプリ自身のデータは範囲内なので切り詰めは決して発動しない)。
//   summary は生成側 (Summarizer) が文字数で切っていないため対象外。

import { describe, it, expect } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();

const { validEvent } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('isStrArray'), extractConst('optStrArray'), extractConst('optNum'), extractFunction('capTitle'), extractFunction('capUtf16Units'), extractConst('validEvent')].join('\n'),
  ['validEvent'], { CONFIG: { titleMaxChars: 300 } });
const { validSource } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractFunction('capTitle'), extractConst('validSource')].join('\n'),
  ['validSource'], { CONFIG: { titleMaxChars: 300, sourceUrlMaxChars: 2048 } });
const { validWord } = evaluate(
  [extractConst('safeHref'), extractConst('isObj'), extractConst('optNum'), extractConst('validWord')].join('\n'),
  ['validWord']);
const { hasDuplicateIds } = evaluate(extractFunction('hasDuplicateIds'), ['hasDuplicateIds']);

const baseEvent = () => ({
  id: 'e1', timestamp: 1, hash: 'h1', url: 'https://example.test/a',
  content: { title: 'title', snippet: 'snippet' },
  source: { id: 's1', type: 'rss', name: 'source' },
  meta: { autoTags: [], userTags: [], score: 50, keywordMatched: { watch: ['rust'], block: [] } },
  user: {}, state: { read: false, starred: false, archived: false }, links: [],
});

describe('restore applies the ingest per-item text caps (truncation, not rejection)', () => {
  it('caps an over-long title at CONFIG.titleMaxChars, like every creation path', () => {
    const ev = baseEvent();
    ev.content.title = 'x'.repeat(5000);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.title).toHaveLength(300);
  });

  it('caps an over-long snippet at the parsers’ 500', () => {
    const ev = baseEvent();
    ev.content.snippet = 'y'.repeat(5000);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.snippet).toHaveLength(500);
  });

  it('leaves at-bound and ordinary values byte-identical (an app-written backup never trips the caps)', () => {
    const ev = baseEvent();
    ev.content.title = 't'.repeat(300);
    ev.content.snippet = 's'.repeat(500);
    expect(validEvent(ev)).toBe(true);
    expect(ev.content.title).toBe('t'.repeat(300));
    expect(ev.content.snippet).toBe('s'.repeat(500));
    const plain = baseEvent();
    expect(validEvent(plain)).toBe(true);
    expect(plain.content).toEqual({ title: 'title', snippet: 'snippet' });
  });

  it('does not invent a title for events that omit one', () => {
    const ev = baseEvent();
    delete ev.content.title;
    expect(validEvent(ev)).toBe(true);
    expect('title' in ev.content).toBe(false);
  });

  it('the caps live in validEvent itself, so both restore and dossier import get them', () => {
    const fn = extractConst('validEvent');
    expect(fn).toContain('capTitle(ev.content.title)');
    expect(fn).toContain('capUtf16Units(ev.content.snippet,500)');
  });
});

describe('no count ceiling on restore collections (decision, pinned)', () => {
  // Sizes are above the round-85 measured envelope (20,000 events) on purpose:
  // a legitimate long-term backup must still validate end to end.
  const N_EVENTS = 30000, N_SOURCES = 3000, N_WORDS = 6000;
  const events = Array.from({ length: N_EVENTS }, (_, i) => ({
    id: 'ev' + i, timestamp: 1700000000000 + i, content: { title: 't' + i, snippet: 's' },
    source: { id: 's' + (i % 100) }, state: {}, meta: {},
  }));
  const sources = Array.from({ length: N_SOURCES }, (_, i) => ({ id: 's' + i, url: 'https://example.test/' + i }));
  const words = Array.from({ length: N_WORDS }, (_, i) => ({ id: 'w' + i, term: 'term' + i, normalized: 'term' + i }));

  it('the validators accept a large well-formed backup in full', () => {
    expect(events.every(validEvent)).toBe(true);
    expect(sources.every(validSource)).toBe(true);
    expect(words.every(validWord)).toBe(true);
  });

  it('the duplicate-id check stays exact at scale', () => {
    expect(hasDuplicateIds(events)).toBe(false);
    expect(hasDuplicateIds(sources)).toBe(false);
    expect(hasDuplicateIds(words)).toBe(false);
    const withDup = events.slice();
    withDup.push({ ...events[0] });
    expect(hasDuplicateIds(withDup)).toBe(true);
  });

  it('the restore handler imposes no count rejection and no silent truncation', () => {
    const start = html.indexOf("$('#restore-file').addEventListener('change'");
    const writeAt = html.indexOf('await Store.replaceAll(', start);
    expect(start).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(start);
    const handler = html.slice(start, writeAt);
    // No comparison of a collection's length against any bound before the write…
    expect(handler).not.toMatch(/dump\.(events|sources|words)\.length\s*(?:>|>=|===?\s*\d)/);
    expect(handler).not.toMatch(/MAX_(EVENTS|SOURCES|WORDS)|maxEvents|maxSources|maxWords/);
    // …and no re-slicing of a collection down to a bound either.
    expect(handler).not.toMatch(/dump\.(events|sources|words)\s*=\s*[^;\n]*\.slice\(/);
    // All three collections still reach the atomic write whole.
    expect(html.slice(writeAt, writeAt + 160)).toContain('events:dump.events');
    expect(html.slice(writeAt, writeAt + 160)).toContain('sources:dump.sources||[]');
    expect(html.slice(writeAt, writeAt + 160)).toContain('words:dump.words||[]');
  });
});
