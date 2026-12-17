# recflow

<p align="center">
  <img src="docs/images/title.png" width="760" alt="Chrome専用RPAソフト、作ってみた recflow Studio">
</p>

**Chrome の Recorder で録った操作を「部品」にして、分岐・ループ・CSV の繰り返し付きの自動化を組み立てる RPA ツールです。**
npm もインストールも不要。Windows 標準の部品だけで、職場の PC でも動きます。

| できること | |
|---|---|
| 🎥 **録る** | Chrome に最初から入っている Recorder で、普段どおり操作して JSON に書き出す |
| 🔁 **使い回す** | 入力値を `{{row.name}}` の枠に変えて、CSV の行の数だけ繰り返す |
| 🔀 **組み立てる** | 条件分岐・繰り返し・エラー処理を、GUI のブロックをドラッグして積む |
| ▶ **実行する** | ボタン1つで Chrome / Edge が動き、結果 CSV とスクショを保存 |
| 📦 **持ち込む** | Node.js 同梱の ZIP を展開するだけ。npm・管理者権限は不要 |

## デモ（1分）

<p align="center">
  <img src="docs/images/demo.gif" width="860" alt="recflow Studio のデモ：ブロックで組み立てて、CSV の会員を一括登録する">
</p>

ログインの録画 → CSV の行ごとに会員登録 → 成功／失敗で分岐、をブロックで組み立てて実行するまで。
（音声なし・高画質版：[docs/recflow-studio-demo.mp4](docs/recflow-studio-demo.mp4)）

## 図で見る

| | |
|---|---|
| <img src="docs/images/recorder.png" alt="Recorder は Chrome に最初から入っている操作の録画機"> | <img src="docs/images/variables.png" alt="値を {{ }} の枠に変えると、録画を何件でも使える"> |
| <img src="docs/images/branch.png" alt="分岐の基本形は「あるか」と「どちらが出たか」の2つ"> | <img src="docs/images/loops.png" alt="ループは3種類。どれも止まる条件か上限を必ず持たせる"> |
| <img src="docs/images/studio-steps.png" alt="Studio：5ステップで自動化が組み上がる"> | <img src="docs/images/blocks-json.png" alt="1ブロック = JSON の1ステップ"> |
| <img src="docs/images/engine.png" alt="エンジンは JSON の形を見て、対応する処理を呼ぶだけ"> | <img src="docs/images/offline.png" alt="ZIP には npm なしで動く部品だけが入っている"> |

## 特長

- **npm 不要**: puppeteer-core を1ファイル（`vendor/puppeteer-core.mjs`）にまとめて同梱。Node.js の `node.exe` があれば動く
- **ブラウザは PC の Chrome / Edge** を自動で探して使う（ダウンロード不要）
- **GUI（recflow Studio）**: C# 5（Windows 標準の csc.exe）+ WebView2。録画の変数化と、分岐・ループの組み立てを画面で
- 録画を撮り直しても、シナリオ側（分岐やループ）はそのまま使える
- 実行ごとに `out/<日時>/` へ結果 CSV・スクショ・エラー画面を保存

```
 Recorder で録画 ──▶ flows/*.json（部品）
                          │  {{変数}} に置き換え（Studio の「録画を取り込む」）
                          ▼
 scenario.json  ──  if / forEach(CSV) / while / repeat / try / call
                          │
                          ▼
                  recflow run ──▶ out/20261114_223000/results.csv, *.png
```

## ガイド

| | |
|---|---|
| [01. 録画の変数化](docs/01-録画の変数化.md) | 録画の入力値を `{{row.name}}` のような枠にする方法と仕組み |
| [02. 分岐とループの仕組み](docs/02-分岐とループの仕組み.md) | puppeteer とエンジンの役割分担。素の puppeteer での書き方（`examples/plain-puppeteer.mjs`） |
| [03. オフライン導入](docs/03-オフライン導入.md) | npm なしで職場に持ち込む ZIP の作り方 |
| [04. Studio](docs/04-Studio.md) | GUI の使い方と仕組み |

## 動かし方

| 状況 | 方法 |
|---|---|
| 持ち込み用 ZIP を作る（自宅などネットあり） | `tools\prepare-offline.cmd` → `dist\recflow-offline-日付.zip` |
| デモ | `run-demo.cmd` をダブルクリック |
| GUI | `RecflowStudio.exe`（無ければ `studio\build-studio.cmd` でビルド） |
| コマンド | `runtime\node\node.exe src\cli.js run シナリオ.json --headful` |

`runtime\node\node.exe` が無い環境では、PATH にある `node` でも同じように動きます。
Chrome の場所を指定したいときは `--chrome "C:\...\chrome.exe"`（または環境変数 `CHROME_PATH`）。

## まずデモを動かす

