# FEATURE-MAP.md — Neus 機能地図

Neus（個人情報ハブ）の全機能・到達方法・識別子の地図。曖昧なバグ報告から該当箇所へ辿るための資料。
値はすべて現行コード（`index.html` / `_worker.js` / `sw.js` / `desktop/main.mjs` / `manifest.json`）から起こした実測で、裏が取れないものは「未確認」と明記する。再測定の手順は末尾の「確かめ方」。

構成の要点: アプリ本体は `index.html` 1ファイル（全 UI と全ロジックがインライン）。ビュー切替は再描画方式で、状態は `currentView`、描画入口は `renderView()`。永続化は IndexedDB（`CONFIG.dbName` = `neus-v1`）。

## 1. 機能一覧

### 1.1 ヘッダーとナビゲーション

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 全文検索 | ヘッダーの検索欄に入力 | `#search-input`、`search(query, limit=100)` | 入力すると SEARCH ビューが出現。N-gram 索引（`CONFIG.ftsGram` = 2）＋ IDF 重み、`CONFIG.ftsScoreMin` = 0.4 未満は除外 |
| 一括取得（POLL） | ヘッダーの POLL ボタン | `#btn-poll`（クリックハンドラは `index.html` 内） | 登録ソース全件＋単語ウォッチ収集を実行。オフライン時は無効化される |
| 溢れメニュー | ヘッダーの ☰ ボタン | `#btn-menu` / `#overflow-menu` | 中身は SOURCES / WORDS / KEYWORDS / STATS / VAULT / SETTINGS の6項目 |
| ビュー切替タブ | ナビのタブ | `.nav button[data-view]`（値: `inbox` / `all` / `starred` / `archived` / `later` / `resurface` / `words` / `digest` / `search`） | 件数バッジは `#cnt-inbox` `#cnt-all` `#cnt-starred` `#cnt-archived` `#cnt-later` `#cnt-words` `#cnt-search`。描画先は `#view` |
| フィルタ表示 | タグ・ソースで絞ると出現 | `#filter-bar` / `#filter-clear` | DIGEST のタグ・ソースクリックでもここへ入る |

### 1.2 ビュー（イベント一覧と派生ビュー）

| ビュー | 内容 | 識別子 | 備考 |
|---|---|---|---|
| INBOX | 未処理の新着 | `data-view="inbox"`（既定ビュー、`currentView` 初期値） | |
| ALL | 全イベント | `data-view="all"` | 描画上限 `CONFIG.maxViewItems` = 50件 |
| STARRED | スター済み | `data-view="starred"` | 長期コレクション用 |
| ARCHIVED | アーカイブ済み | `data-view="archived"` | |
| LATER | あとで読むキュー | `data-view="later"` | STARRED と独立した時限キュー |
| RESURFACE | 放置された既読の再浮上 | `#nav-resurface`、`pickResurface(events)` | 放置の下限7日・重みピーク30日・一度に最大5件（`CONFIG.resurfaceAfterMs` / `resurfacePeakMs` / `resurfaceMax`） |
| WORDS | 単語ドシエ一覧 | `#nav-words`、`renderWords()` | §1.5 参照 |
| DIGEST | 過去24時間の集計 | `#nav-digest`、`renderDigest()` | 集計窓は `Date.now()-24*60*60*1000`。Top 3（スコア＋要約＋未読優先）、頻出タグ Top 8、アクティブソース Top 5、週次トレンド7日分（`Array(7)`、ローカル暦日バケット） |
| SEARCH | 検索結果 | `#nav-search`（検索中のみ表示） | クエリを消すと INBOX へ戻る |

### 1.3 カード操作（イベント1件への操作）

| 操作 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 既読切替 | カードの READ / UNREAD ボタン | `data-act="read"` | |
| スター切替 | カードの STAR / UNSTAR ボタン | `data-act="star"` | 興味学習の正例になる |
| アーカイブ切替 | カードの ARCHIVE / UNARCH ボタン | `data-act="archive"` | 興味学習の負例になる |
| あとで読む切替 | カードの LATER / UNLATER ボタン | `data-act="later"` | |
| Vault 書出 | カードの VAULT ボタン | `data-act="vault"` | 書出済みは `done` 表示 |
| 詳細を開く | カードのタイトル / DETAIL | `data-act="detail"`、`openDetailModal(ev)` | §1.4 参照 |
| スワイプ操作 | カードを左右スワイプ（モバイル） | `#view` の `touchstart` ハンドラ、`swipeCard` | 右 = スター、左 = アーカイブ |
| 元に戻す | 操作直後の UNDO バー | `#undo-bar` / `#undo-btn` | |
| キーボード操作 | `j`/`k` 移動、`Enter`/`o` 詳細、`s`/`e`/`r`/`v`/`l` 状態切替、`/`/`f` 検索、`p` POLL、`g i`/`g a`/`g s` ビュー移動、`?` ヘルプ、`Esc` 閉じる | `document` の `keydown` ハンドラ `onKey`、ヘルプは `#modal-shortcuts` / `#shortcuts-tbody` | |

