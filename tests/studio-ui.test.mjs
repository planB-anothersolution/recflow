// Studio UI の自動テスト（モックホストで動かす）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPuppeteer, findInstalledBrowser } from '../src/browser.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ex = (p) => fs.readFileSync(path.join(root, 'examples', p), 'utf8');
const B = '/mock/examples';
const mockFs = {
  [`${B}/scenario.json`]: ex('scenario.json'),
  [`${B}/flows/register.json`]: ex('flows/register.json'),
  [`${B}/flows/login.json`]: ex('flows/login.json'),
  [`${B}/data/members.csv`]: ex('data/members.csv'),
};

const { puppeteer } = await loadPuppeteer();
const browser = await puppeteer.launch({ headless: true, executablePath: findInstalledBrowser(), args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', (d) => d.accept());
await page.evaluateOnNewDocument((fsData) => { window.__MOCK_FS__ = fsData; window.__MOCK_DIALOGS__ = []; }, mockFs);
await page.goto(pathToFileURL(path.join(root, 'studio/ui/index.html')).href);

let ok = 0;
const check = (cond, msg) => { if (!cond) { console.error('NG:', msg); process.exitCode = 1; } else { ok++; console.log('OK:', msg); } };
const q = (fn, ...a) => page.evaluate(fn, ...a);

// 1. 開く → 往復で内容が変わらない
await page.click('#btnOpen');
await page.waitForSelector('.blk');
const n = await q(() => document.querySelectorAll('.blk').length);
check(n > 15, `シナリオを開いてブロックが表示される (${n} 個)`);
const same = await q((orig) => JSON.stringify(JSON.parse(window.Studio.scenarioText())) === JSON.stringify(JSON.parse(orig)), mockFs[`${B}/scenario.json`]);
check(same, '開いて何もせず書き出すと元の JSON と同じ');

// 2. 選択してプロパティ編集 → JSON に反映
await page.evaluate(() => { const s = window.Studio.state.scenario.steps[0]; window.Studio.select(s); });
await page.waitForSelector('#props input[type=text]');
await page.focus('#props input[type=text]');
await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
await page.keyboard.type('ログイン開始');
const firstLog = await q(() => window.Studio.state.scenario.steps[0].log);
check(firstLog === 'ログイン開始', 'プロパティ欄の入力がシナリオに反映される');
check(await q(() => document.querySelector('.blk .sum').textContent.includes('ログイン開始')), 'ブロックの要約表示も更新される');

// 3. パレットのクリックで「選択中の下」に追加
await page.evaluate(() => [...document.querySelectorAll('.pal')].find((p) => p.textContent.includes('条件分岐')).click());
check(await q(() => 'if' in window.Studio.state.scenario.steps[1]), 'パレットのクリックで、選択中ブロックの下に条件分岐が入る');

// 4. 元に戻す
await page.evaluate(() => document.activeElement.blur());
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
check(await q(() => !('if' in window.Studio.state.scenario.steps[1])), 'Ctrl+Z で追加を取り消せる');

// 5. ドラッグ＆ドロップ: パレット → if の「はい」枠
await page.evaluate(() => [...document.querySelectorAll('.pal')].find((p) => p.textContent.includes('条件分岐')).click());
const pal = await page.evaluateHandle(() => [...document.querySelectorAll('.pal')].find((p) => p.textContent.includes('ログに出す')));
const target = await page.evaluateHandle(() => document.querySelector('.blk.sel .slot .list.empty .drop'));
await page.evaluate((a, b) => {
  const dt = new DataTransfer();
  a.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
  b.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  b.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  a.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
}, pal, target);
const thenLen = await q(() => ((window.Studio.state.scenario.steps.find((s) => 'if' in s && s.if.exists === '#selector') || {}).then || []).length);
check(thenLen === 1, 'ドラッグでブロックを「はい」の中に置ける');

// 6. 既存ブロックをドラッグで移動（メインの最後へ）
await page.evaluate(() => {
  const s = window.Studio.state.scenario;
  const src = [...document.querySelectorAll('.blk')].find((b) => b.querySelector('.title').textContent === '条件分岐').querySelector('.bh');
  const lists = document.querySelectorAll('#tree > .root:first-child > .list > .drop');
  const dst = lists[lists.length - 1];
  const dt = new DataTransfer();
  src.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
  dst.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  dst.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
});
check(await q(() => { const st = window.Studio.state.scenario.steps; return 'if' in st[st.length - 1] && st[st.length - 1].then.length === 1; }), '既存ブロックを中身ごとドラッグで移動できる');

// 7. 自分の中には落とせない
const selfDrop = await q(() => {
  const st = window.Studio.state.scenario.steps;
  const ifStep = st[st.length - 1];
  const blk = [...document.querySelectorAll('.blk')].find((b) => b.querySelector('.title').textContent === '条件分岐');
  const inner = blk.querySelector('.slot .drop');
  const dt = new DataTransfer();
  blk.querySelector('.bh').dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
  const ev = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
  inner.dispatchEvent(ev);
  blk.querySelector('.bh').dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
  return ev.defaultPrevented; // false なら受け付けていない
});
check(selfDrop === false, 'ブロックを自分自身の中には落とせない');

// 8. 録画の取り込み → CSV 自動入力 → チェックボックス変換 → 保存してシナリオに追加
await page.evaluate((b) => window.__MOCK_DIALOGS__.push(`${b}/flows/register.json`), B);
await page.click('#btnImport');
await page.waitForSelector('#importDlg:not([hidden])');
const rows = await q(() => document.querySelectorAll('#impTable tr').length - 1);
check(rows === 6, `録画のステップ一覧が出る (${rows} 行)`);
// 録画の値（山田太郎 等）は CSV の1行目（山田 太郎）とスペース違いなので、テスト用に CSV を合わせる
await page.evaluate((b) => { window.__MOCK_FS_REF__[`${b}/data/rec.csv`] = 'name,email,plan\n山田太郎,taro@example.com,pro\n'; window.__MOCK_DIALOGS__.push(`${b}/data/rec.csv`); }, B);
await page.click('#impPickCsv');
await page.waitForFunction(() => document.querySelector('#impCsvInfo').textContent.includes('件を自動入力'));
const info = await q(() => document.querySelector('#impCsvInfo').textContent);
check(/3 件/.test(info), `CSV の1行目と一致する値が自動で変数になる: ${info}`);
await page.evaluate(() => {
  const tr = [...document.querySelectorAll('#impTable tr')].find((r) => r.textContent.includes('利用規約'));
  tr.querySelector('input[type=checkbox]').click();
});
await page.click('#impSave');
await page.waitForFunction(() => document.querySelector('#importDlg').hidden);
const saved = await q((b) => JSON.parse(window.__MOCK_FS_REF__[`${b}/flows/register.tmpl.json`] || 'null'), B);
check(saved && saved.steps[1].value === '{{row.name}}' && saved.steps[2].value === '{{row.email}}' && saved.steps[3].value === '{{row.plan}}', '入力値が {{row.列名}} に置き換わって保存される');
check(saved && saved.steps[4].type === 'change' && saved.steps[4].value === 'on', 'チェックボックスのクリックが「チェックを入れる」に変換される');
check(await q(() => window.Studio.state.selected && window.Studio.state.selected.flow === 'flows/register.tmpl.json'), '取り込んだ録画がシナリオに「録画を再生」ブロックとして入る');

// 9. URL の変数化
await page.evaluate((b) => window.__MOCK_DIALOGS__.push(`${b}/flows/login.json`), B);
await page.click('#btnImport');
await page.waitForSelector('#importDlg:not([hidden])');
await page.evaluate(() => {
  const set = (label, v) => { const tr = [...document.querySelectorAll('#impTable tr')].find((r) => r.querySelector('.val') && r.querySelector('.val').textContent === label); const i = tr.querySelector('input[type=text]'); i.value = v; i.dispatchEvent(new Event('input')); };
  set('http://localhost:8787', 'baseUrl'); set('demo', 'user'); set('pass123', 'password');
  document.querySelector('#impAdd').checked = false;
});
await page.click('#impSave');
await page.waitForFunction(() => document.querySelector('#importDlg').hidden);
const login = await q((b) => JSON.parse(window.__MOCK_FS_REF__[`${b}/flows/login.tmpl.json`]), B);
check(login.steps[1].url === '{{baseUrl}}/login.html' && login.steps[3].value === '{{user}}' && login.steps[5].value === '{{password}}', 'URL の先頭とログイン情報も変数にできる');

// 10. 実行（モック）→ ログと終了
await page.click('#btnRun');
await page.waitForFunction(() => document.querySelector('#log').textContent.includes('終了コード 0'), { timeout: 5000 });
check(true, '実行ボタン → ログ表示 → 終了コード表示');
check(await q(() => !window.Studio.state.dirty), '実行前に自動で保存される');

// 11. 保存内容がエンジンで読める形か（dry-run で検証用に書き出す）
const finalText = await q(() => window.Studio.scenarioText());
fs.writeFileSync(path.join(root, 'tests', '.studio-out.json'), finalText);

await page.screenshot({ path: path.join(root, 'tests', 'studio.png') });
check(errors.length === 0, 'ページのエラーなし ' + (errors.length ? JSON.stringify(errors) : ''));
console.log(`\n${ok} 件 OK`);
await browser.close();
