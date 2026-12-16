# LANE-CHECKPOINT — neus-putsource-ingress

状態: 完了

## 完了済み
- 作業ツリー確認: `lane/neus-putsource-ingress`、起点 `main 441b3f8`。
- Store.putSource の定義・呼び出し経路・既存入口ガードを調査。
- 是正前の ingress 実測(Chromium + IndexedDB)を確認。
- 実害セルの是正を実装:
  - Store.putSource を共通 validSource 経由に変更。
  - unsafe URL の `#` 化回避、欠落/型違い必須フィールド拒否。
  - name の cap 共通適用、孤立サロゲート拒否。
  - source URL に 2048 字の濫用上限。
  - enabled / addedAt / type / etag / lastModified の型検査、etag/lastModified は fetch header に載せられる値へ限定。
  - sources list の id を escapeAttr 化(HTML-bearing id が markup 化しないことを確認)。
- CSP hash 再計算済み(`npm run build:csp`)。
- 対象 unit: `tests/putsource-ingress.test.mjs` + restore 関連2件、62 passed。
- 対象 browser: `tests/browser-putsource-ingress.spec.mjs`、5 passed。

## 現在
- 実装、是正、対象テスト、unit 全走、静的検査、REPORT.md 作成まで完了。

## 残り
- commit / push

## 調査メモ(確定した呼び出し経路)
- 新規作成: 手動追加 / OPML import / onboarding preset。いずれも URL 重複を `findSourceByUrl` で避け、OPML と手動は `safeHref` 相当で scheme を見る。
- 更新: RSS の validator 保存(etag/lastModified)、連続失敗時の enabled=false。
- 復元: `Store.putSource` ではなく `Store.replaceAll`、事前に `validSource` と重複 id 検査。
- Plugin API は read-only(`window.neus` は listSources のみで putSource なし)。

## ingress 実測(是正前、Chromium + IndexedDB)
- `Store.putSource` 自体は keyPath/clone の制約だけを見る生の IDB 境界だった: null/primitive/id欠落/object id は DataError、function は DataCloneError。
- 一方、id が valid key なら配列・空文字列 id・数値 id・url欠落/数値・name欠落/数値・enabled/addedAt の型違い・javascript: URL・孤立サロゲート・1MiB name・100k URL・1MiB extra payload・循環参照まで保存された。
- 同 id の put は上書き(更新経路に必要)、同 URL 別 id は重複保存された。
- 復元側 validSource 実測: name の型違いは拒否、長すぎる name は 300 へ切詰め。ただし javascript:/空 URL は `#` へ黙って化けて受理、enabled/addedAt/etag/lastModified/type の型違いは受理。
- 生成経路の差異: OPML は `capTitle(p.name)` 済み、復元も cap 済みだが、手動追加だけ `new URL(url).hostname` を無 cap で保存していた。URL parser は長大ホスト名も受理するため、300 字の source.name 契約を実際に迂回できた。


## 最終検証
- 対象 unit: 3 files / 62 tests passed。
- 対象 browser: 5 tests passed。
- unit 全走: 124 files / 2042 tests passed。
- `npm run check`: passed。
- browser 全走は base でも再現する settings modal/BYOK 8件と lighthouse 1件が残る。base `441b3f8` クリーン展開で beta-flows 33 passed / 8 failed、lighthouse realistic score 80 < 90 を確認し、9件ともレーン非起因と切り分けた。