同梱のデモサイト（ログイン → 会員登録 → 一覧）をローカルで配信して、シナリオを実行します。

```bat
run-demo.cmd
rem または
node src\cli.js run examples\scenario.json --serve examples\site --headful
```

デモでやっていること（`examples/scenario.json`）:

1. 録画したログイン flow を再生。失敗したらスクショを撮って中断
2. `data/members.csv` の行ごとに登録フォームを入力
   - 成功なら会員IDを抜き出して `results.csv` に OK として記録
   - 入力エラーならエラーメッセージを抜き出して NG として記録＋スクショ
3. 一覧を「次へ」ボタンが押せなくなるまでページ送りし、表をすべて取得して JSON / CSV に保存

## 自分の業務で使う手順

### 1. Recorder で録画して JSON で保存

DevTools → Recorder → 録画 → 「エクスポート」→ **JSON** を選びます。
`flows/` フォルダに置きます。

> ヒント: Recorder の設定「セレクタ属性」に `data-testid` などを指定すると、壊れにくいセレクタで録れます。
> 候補は複数記録されるので、1つが壊れても次の候補で動きます。

### 2. 中身を確認する

```bat
node src/cli.js inspect flows/my-flow.json
```

### 3. 入力値を変数にする

録画時に打った値を `{{変数}}` に置き換えます。

```bash
node src/cli.js templatize flows/my-flow.json "山田太郎={{row.name}}" "taro@example.com={{row.email}}"
# → flows/my-flow.tmpl.json ができる
```

`navigate` の URL の一部も置き換えられます（例: `"https://stg.example.com={{baseUrl}}"`）。

### 4. シナリオを書いて実行

```bash
node src/cli.js run scenario.json --headful
node src/cli.js run scenario.json --var user=suzuki --var password=xxxx
node src/cli.js run scenario.json --dry-run        # ブラウザを動かさず流れだけ確認
```

Recorder の JSON を直接渡すと、その録画だけを再生します: `node src/cli.js run flows/my-flow.json`

## シナリオの書き方

```jsonc
{
  "name": "シナリオ名",
  "vars": { "baseUrl": "https://...", "password": "{{env.MY_PASSWORD}}" },  // 環境変数も参照可
  "serve": "site",                     // （任意）このフォルダを localhost で配信してから実行
  "blocks": { "共通処理": [ ... ] },   // call で呼べるサブルーチン
  "timeout": 5000,                     // 要素待ちの既定タイムアウト
  "steps": [ ... ]
}
```

### 録画の再生

| ステップ | 説明 |
|---|---|
| `{ "flow": "flows/login.json" }` | Recorder の JSON を再生 |
| `{ "flow": "...", "with": { "user": "{{row.id}}" } }` | その flow の中だけ変数を上書き |
| `{ "flow": "...", "skipViewport": true }` | 録画の画面サイズ設定を無視 |
| `{ "type": "click", "selectors": [...] }` | Recorder のステップを1つだけ直接書く |

### 制御

| ステップ | 説明 |
|---|---|
| `{ "if": 条件, "then": [...], "else": [...] }` | 分岐 |
| `{ "forEach": "data/x.csv", "as": "row", "do": [...] }` | CSV（または `.json` / `"{{配列}}"`）の行ごとに繰り返し。`index` に番号 |
| `"continueOnError": true` / `"onError": [...]` | （forEach）その行が失敗しても次の行へ。`{{error}}` にメッセージ |
| `{ "repeat": 10, "as": "i", "do": [...] }` | 回数指定ループ |
| `{ "while": 条件, "do": [...], "max": 100 }` | 条件ループ（無限ループ防止の上限つき） |
| `{ "break": true, "when": 条件 }` | ループを抜ける |
| `{ "try": [...], "catch": [...], "finally": [...] }` | エラー処理（catch 前に自動でスクショ） |
| `{ "call": "ブロック名", "with": {...} }` | blocks に定義した処理を呼ぶ |
| `{ "stop": "理由" }` / `{ "fail": "メッセージ" }` | 正常に中断 / エラーにする |

### 操作（手書き用のショートカット）

| ステップ | 説明 |
|---|---|
| `{ "goto": "https://..." }` | ページを開く |
| `{ "click": "#btn" }` | クリック（`"navigate": true` で遷移を待つ） |
| `{ "fill": { "#name": "{{row.name}}", "#plan": "pro" } }` | 入力。select・チェックボックスも可 |
| `{ "press": "Enter" }` | キー入力 |
| `{ "waitFor": "#result" }` / `{ "waitFor": 条件, "timeout": 10000 }` | 要素や条件を待つ |
| `{ "wait": 1000 }` | 単純に待つ（なるべく waitFor を使う） |

セレクタは CSS のほか、Recorder と同じ `aria/ラベル`・`text/文字`・`xpath/...`・`pierce/...` が使えます。

