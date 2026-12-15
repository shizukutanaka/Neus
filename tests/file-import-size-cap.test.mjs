// Neus — file.text() の3入口(OPML / ドシエ / 復元)は、読む前に byte 上限で止める。
//
// file.text() は呼んだ時点でファイル全体をメモリへ読む。したがって「読んでから
// 大きさを見る」ガードはメモリに対して無力で、round 83 が Worker で実測したのと同型。
// ここで固定する性質は2つ:
//   1. 上限超では File.text 相当の読み込みが一度も呼ばれない
//   2. 上限以下(境界値を含む)はバイト列をデコードした本文をそのまま返す
//
// 上限値は件数上限ではない。round 103 は復元の件数上限を実測のうえで置かないと決めた。
// ここでは「個人の情報収集で正当に到達しうる範囲」を外れ、タブのメモリを一度に圧迫する
// 入力だけを弾く。物差しは入口ごと:
//   - OPML: アプリの出力形で 300字名・200字URL でも約850B/件。1MiB は最坏形約1,200件、
//     典型形(30字名・80字URL、約190B/件)では約5,000件の購読リストに相当する。
//   - ドシエ: アプリのイベント形は典型約1.7KB/件、重い注記込みで約4.3KB/件。
//     16MiB はそれぞれ約10,000件 / 約3,900件を1単語へ入れる大きさ。
//   - 復元: round 103 が 100,000件・182MB のバックアップを検証済み。件数上限を置かない
//     判断と矛盾しないよう、256MiB だけはその実測 envelope に余裕を残す。

import { describe, it, expect, vi } from 'vitest';
import { extractConst, extractFunction, evaluate, source } from './helpers/from-source.mjs';

const html = source();
const { CONFIG } = evaluate(extractConst('CONFIG'), ['CONFIG']);
const { readFileTextCapped } = evaluate(extractFunction('readFileTextCapped'), ['readFileTextCapped']);
const messageSource = [extractFunction('formatByteSize'), extractFunction('fileTooLargeMessage')].join('\n');

const fakeFile = (size, text = 'x') => ({ size, text: vi.fn(async () => text) });

describe('readFileTextCapped — the cap binds before any bytes are read', () => {
  it('rejects size limit+1 without calling file.text()', async () => {
    const file = fakeFile(101, 'must not be read');
    await expect(readFileTextCapped(file, 100)).rejects.toMatchObject({
      code: 'file-too-large', size: 101, maxBytes: 100,
    });
    expect(file.text).not.toHaveBeenCalled();
  });

  it('accepts exactly the limit and returns the text unchanged', async () => {
    const file = fakeFile(100, 'boundary text');
    await expect(readFileTextCapped(file, 100)).resolves.toBe('boundary text');
    expect(file.text).toHaveBeenCalledOnce();
  });

  it('accepts an ordinary small file and returns the text unchanged', async () => {
    const file = fakeFile(3, 'abc');
    await expect(readFileTextCapped(file, 100)).resolves.toBe('abc');
  });
});

describe('per-entry byte ceilings are ordered by the amount each format legitimately carries', () => {
  it('uses product-scale caps: OPML 1MiB, dossier 16MiB, full backup 256MiB', () => {
    expect(CONFIG.opmlImportMaxBytes).toBe(1 * 1024 * 1024);
    expect(CONFIG.dossierImportMaxBytes).toBe(16 * 1024 * 1024);
    expect(CONFIG.backupRestoreMaxBytes).toBe(256 * 1024 * 1024);
  });

  it('keeps the caps ordered rather than using one size for unlike formats', () => {
    expect(CONFIG.opmlImportMaxBytes).toBeLessThan(CONFIG.dossierImportMaxBytes);
    expect(CONFIG.dossierImportMaxBytes).toBeLessThan(CONFIG.backupRestoreMaxBytes);
  });

  it('does not reject the 100,000-event / 182MB restore envelope already measured in round 103', () => {
    // SPEC records the unit as MB. Even read as MiB rather than decimal MB, 256MiB leaves headroom.
    expect(CONFIG.backupRestoreMaxBytes).toBeGreaterThan(182 * 1024 * 1024);
  });
});

