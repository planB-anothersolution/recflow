// ブラウザ起動まわり（npm 不要版）
//
// puppeteer の読み込み順:
//   1. vendor/puppeteer-core.mjs  … 1ファイルにまとめた puppeteer-core（オフライン用。npm 不要）
//   2. node_modules の puppeteer-core / puppeteer（npm で入れた場合）
//
// puppeteer-core はブラウザを同梱しないので、PC に入っている Chrome / Edge を探して使う。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function loadPuppeteer() {
  const vendored = path.resolve(here, '..', 'vendor', 'puppeteer-core.mjs');
  if (fs.existsSync(vendored)) {
    const mod = await import(pathToFileURL(vendored).href);
    return { puppeteer: mod.default || mod, source: 'vendor/puppeteer-core.mjs', bundled: false };
  }
  for (const name of ['puppeteer-core', 'puppeteer']) {
    try {
      const mod = await import(name);
      return { puppeteer: mod.default || mod, source: name, bundled: name === 'puppeteer' };
    } catch { /* 次へ */ }
  }
  throw new Error('puppeteer が見つかりません。vendor/puppeteer-core.mjs を置くか、npm i puppeteer-core してください。');
}

// インストール済みブラウザの候補（上から順に探す）
export function findInstalledBrowser() {
  const env = process.env;
  const win = [
    [env.PROGRAMFILES, 'Google\\Chrome\\Application\\chrome.exe'],
    [env['PROGRAMFILES(X86)'], 'Google\\Chrome\\Application\\chrome.exe'],
    [env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'],
    [env['PROGRAMFILES(X86)'], 'Microsoft\\Edge\\Application\\msedge.exe'],
    [env.PROGRAMFILES, 'Microsoft\\Edge\\Application\\msedge.exe'],
  ];
  const candidates = process.platform === 'win32'
    ? win.filter(([b]) => b).map(([b, p]) => path.join(b, p))
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
         '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export async function launchBrowser({ headful, slowMo, profile, chrome, channel }) {
  const { puppeteer, source, bundled } = await loadPuppeteer();
  let executablePath = chrome || process.env.CHROME_PATH || undefined;
  if (!executablePath && !channel && !bundled) {
    executablePath = findInstalledBrowser();
    if (!executablePath) {
      throw new Error('Chrome / Edge が見つかりません。--chrome "C:\\...\\chrome.exe" で場所を指定してください。');
    }
  }
  const browser = await puppeteer.launch({
    headless: !headful,
    slowMo,
    userDataDir: profile,
    executablePath,
    channel: executablePath ? undefined : channel,
    defaultViewport: null,
    args: ['--lang=ja-JP', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  });
  return { browser, info: `${source} / ${executablePath || channel || 'puppeteer 同梱の Chrome'}` };
}