### データ

| ステップ | 説明 |
|---|---|
| `{ "extract": { "selector": "#id", "as": "x" } }` | テキストを取り出して変数に |
| `"attr": "href"` / `"prop": "value"` / `"regex": "ID:(\\d+)"` / `"default": ""` | 取り出し方の指定 |
| `{ "extract": { "all": ".item", "as": "list" } }` | 一致する全要素を配列で |
| `{ "extract": { "table": "#tbl", "as": "rows" } }` | 表を `[{見出し: 値}]` の配列で |
| `{ "eval": "document.title", "as": "t" }` | ページ内で JS を実行して結果を変数に |
| `{ "set": { "a": "{{b}}" } }` | 変数をセット（`"{{ list.concat(x) }}"` のような式も可） |
| `{ "appendCsv": { "file": "r.csv", "row": {...} } }` | CSV に1行追記（`rows` で配列も可、Excel 向け BOM 付き） |
| `{ "writeJson": { "file": "r.json", "data": "{{x}}" } }` | JSON に保存 |
| `{ "screenshot": "a.png" }` / `{ "screenshot": { "path": "a.png", "selector": "#area" } }` | スクショ |
| `{ "log": "..." }` | ログ出力 |

### 条件の書き方

| 条件 | 意味 |
|---|---|
| `"row.plan === 'pro'"` | 文字列は変数に対する JS 式 |
| `{ "exists": "#error" }` / `{ "notExists": ... }` / `{ "visible": ... }` | 要素の有無（`"timeout": 2000` で出現を待つ） |
| `{ "pageTextIncludes": "完了" }` | ページのどこかに文字がある |
| `{ "textIncludes": { "selector": "#msg", "text": "完了" } }` | 特定要素に文字がある |
| `{ "urlIncludes": "/done" }` | URL |
| `{ "expr": "document.querySelectorAll('tr').length > 3" }` | ページ内 JS |
| `{ "all": [...] }` / `{ "any": [...] }` / `{ "not": ... }` | 組み合わせ |

## 録画を使うときのコツ

- **チェックボックスは録画だと「クリック」**なので、2回目の実行で外れてしまいます。
  `type` を `"change"`、`value` を `"on"` に直すと「チェックが入った状態にする」になります（デモの `register.tmpl.json` 参照）。
- 送信後の画面は「成功」と「エラー」の両方を `waitFor` の `any` で待ってから `if` で分けると安定します。
- `wait`（固定秒数）より `waitFor`（条件待ち）を使うと速くて壊れにくくなります。
- ログインを毎回したくないときは `--profile ./profile` で Cookie を保持できます。
- パスワードはシナリオに書かず、`"{{env.MY_PASSWORD}}"` で環境変数から読むのがおすすめです。

## 終了コード（タスクスケジューラ等での監視用）

| コード | 意味 |
|---|---|
| 0 | 正常終了 |
| 1 | 途中でエラー停止（エラー画面を `out/<日時>/errors/` に保存） |
| 2 | 最後まで動いたが、`continueOnError` で飛ばした行がある |
| 3 | `stop` で中断 |

## ファイル構成

```
RecflowStudio.exe     GUI（studio\build-studio.cmd でビルド）
run-demo.cmd          デモをダブルクリックで実行
src/
  cli.js              コマンド（run / inspect / templatize）
  engine.js           シナリオの解釈（制御構文・抽出・条件）
  recorder.js         Recorder の各ステップを Puppeteer で実行
  browser.js          puppeteer の読み込みと Chrome / Edge の自動検出
  locate.js           セレクタ（候補・Shadow DOM・iframe）の解決
  template.js         {{変数}} の展開
  csv.js              CSV 読み書き（依存なし）
vendor/
  puppeteer-core.mjs  puppeteer-core 25 を1ファイルにまとめたもの（Apache-2.0）
studio/
  src/RecflowStudio.cs  C# 5 のホスト（WinForms + WebView2）
  ui/                   画面（HTML / CSS / JS、ビルド不要）
  build-studio.cmd      csc.exe でビルド
  lib/                  WebView2 の DLL（prepare-offline が用意）
runtime/node/         node.exe（prepare-offline が用意）
tools/                prepare-offline.cmd / .ps1（持ち込み用 ZIP を作る）
docs/                 ガイド
examples/             デモのシナリオ・録画・CSV・Web ページ、素の puppeteer の例
tests/                Studio 画面の自動テスト
```

## 対応している Recorder のステップ

setViewport / navigate / click / doubleClick / hover / change / keyDown / keyUp / scroll /
waitForElement / waitForExpression / close（iframe の `frame`、Shadow DOM のチェーンセレクタ、
`assertedEvents` のページ遷移待ちに対応）。`customStep` などはスキップしてログに出します。