### 1.4 詳細モーダル

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| メモ・引用・タグの編集 | カード詳細を開く | `#modal-detail`、`#user-note`、`#user-quote`、`#tag-input`、`#detail-save` | タグは Enter で追加（`bindDetailTagInput()`） |
| 要約の再実行 | 詳細の再要約ボタン | `#detail-resummarize`、`summarize(ev)` | BYOK 設定時のみ意味を持つ |
| クリップボードへコピー | 詳細のコピーボタン | `#detail-copy`、`data-act="copy"` | |
| Vault 書出 | 詳細の VAULT ボタン | `#detail-vault` | |
| 関連アイテム | 詳細内に自動表示 | `CONFIG.relatedMax` = 3件 | 辿れる関連の上限 |

### 1.5 単語ウォッチ（Watchword）と探究

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 単語の追加 | メニュー WORDS → 単語を入力して ADD | `#btn-words`、`#modal-words`、`#word-input`、`#word-add`、`openWordsModal()` | 収集ソースは9種のトグル `#wsrc-wikipedia` `#wsrc-news` `#wsrc-reddit` `#wsrc-hn` `#wsrc-arxiv` `#wsrc-qiita` `#wsrc-zenn` `#wsrc-hatena` `#wsrc-github` |
| 収集ソースの初期値 | 単語追加モーダルを開いた時点 | `defaultSources()` | 言語で異なる。JA: Wikipedia / Google News / Qiita / Zenn / Hatena が ON。EN: Wikipedia / Google News / Reddit / HN が ON。arXiv と GitHub は両言語とも OFF（opt-in） |
| 収集の実行 | 登録時と POLL 時 | `collectOne(word)` / `collectAll()`、`#word-collect-all`（`data-wact="collectall"`） | 集めたアイテムには `word:{単語}` タグが付く |
| ドシエ出力 | WORDS ビューの各単語カード | `data-wact="md"` / `data-wact="json"` / `data-wact="vault"` / `data-wact="copy"`、`exportWordDossier(word, md)` | Vault 書出先は `{Vault}/neus/words/{slug}-{id8}.md`。JSON ドシエは `kind:'word-dossier', schema:2` |
| ドシエ取込 | WORDS モーダルの IMPORT | `#word-import` / `#word-import-file` | 形式検証あり（`kind` と `word` を確認） |
| 全単語の Vault 書出 | WORDS モーダル | `#word-export-all`（`data-wact="exportall"`） | |
| 事前の考え（prior belief） | 単語の登録・編集時 | `#word-prior`、`#lbl-word-prior` | 認識変化の出発点として記録 |
| 問い（questions） | 単語カード | `data-wact="addq"` / `saveq` / `delq` / `refineq` / `resolveq` | 問いの追加・推敲・解決を記録 |
| 裁決（verdict） | 単語カード | `data-wact="setverd"` / `editverd` / `savevn`、`verdictOf(word)`、`nextVerdict(status)`、`VERDICT_DEFS` | 状態は `open`（探究中）→ `converging`（収束中）→ `answered`（解決）、および `suspended`（保留）の4種 |
| 反証条件（falsifier） | 単語カード | `data-wact="editfals"` / `savefals` / `clearwf`、`falsifierPatch(word, text)`、`falsifierHits(word, events)` | 以後の収集物を文字 bigram 被覆で走査し、該当しうるアイテムを検出（Falsifier Watch） |
| 自問プロンプト（elenchus） | 単語カード | `data-wact="reexamine"` / `suggest` / `reviewed` | 結論に対して別角度の問いを返す |

### 1.6 ソース管理と取り込み

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| ソース追加 | メニュー SOURCES → URL を貼って ADD | `#btn-sources`、`#modal-sources`、`#src-url`、`#src-add`、`openSourcesModal()`、`#sources-list` | RSS / Atom URL |
| OPML 取込・出力 | SOURCES モーダル | `#opml-import` / `#opml-file` / `#opml-export` | 取込ファイルは `.opml` / `.xml` |
| ブックマークレット | SOURCES モーダルの BOOKMARKLET | `#bookmarklet-btn`、`#bookmarklet-area`、`#bm-copy` | 配布文は `bookmarklet.js`。取り込み先 URL のプレースホルダは `YOUR_NEUS_URL` |
| Share Target | スマホの共有メニューから Neus を選ぶ（PWA） | `manifest.json` の `share_target`（`action: "/"`、GET、`share_title` / `share_text`） | Web/PWA 版のみ |
| プリセットソース | 初回ウィザード STEP 4 | `CONFIG.presetSources` | Hacker News / GitHub Blog / Cloudflare Blog / Dev.to / AWS Blog の5件 |

### 1.7 キーワードルール

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| WATCH / BLOCK ルール編集 | メニュー KEYWORDS | `#btn-keywords`、`#modal-keywords`、`openKeywordsModal()` | WATCH 側 `#kw-watch-chips` / `#kw-watch-action` / `#kw-watch-notify`（一致時に OS 通知）、BLOCK 側 `#kw-block-chips` / `#kw-block-action` |
| 高度なルール（JSON） | KEYWORDS モーダルの Advanced | `#kw-adv-input`、`#kw-adv-err` | `mode` は contains / exact / prefix / suffix / word / regex、`scope` は title / snippet / summary / tags / source / all、WATCH の action は highlight / star / tag、B
...[truncated 5438 chars]