describe('fileTooLargeMessage — refusal says why, with actual size and limit', () => {
  const load = (currentLang) => evaluate(messageSource, ['fileTooLargeMessage'], { CONFIG, currentLang }).fileTooLargeMessage;

  it('states the actual size and the cap in Japanese', () => {
    const msg = load('ja')('backup', 256 * 1024 * 1024 + 1);
    expect(msg).toContain('バックアップファイルが大きすぎます');
    expect(msg).toContain(`${256 * 1024 * 1024 + 1}バイト`);
    expect(msg).toContain('上限256MB');
  });

  it('states the actual size and the cap in English', () => {
    const msg = load('en')('opml', 1024 * 1024 + 512);
    expect(msg).toContain('OPML file is too large');
    expect(msg).toContain(`${1024 * 1024 + 512} bytes`);
    expect(msg).toContain('limit 1MB');
  });
});

describe('entry wiring — all three file inputs use their own cap before parsing', () => {
  it('no entry calls await file.text() directly anymore', () => {
    // The only remaining direct call is inside readFileTextCapped itself (`return file.text()`),
    // reached only after the size predicate has passed.
    expect(html.match(/await\s+file\.text\(\)/g)).toBeNull();
  });

  it('OPML reads through the OPML cap before OPML.parse', () => {
    const start = html.indexOf("$('#opml-file').addEventListener('change'");
    const end = html.indexOf("$('#opml-export')", start);
    const handler = html.slice(start, end);
    const readAt = handler.indexOf('readFileTextCapped(file,CONFIG.opmlImportMaxBytes)');
    const parseAt = handler.indexOf('OPML.parse(text)');
    expect(readAt).toBeGreaterThan(-1);
    expect(parseAt).toBeGreaterThan(readAt);
    expect(handler).toContain("fileTooLargeMessage('opml',file.size)");
  });

  it('dossier reads through the dossier cap before JSON.parse', () => {
    const start = html.indexOf('async importJson(file){');
    const end = html.indexOf('const word=wordFromImport(dump);', start);
    const handler = html.slice(start, end);
    expect(handler).toContain('JSON.parse(await readFileTextCapped(file,CONFIG.dossierImportMaxBytes))');
    expect(handler).toContain("fileTooLargeMessage('dossier',file.size)");
  });

  it('restore reads through the backup cap before JSON.parse and before any validation/destructive step', () => {
    const start = html.indexOf("$('#restore-file').addEventListener('change'");
    const readAt = html.indexOf('readFileTextCapped(file,CONFIG.backupRestoreMaxBytes)', start);
    const validateAt = html.indexOf('dump.events.every(validEvent)', start);
    const writeAt = html.indexOf('await Store.replaceAll(', start);
    expect(readAt).toBeGreaterThan(start);
    expect(validateAt).toBeGreaterThan(readAt);
    expect(writeAt).toBeGreaterThan(readAt);
    const handler = html.slice(start, validateAt);
    expect(handler).toContain("fileTooLargeMessage('backup',file.size)");
  });

  it('oversized files are reported as oversized, not misdiagnosed as invalid JSON/OPML', () => {
    // OPML has a nested parser-error branch; the oversized branch must return before the
    // outer generic import-failure toast. The two JSON entries use if/else, so the invalid-JSON
    // wording is unreachable for err.code === 'file-too-large'.
    const opmlAt = html.indexOf("fileTooLargeMessage('opml',file.size)");
    expect(html.slice(opmlAt - 140, opmlAt + 180)).toContain("if(err?.code==='file-too-large'){toast(fileTooLargeMessage('opml',file.size),'err');return;}");
    expect(html.slice(opmlAt, opmlAt + 220)).toContain("console.error('[opml-import]',err);");

    for (const [kind, invalid] of [
      ['dossier', 'JSONを解析できません'],
      ['backup', '不正なJSONです'],
    ]) {
      const kindAt = html.indexOf(`fileTooLargeMessage('${kind}',file.size)`);
      const around = html.slice(Math.max(0, kindAt - 140), kindAt + 180);
      expect(around).toContain(`if(err?.code==='file-too-large')toast(fileTooLargeMessage('${kind}',file.size),'err');else toast(currentLang==='ja'?'${invalid}'`);
    }
  });
});
