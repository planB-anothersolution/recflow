// Chrome DevTools Recorder の各ステップを Puppeteer で実行する
// 対応: setViewport / navigate / click / doubleClick / hover / change /
//       keyDown / keyUp / scroll / waitForElement / waitForExpression / close
import { findElement, countElements, resolveFrame } from './locate.js';

const BUTTON = { primary: 'left', secondary: 'right', auxiliary: 'middle', back: 'back', forward: 'forward' };

function expectsNavigation(step) {
  return (step.assertedEvents || []).some((e) => e.type === 'navigation');
}

// 操作の結果ページ遷移が起きる場合は、遷移完了まで待つ。
// 遷移が始まらなければ（ログイン失敗など）graceMs で諦めて次へ進む。
async function withNavigation(page, step, timeout, action, graceMs = 5000) {
  if (!expectsNavigation(step)) return action();
  let onReq;
  const started = new Promise((resolve) => {
    onReq = (req) => { if (req.isNavigationRequest() && req.frame() === page.mainFrame()) resolve(true); };
    page.on('request', onReq);
  });
  const nav = page.waitForNavigation({ timeout, waitUntil: 'load' }).catch(() => null);
  try {
    await action();
    const didStart = await Promise.race([started, new Promise((r) => setTimeout(() => r(false), graceMs))]);
    if (didStart) await nav;
  } finally {
    page.off('request', onReq);
  }
}

export async function runRecorderStep(page, step, { timeout = 5000, log = () => {} } = {}) {
  const t = step.timeout ?? timeout;
  const where = { frame: step.frame, timeout: t };

  switch (step.type) {
    case 'setViewport':
      await page.setViewport({
        width: step.width,
        height: step.height,
        deviceScaleFactor: step.deviceScaleFactor ?? 1,
        isMobile: !!step.isMobile,
        hasTouch: !!step.hasTouch,
        isLandscape: !!step.isLandscape,
      });
      return;

    case 'navigate':
      await page.goto(step.url, { waitUntil: 'load', timeout: Math.max(t, 30000) });
      return;

    case 'click':
    case 'doubleClick': {
      const el = await findElement(page, step.selectors, where);
      await el.scrollIntoView().catch(() => {});
      await withNavigation(page, step, Math.max(t, 30000), () =>
        el.click({
          count: step.type === 'doubleClick' ? 2 : 1,
          button: BUTTON[step.button] || 'left',
        }), t);
      return;
    }

    case 'hover': {
      const el = await findElement(page, step.selectors, where);
      await el.hover();
      return;
    }

    case 'change': {
      const el = await findElement(page, step.selectors, where);
      const value = step.value == null ? '' : String(step.value);
      const kind = await el.evaluate((e) =>
        e.tagName === 'SELECT' ? 'select'
          : e.isContentEditable ? 'editable'
          : (e.type === 'checkbox' || e.type === 'radio') ? 'check'
          : 'input');
      if (kind === 'select') {
        // value で見つからなければ表示テキストで選ぶ
        const ok = await el.evaluate((e, v) => {
          const opt = [...e.options].find((o) => o.value === v) || [...e.options].find((o) => o.text.trim() === v);
          if (!opt) return false;
          e.value = opt.value;
          e.dispatchEvent(new Event('input', { bubbles: true }));
          e.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }, value);
        if (!ok) throw new Error(`select に選択肢 "${value}" がありません`);
      } else if (kind === 'check') {
        const want = !['', 'false', 'off', '0'].includes(value.toLowerCase());
        const now = await el.evaluate((e) => e.checked);
        if (now !== want) await el.click();
      } else {
        // 既存の値を消してからタイプ（React 等でも反応するよう実キー入力）
        await el.click({ count: 3 }).catch(() => el.focus());
        await el.evaluate((e) => {
          if ('value' in e) e.value = ''; else e.textContent = '';
          e.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await el.type(value);
        await el.evaluate((e) => e.dispatchEvent(new Event('change', { bubbles: true })));
      }
      return;
    }

    case 'keyDown':
      await withNavigation(page, step, Math.max(t, 30000), () => page.keyboard.down(step.key), t);
      return;

    case 'keyUp':
      await page.keyboard.up(step.key);
      return;

    case 'scroll': {
      if (step.selectors) {
        const el = await findElement(page, step.selectors, where);
        await el.evaluate((e, x, y) => { e.scrollTop = y; e.scrollLeft = x; }, step.x ?? 0, step.y ?? 0);
      } else {
        await page.evaluate((x, y) => window.scrollTo(x, y), step.x ?? 0, step.y ?? 0);
      }
      return;
    }

    case 'waitForElement': {
      const op = step.operator || '>=';
      const want = step.count ?? 1;
      const deadline = Date.now() + t;
      for (;;) {
        const n = await countElements(page, step.selectors, step.frame);
        if ((op === '>=' && n >= want) || (op === '==' && n === want) || (op === '<=' && n <= want)) return;
        if (Date.now() > deadline) throw new Error(`waitForElement 失敗: ${n} 個 (期待: ${op} ${want})`);
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    case 'waitForExpression': {
      const frame = await resolveFrame(page, step.frame);
      await frame.waitForFunction(step.expression, { timeout: t });
      return;
    }

    case 'close':
      return; // ブラウザの終了はランナー側で行う

    case 'emulateNetworkConditions':
    case 'customStep':
    default:
      log(`  (未対応のステップ type=${step.type} をスキップ)`);
  }
}

export function describeRecorderStep(step) {
  const sel = Array.isArray(step.selectors) ? [step.selectors[0]].flat().join(' >> ') : '';
  switch (step.type) {
    case 'navigate': return `navigate ${step.url}`;
    case 'change': return `change ${sel} = "${step.value}"`;
    case 'keyDown': case 'keyUp': return `${step.type} ${step.key}`;
    case 'setViewport': return `setViewport ${step.width}x${step.height}`;
    case 'waitForExpression': return `waitForExpression ${step.expression}`;
    default: return `${step.type} ${sel}`.trim();
  }
}
