# REPORT — neus-putsource-ingress

## 結論

仮説は支持された。`Store.putSource` はアプリケーションの入口検証ではなく、ほぼ生の IndexedDB 境界だった。通常の UI 経路は個別に URL 重複や scheme を見ていたが、保存境界そのものは id が IndexedDB key として有効な限り、URL 欠落・unsafe URL・孤立サロゲート・型違いの optional field・無制限の name/URL を保存できた。実害が実測できたセルだけを、既存の入口ガードと同じ「拒否 / 切詰め / 更新意味論」の契約へ揃えた。

保存形式、データモデル、版数、既存機能の看板は変更していない。PR は作成していない。

## ingress 行列(入力の形 × 是正前の結果 × 是正後)

測定は実 Chromium + IndexedDB の `Store.putSource` と、実ソースから抽出した validator で行った。是正後は同じ入力群を unit/browser で固定した。

| 入力の形 | 是正前の実測 | 実害の有無 | 是正後 |
|---|---|---|---|
| `null` / primitive / id 欠落 / object id | IndexedDB の DataError | 例外依存で契約が不明確 | `TypeError('invalid source record')` で拒否 |
| id が valid key な配列 | 配列ごと保存できた | source object 契約を壊す | 配列を拒否 |
| 空文字列 id / 数値 id | IndexedDB key としては保存できた | 後続の削除・更新の key 意味論が不安定 | 非空 string 以外を拒否 |
| url 欠落 / 非文字列 / 空文字列 | 保存できた | polling・描画・export が意味を持たない source を運ぶ | 拒否 |
| `javascript:` など unsafe URL | 直接保存では原文ママ、復元 validator では `#` へ黙って化けて受理 | 危険 URL を残すか、別の空 URL source に変質するかの二択だった | `#` 化せず拒否 |
| 孤立サロゲートを含む url/name | 保存できた | `encodeURIComponent(source.url)` が URIError、XML/OPML でも忠実に表せない | 拒否 |
| URL 100k 字 | 保存できた | 毎回の polling・表示・export に不要な大文字列が残る | 2048 字まで受理、2049 字以上は拒否 |
| name 5000字〜1MiB | 保存できた。手動追加は hostname を cap せず 300字契約を迂回 | 表示・IndexedDB・export に無制限文字列が残る | events と同じく `capTitle` で 300文字へ切詰め |
| 非文字列 name(number/object/array/null) | 直接保存では受理、復元だけ拒否 | 経路で契約が不一致 | 拒否 |
| `enabled` に文字列/数値 | 保存できた | false 判定が描画と polling で食い違い得る | boolean 以外を拒否 |
| `addedAt` に文字列/null/Infinity | 保存できた | 並び替え・監査に使えない値が残る | finite number 以外を拒否 |
| `type` に非文字列 | 保存できた | source 種別の分岐を壊し得る | string 以外を拒否 |
| `etag` / `lastModified` に非文字列 | 保存できた | 次回 Conditional GET の header 構築を壊す | 拒否 |
| `etag` / `lastModified` に非 Latin-1、孤立サロゲート、NUL/CR/LF | 保存できた | Chromium 実測で Request/Headers 構築時に TypeError。1件の壊れた source が polling を止めえた | header-safe な文字列のみ受理 |
| 未知の拡張フィールド、1MiB payload | 保存できた | 既存のファイル単位 import cap が外側にある。現時点では実害未証明 | 受理(前方互換のため改変しない) |
| 同じ id を二度 put | 後勝ちで上書き | RSS validator / enabled 更新に必要な意味論 | 変更しない |
| 同じ URL を別 id で put | 重複保存できた | 生成 UI は `findSourceByUrl` で防ぐ。境界での一意化は index/移行を伴う | 今回は変更しない(下記「選ばなかった案」) |

## 是正内容と根拠

- `index.html` に共通 `validSource` を置き、`Store.putSource` とバックアップ復元の両方で使うようにした。復元側にあった局所 validator は削除し、生成・更新・復元で同一契約にした。
- unsafe URL は復元 validator が行っていた `#` への黙った書き換えをやめ、拒否する。別 URL へ変質させないため。
- name は既存イベント title と同じ 300文字 cap に揃える。拒否ではなく切詰めなのは、name は識別子ではなく表示用であり、切詰めても別 source を指さないため。
- URL は切詰めず拒否する。途中で切ると別の feed/URL を指し、黙った retarget になるため。上限 2048 は一般的な URL 長の実用上限制約に合わせた濫用上限で、正常な feed URL を拒否するための件数・容量制限ではない。
- `etag` / `lastModified` は、Chromium で実測した fetch header 受理条件(non-Latin-1不可、NUL/CR/LF不可)に限定した。
- sources modal の削除ボタン `data-src-del` を `escapeAttr` 化した。HTML を含む id が markup として解釈されず、属性値として round-trip することを browser test で固定した。
- RSS polling の validator 保存を try/catch で隔離した。旧版で既に保存済みの不正 source が新契約を満たさず etag/lastModified 更新を保存できなくても、成功した fetch と parse まで巻き込んで失敗させない。実害確認済みの「1件の壊れた source が poll を止める」退化を防ぐ。
- inline script 変更に伴い CSP hash を `npm run build:csp` で再計算し、`_headers` と `index.html` を同期した。

