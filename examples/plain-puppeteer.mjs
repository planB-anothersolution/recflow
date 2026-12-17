// ============================================================
//  puppeteer だけで「分岐」「ループ」を書く例（recflow のエンジンを使わない素の書き方）
//
//  ポイント: puppeteer 自体には if や for の機能はありません。
//           「ブラウザを操作する命令」を、JavaScript の if / for / while / try で囲むだけです。
//           recflow のシナリオ JSON は、これを JSON で書けるようにしたものです。
//
//  実行:  node examples/plain-puppeteer.mjs        （デモサイトを自動で配信します）
// ============================================================
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../src/browser.js';   // vendor/puppeteer-core.mjs を読み込んで Chrome / Edge を起動

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- デモサイトを http://localhost:8788 で配信（recflow の --serve と同じこと）
const server = http.createServer((req, res) => {
  const file = path.join(here, 'site', decodeURIComponent(new URL(req.url, 'http://x').pathname));
  fs.readFile(file, (err, buf) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }).end(buf);
  });
}).listen(8788);
const BASE = 'http://localhost:8788';

// ---- CSV を読む（ライブラリなしの簡易版。recflow では src/csv.js）
const [header, ...lines] = fs.readFileSync(path.join(here, 'data/members.csv'), 'utf8').trim().split(/\r?\n/);
const keys = header.split(',');
const rows = lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [keys[i], v])));

// ---- よく使う小道具
// 要素が「あるか」を調べる。page.$ は見つからないと null を返す（例外にならない）ので if に使える
const exists = async (page, sel) => (await page.$(sel)) !== null;

// 2つの結果のどちらかが出るまで待ち、どちらが出たかを返す（成功画面 or エラー表示）
async function waitEither(page, a, b, timeout = 5000) {
  const handle = await page.waitForFunction(
    (a, b) => (document.querySelector(a) ? 'a' : document.querySelector(b) ? 'b' : false),
    { timeout }, a, b,
  );
  return handle.jsonValue();
}

const { browser } = await launchBrowser({ headful: process.argv.includes('--headful') });
const [page] = await browser.pages();
const results = [];

try {
  // ================================================== 1. 順番に操作（＝録画の再生と同じ）
  await page.goto(`${BASE}/login.html`);
  await page.type('#user', 'demo');
  await page.type('#password', 'pass123');
  await Promise.all([
    page.waitForNavigation().catch(() => {}),   // 遷移しない（ログイン失敗）こともあるので失敗は無視
    page.click('#login button'),
  ]);

  // ================================================== 2. 分岐（if）
  // ログイン失敗のメッセージが出たら中断
  await new Promise((r) => setTimeout(r, 500));
  if (await exists(page, '#error')) {
    console.log('ログインできませんでした');
    process.exitCode = 3;
  } else {
    // ================================================== 3. ループ（for）＋ 行ごとのエラー処理（try/catch）
    for (const [i, row] of rows.entries()) {
      try {
        // 入力欄をクリアしてから入力（録画の change ステップに相当）
        for (const [sel, val] of [['#name', row.name], ['#email', row.email]]) {
          await page.$eval(sel, (e) => { e.value = ''; });
          await page.type(sel, val);
        }
        await page.select('#plan', row.plan);
        if (!(await page.$eval('#agree', (e) => e.checked))) await page.click('#agree'); // 「チェックが入った状態」にする

        await page.click('#form button');

        // 成功と失敗のどちらかが出るまで待って分岐
        const which = await waitEither(page, '#member-id', '.field-error');
        if (which === 'a') {
          const id = await page.$eval('#member-id', (e) => e.textContent.trim());
          results.push({ ...row, 結果: 'OK', 詳細: id });
          await page.click('#again');
        } else {
          const msg = await page.$eval('.field-error', (e) => e.textContent.trim());
          results.push({ ...row, 結果: 'NG', 詳細: msg });
        }
        console.log(`${i + 1}/${rows.length} ${row.name}: ${results.at(-1).結果}`);
      } catch (e) {
        // 1行失敗しても止めずに次の行へ（recflow の continueOnError）
        results.push({ ...row, 結果: 'エラー', 詳細: e.message });
        await page.screenshot({ path: `error-${i}.png` }).catch(() => {});
      }
    }

    // ================================================== 4. 条件ループ（while）＋ 安全装置（最大回数）
    await page.goto(`${BASE}/list.html`);
    const all = [];
    for (let n = 0; n < 20; n++) {                       // 無限ループ防止の上限
      await page.waitForSelector('#members tbody tr');
      const pageRows = await page.$$eval('#members tbody tr', (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent)));
      all.push(...pageRows);
      if (await exists(page, '#next[disabled]')) break;   // 最後のページなら抜ける（recflow の break when）
      await page.click('#next');
    }
    console.log(`一覧から ${all.length} 件取得`);
    console.table(results);
  }
} finally {
  await browser.close();
  server.close();
}
