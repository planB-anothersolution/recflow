#!/usr/bin/env node
// recflow CLI
//   recflow run <scenario.json|flow.json> [options]
//   recflow inspect <flow.json>
//   recflow templatize <flow.json> "録画した値={{変数}}" ... [-o out.json]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Runner } from './engine.js';
import { launchBrowser } from './browser.js';
import { describeRecorderStep } from './recorder.js';

const HELP = `
recflow - Chrome Recorder の JSON を部品にして RPA シナリオを実行する

使い方:
  recflow run <scenario.json>        シナリオを実行（Recorder の JSON を直接渡してもOK）
  recflow inspect <flow.json>        録画内容を一覧表示（入力値の確認用）
  recflow templatize <flow.json> "録画値={{変数}}" ... [-o 出力.json]
                                     録画した入力値をプレースホルダに置き換える

run のオプション:
  --headful            ブラウザを表示して実行
  --slowmo <ms>        各操作の間に待ち時間を入れる（目視確認用）
  --var key=value      変数を渡す（複数可）
  --timeout <ms>       要素待ちのタイムアウト（既定 5000）
  --profile <dir>      ブラウザのプロファイルを保存（ログイン状態の使い回し）
  --chrome <path>      使う Chrome の実行ファイル
  --channel chrome     インストール済みの Google Chrome を使う
  --serve <dir>        dir を http://localhost:8787 で配信してから実行（デモ/ローカルHTML用）
  --dry-run            ブラウザを操作せず、流れだけ表示
  --keep-open          終了後もブラウザを閉じない（--headful 時）
`;

function parseArgs(argv) {
  const out = { _: [], vars: {}, map: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--headful': out.headful = true; break;
      case '--slowmo': out.slowMo = Number(next()); break;
      case '--timeout': out.timeout = Number(next()); break;
      case '--profile': out.profile = next(); break;
      case '--chrome': out.chrome = next(); break;
      case '--channel': out.channel = next(); break;
      case '--serve': out.serve = next(); break;
      case '--port': out.port = Number(next()); break;
      case '--dry-run': out.dryRun = true; break;
      case '--keep-open': out.keepOpen = true; break;
      case '-o': case '--out': out.out = next(); break;
      case '--var': {
        const [k, ...v] = next().split('=');
        out.vars[k] = v.join('=');
        break;
      }
      case '-h': case '--help': out.help = true; break;
      default: out._.push(a);
    }
  }
  return out;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function serveStatic(dir, port) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }).end(buf);
    });
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

async function cmdRun(args) {
  const file = args._[1];
  if (!file) throw new Error('シナリオファイルを指定してください');
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Recorder の JSON をそのまま渡された場合は、それだけを実行するシナリオに包む
  const scenario = json.steps && json.steps.some((s) => s.type)
    ? { name: json.title, steps: [{ flow: path.basename(file) }] }
    : json;

  // 配信するフォルダ: --serve か、シナリオの "serve"（シナリオからの相対パス）
  const serveDir = args.serve || (scenario.serve ? path.resolve(path.dirname(file), scenario.serve) : null);
  let server;
  if (serveDir) {
    const port = args.port || 8787;
    server = await serveStatic(serveDir, port);
    console.log(`🌐 ${args.serve || scenario.serve} を http://localhost:${port}/ で配信中`);
  }

  let browser; let page;
  if (!args.dryRun) {
    const launched = await launchBrowser({
      headful: args.headful, slowMo: args.slowMo, profile: args.profile, chrome: args.chrome, channel: args.channel,
    });
    browser = launched.browser;
    console.log(`🧭 ${launched.info}`);
    [page] = await browser.pages();
    if (!page) page = await browser.newPage();
    if (args.headful) await page.bringToFront().catch(() => {});  // 画面に表示するときは前面へ
  }

  console.log(`▶ ${scenario.name || file}${args.dryRun ? ' (dry-run)' : ''}\n`);
  const runner = new Runner({ page, scenarioFile: file, vars: args.vars, timeout: args.timeout, outDir: scenario.outDir, dryRun: args.dryRun });
  let code = 0;
  try {
    const result = await runner.runScenario(scenario);
    if (result.stopped) code = 3;
    else if (result.errors.length) code = 2;
  } catch (e) {
    code = 1;
    const shot = await runner.screenshotOnError('fatal');
    console.error(`\n✖ 失敗: ${e.message}${shot ? `\n  📷 ${shot}` : ''}`);
  } finally {
    if (browser && !(args.keepOpen && args.headful)) await browser.close();
    if (server) server.close();
  }
  process.exitCode = code;
}

function cmdInspect(args) {
  const flow = JSON.parse(fs.readFileSync(args._[1], 'utf8'));
  console.log(`# ${flow.title || args._[1]}  (${flow.steps.length} steps)\n`);
  flow.steps.forEach((s, i) => {
    console.log(`${String(i).padStart(3)}  ${describeRecorderStep(s)}`);
    if (s.selectors && s.selectors.length > 1) {
      console.log(`       候補: ${s.selectors.map((c) => c.join(' >> ')).join('  |  ')}`);
    }
  });
}

function cmdTemplatize(args) {
  const [, file, ...pairs] = args._;
  const flow = JSON.parse(fs.readFileSync(file, 'utf8'));
  const map = pairs.map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; });
  let hits = 0;
  for (const s of flow.steps) {
    for (const key of ['value', 'url']) {
      if (typeof s[key] !== 'string') continue;
      for (const [from, to] of map) {
        if (key === 'value' ? s[key] === from : s[key].includes(from)) {
          s[key] = key === 'value' ? to : s[key].split(from).join(to);
          hits++;
        }
      }
    }
  }
  const out = args.out || file.replace(/\.json$/, '.tmpl.json');
  fs.writeFileSync(out, JSON.stringify(flow, null, 2));
  console.log(`${hits} 箇所を置き換えて ${out} に保存しました`);
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
try {
  if (!cmd || args.help) console.log(HELP);
  else if (cmd === 'run') await cmdRun(args);
  else if (cmd === 'inspect') cmdInspect(args);
  else if (cmd === 'templatize') cmdTemplatize(args);
  else { console.log(HELP); process.exitCode = 1; }
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exitCode = 1;
}
