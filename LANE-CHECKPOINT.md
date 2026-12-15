# LANE-CHECKPOINT

状態: 完了

- 経路の実測: 3入口とも変更前は `file.text()` 全文読みで、読む前のサイズ判定は無し。
  - OPML: `#opml-import` → `#opml-file` change → `file.text()` → `OPML.parse` → `Store.putSource`
  - ドシエ: `#word-import` → `#word-import-file` change → `WordExporter.importJson` → `file.text()` → `JSON.parse` / `wordFromImport`
  - 復元: `#stats-restore` → `#restore-file` change → `file.text()` → `JSON.parse` → validators → `Store.replaceAll`
- 実装: `readFileTextCapped` を追加し、OPML 1MiB / ドシエ 16MiB / バックアップ 256MiB を `File.size` で読込前判定。上限超は実サイズと上限付きの JA/EN メッセージで失敗。
- 検証:
  - `npx vitest run tests/file-import-size-cap.test.mjs`: 13/13 pass
  - `npm test`: 122 files / 1,998 tests pass (`origin/main` は 121 files。本レーン追加の unit file は +1、追加テストは +13)
  - `npx playwright test --config playwright.config.mjs tests/browser-file-import-size-cap.spec.mjs`: 6/6 pass
  - 関連 browser specs (`browser-opml-parse` / `browser-restore-atomicity` / `browser-functional`): 39/39 pass
  - `npm run check`: pass (CSP hash 同期・lint・HTML/CSP 検査)