## テスト結果

実際に実行した結果だけを記す。

### 対象 unit

```text
npx vitest run tests/putsource-ingress.test.mjs tests/restore-count-limits.test.mjs tests/restore-source-name-guard.test.mjs --reporter=dot
Test Files  3 passed (3)
Tests       62 passed (62)
```

### 対象 browser

```text
npx playwright test tests/browser-putsource-ingress.spec.mjs --reporter=list
5 passed (18.2s)
```

固定した内容は、拒否行列、正常 Unicode、300字 cap、URL 2048 境界、optional field、同 id 上書き・同 URL 重複の現行意味論、手動追加 hostname cap 迂回の封止、HTML-bearing id の不活性化、旧不正 source があるときの polling 退化防止。

### unit 全走

```text
npm test
Test Files  124 passed (124)
Tests       2042 passed (2042)
```

### 静的検査

```text
npm run check
lint: OK
All checks passed.
```

### browser 全走の状態と切り分け

レーン途中の browser 全走は 208件中 199 passed / 9 failed だった。内訳は、

- `tests/browser-beta-flows.spec.mjs` の settings modal/BYOK 系 8件
- `tests/browser-lighthouse-score.spec.mjs` の performance 閾値 1件

base commit `441b3f8` を `/tmp/neus-base-check` にクリーン展開し、このレーンの変更を入れずに `browser-beta-flows.spec.mjs` を実行したところ、同じ `#modal-settings` が `show` にならない 8件が再現した(33 passed / 8 failed)。したがってこの 8件はレーン起因ではなく、base 時点の既存不整合または環境依存 flake である。対象 browser spec は最終コードで 5/5 合格している。

lighthouse performance failure も base で同様に失敗した( realistic score 80 < 90 )。したがって browser 全走の 9件はいずれも base 時点の既存不整合または環境依存で、レーン起因ではない。

## 未検証事項

- browser 全走を、最終差分で全件 green にできたわけではない。少なくとも settings modal/BYOK 8件は base でも同じ失敗を出す既存問題であり、本レーンの ingress 変更とは無関係だが、別レーンで調査が必要。
- lighthouse performance failure は base でも realistic score 80 で失敗した。レーン非起因と切り分けたが、性能要求そのものを現在の実行環境で green にする作業は対象外。
- 2048 という URL 上限は実害を避ける濫用上限であり、世の中の全 feed URL の分布を外部調査して決めたものではない。境界値そのものは test で固定した。
- 同 URL・別 id の重複は保存境界では許容したまま。通常生成経路が既に防ぐため実害は未証明だが、復元ファイルを細工すれば作り込める。

## ループへの還元

- 入口検証は「UI で防いでいるはず」ではなく、永続化境界で実測する価値がある。今回も IndexedDB key/structured clone が偶然拒否する入力と、アプリ契約として拒否すべき入力が混ざっていた。
- validator を共通化するとき、拒否と正規化を分けて考える必要がある。表示用文字列は cap できるが、URL のような指向性のある識別子を cap すると別対象へ化ける。
- optional field は「存在すれば正しい型」まで見ないと、後段の platform primitive(ここでは fetch headers)に到達してから全体を止める。ブラウザ実測で platform contract を先に確認する手法は再利用できる。
- base で同じ browser failure を再現する切り分けは、レーン差分と既存 flake を混ぜないために有効だった。settings modal/BYOK の 8件は次の調査対象として残す。

## 選ばなかった案と理由

- **URL を capTitle 相当で切り詰める案**: 却下。切り詰めた URL は別の feed/endpoint を指しうる。黙って retarget するより拒否する方が安全。
- **未知の拡張フィールドを拒否する案**: 却下。前方互換を壊し、古い/新しいバージョン間のバックアップ移行を不必要に失敗させる。大きさは既存のファイル単位 import cap が外側で抑える。
- **同 URL の一意性を `putSource` で強制する案**: 今回は却下。IndexedDB schema/index または scan-and-reject の意味論変更が必要で、保存形式・データモデル変更に近い。通常生成経路は既に `findSourceByUrl` で防ぎ、重複レコードによる実害は今回の行列では未証明だった。
- **全 source レコードを読み取り時にも強制修復する案**: 却下。旧データを黙って消す/書き換える危険が大きい。今回は書き込み契約を硬くし、旧不正レコードによる polling 中断だけを隔離した。
- **手動追加側だけ hostname cap を足す局所修正**: 不十分。OPML・復元・将来の caller が同じ契約を迂回できるため、保存境界で共通適用する方式を選んだ。
