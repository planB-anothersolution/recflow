// Recorder 形式のセレクタで要素を探す
//
// Recorder の selectors は「候補の配列」で、各候補はさらに配列になっている：
//   [["aria/送信"], ["#submit"], ["xpath///*[@id=\"submit\"]"], ["pierce/#submit"]]
// 候補の中身が2つ以上ある場合は Shadow DOM を順にたどるチェーン。
// 最初に見つかった候補を採用する（＝1つ壊れても他の候補で動く）。
//
// 手書きのシナリオでは "#submit" のような文字列1つでも OK。

export function normalizeSelectors(sel) {
  if (sel == null) return [];
  if (typeof sel === 'string') return [[sel]];
  if (Array.isArray(sel)) return sel.map((s) => (Array.isArray(s) ? s : [s]));
  throw new Error(`不正なセレクタ: ${JSON.stringify(sel)}`);
}

// Recorder の接頭辞を Puppeteer の P セレクタに変換
export function toPuppeteer(s) {
  if (s.startsWith('aria/')) return `::-p-aria(${quote(s.slice(5))})`;
  if (s.startsWith('xpath/')) return `::-p-xpath(${s.slice(6)})`;
  if (s.startsWith('text/')) return `::-p-text(${quote(s.slice(5))})`;
  if (s.startsWith('pierce/')) return `pierce/${s.slice(7)}`;
  return s;
}

function quote(t) {
  // P セレクタの引数に括弧などが入っても壊れないようにクォートする
  return /[()"'\\]/.test(t) ? JSON.stringify(t) : t;
}

export async function resolveFrame(page, framePath) {
  let frame = page.mainFrame();
  for (const idx of framePath || []) {
    const child = frame.childFrames()[idx];
    if (!child) throw new Error(`iframe が見つかりません: frame ${JSON.stringify(framePath)}`);
    frame = child;
  }
  return frame;
}

async function queryChain(frame, chain) {
  let handle = await frame.$(toPuppeteer(chain[0]));
  for (const part of chain.slice(1)) {
    if (!handle) return null;
    const root = await handle.evaluateHandle((e) => e.shadowRoot || e);
    handle = await root.asElement()?.$(toPuppeteer(part));
  }
  return handle;
}

async function isVisible(handle) {
  return handle.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  });
}

// タイムアウトまでポーリングして要素を探す
export async function findElement(page, sel, { frame: framePath, timeout = 5000, visible = true } = {}) {
  const chains = normalizeSelectors(sel);
  const deadline = Date.now() + timeout;
  let lastErr;
  do {
    const frame = await resolveFrame(page, framePath).catch((e) => { lastErr = e; return null; });
    if (frame) {
      for (const chain of chains) {
        try {
          const h = await queryChain(frame, chain);
          if (h && (!visible || (await isVisible(h)))) return h;
        } catch (e) {
          lastErr = e; // 構文エラー等は次の候補へ
        }
      }
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 100));
  } while (true);
  const tried = chains.map((c) => c.join(' >> ')).join(' | ');
  const err = new Error(`要素が見つかりません (${timeout}ms): ${tried}`);
  err.cause = lastErr;
  throw err;
}

export async function countElements(page, sel, framePath) {
  const frame = await resolveFrame(page, framePath);
  for (const chain of normalizeSelectors(sel)) {
    try {
      if (chain.length === 1) {
        const n = (await frame.$$(toPuppeteer(chain[0]))).length;
        if (n) return n;
      } else if (await queryChain(frame, chain)) return 1;
    } catch { /* 次の候補 */ }
  }
  return 0;
}
