// シナリオ実行エンジン
// Recorder の flow を部品として、分岐・ループ・CSV・抽出・エラー処理を組み合わせる
import fs from 'node:fs';
import path from 'node:path';
import { render, evalExpr } from './template.js';
import { readCsv, appendCsv } from './csv.js';
import { findElement, countElements, resolveFrame } from './locate.js';
import { runRecorderStep, describeRecorderStep } from './recorder.js';

class BreakSignal { constructor() { this.isBreak = true; } }
class StopSignal { constructor(msg) { this.isStop = true; this.message = msg; } }

export class Runner {
  constructor({ page, scenarioFile, vars = {}, timeout = 5000, outDir, dryRun = false, log = console.log }) {
    this.page = page;
    this.baseDir = path.dirname(path.resolve(scenarioFile));
    // 出力は実行ごとに out/<日時>/ に分ける（前回の結果を消さない・ログとして残る）
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    this.outDir = path.resolve(this.baseDir, outDir || 'out', stamp);
    this.timeout = timeout;
    this.dryRun = dryRun;
    this.log = log;
    this.vars = { env: process.env, ...vars };
    this.blocks = {};
    this.flowCache = new Map();
    this.errors = [];
    this.stepCount = 0;
  }

  inPath(p) { return path.resolve(this.baseDir, p); }
  outPath(p) {
    const full = path.resolve(this.outDir, p);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    return full;
  }

  say(depth, msg) { this.log(`${'  '.repeat(depth)}${msg}`); }

  loadFlow(file) {
    const full = this.inPath(file);
    if (!this.flowCache.has(full)) {
      const json = JSON.parse(fs.readFileSync(full, 'utf8'));
      this.flowCache.set(full, json);
    }
    return this.flowCache.get(full);
  }

  async runScenario(scenario) {
    // シナリオの vars は上から順に展開（CLI の --var が優先）
    const cliVars = { ...this.vars };
    for (const [k, v] of Object.entries(scenario.vars || {})) {
      if (!(k in cliVars)) this.vars[k] = render(v, this.vars);
    }
    Object.assign(this.blocks, scenario.blocks || {});
    if (scenario.timeout) this.timeout = scenario.timeout;
    const started = Date.now();
    let stopped = null;
    try {
      await this.runSteps(scenario.steps || [], 0, 'steps');
    } catch (e) {
      if (e?.isStop) stopped = e.message;
      else if (e?.isBreak) { /* ループ外の break は無視 */ }
      else throw e;
    }
    const sec = ((Date.now() - started) / 1000).toFixed(1);
    this.log('');
    if (stopped) this.log(`■ stop: ${stopped}`);
    this.log(`${stopped ? '■ 中断' : '✔ 完了'} ${this.stepCount} ステップ / ${sec}s / エラー ${this.errors.length} 件`);
    for (const e of this.errors) this.log(`   - ${e.where}: ${e.message}${e.screenshot ? `  [${e.screenshot}]` : ''}`);
    return { errors: this.errors, vars: this.vars, stopped };
  }

  async runSteps(steps, depth, where) {
    for (let i = 0; i < steps.length; i++) {
      await this.runStep(steps[i], depth, `${where}[${i}]`);
    }
  }

  async screenshotOnError(where) {
    if (this.dryRun) return null;
    try {
      this.errorShots = (this.errorShots || 0) + 1;
      const name = `errors/${String(this.errorShots).padStart(3, '0')}_${where.replace(/[^\w.-]+/g, '_')}.png`;
      await this.page.screenshot({ path: this.outPath(name), fullPage: true });
      return path.relative(process.cwd(), this.outPath(name));
    } catch { return null; }
  }

  // ---------------------------------------------------------------- 各ステップ
  async runStep(raw, depth, where) {
    if (raw == null) return;
    if (raw.skip) return;
    this.stepCount++;
    const V = this.vars;

    // ---- 制御構文（中身は実行時に展開するので、ここでは render しない）
    if ('if' in raw) {
      const ok = await this.check(raw.if, depth);
      this.say(depth, `? if ${label(raw.if)} → ${ok}`);
      return this.runSteps((ok ? raw.then : raw.else) || [], depth + 1, `${where}.${ok ? 'then' : 'else'}`);
    }

    if ('forEach' in raw) {
      let list = raw.forEach;
      if (typeof list === 'string' && !/^\{\{/.test(list)) {
        list = list.endsWith('.json') ? JSON.parse(fs.readFileSync(this.inPath(list), 'utf8')) : readCsv(this.inPath(list));
      } else list = render(list, V);
      if (!Array.isArray(list)) throw new Error(`forEach の対象が配列ではありません: ${label(raw.forEach)}`);
      const as = raw.as || 'item';
      const idx = raw.indexAs || 'index';
      this.say(depth, `↻ forEach ${label(raw.forEach)} (${list.length} 件)`);
      for (let n = 0; n < list.length; n++) {
        V[as] = list[n];
        V[idx] = n;
        this.say(depth + 1, `── ${n + 1}/${list.length}`);
        try {
          await this.runSteps(raw.do || [], depth + 2, `${where}.forEach[${n}]`);
        } catch (e) {
          if (e?.isBreak) break;
          if (e?.isStop || !raw.continueOnError) throw e;
          const shot = await this.screenshotOnError(`${where}.forEach[${n}]`);
          this.errors.push({ where: `${where}.forEach[${n}]`, message: e.message, screenshot: shot });
          this.say(depth + 2, `✖ ${e.message} → 次の行へ`);
          V.error = e.message;
          if (raw.onError) await this.runSteps(raw.onError, depth + 2, `${where}.onError`);
        }
      }
      return;
    }

    if ('repeat' in raw) {
      const times = Number(render(raw.repeat, V));
      const idx = raw.as || 'i';
      for (let n = 0; n < times; n++) {
        V[idx] = n;
        try { await this.runSteps(raw.do || [], depth + 1, `${where}.repeat[${n}]`); }
        catch (e) { if (e?.isBreak) break; throw e; }
      }
      return;
    }

    if ('while' in raw) {
      const max = raw.max ?? 100;
      const idx = raw.as || 'i';
      let n = 0;
      while (await this.check(raw.while, depth)) {
        if (n >= max) { this.say(depth, `⚠ while が上限 ${max} 回に達したので抜けます`); break; }
        V[idx] = n;
        this.say(depth, `↻ while ${label(raw.while)} #${n + 1}`);
        try { await this.runSteps(raw.do || [], depth + 1, `${where}.while[${n}]`); }
        catch (e) { if (e?.isBreak) break; throw e; }
        n++;
      }
      return;
    }

    if ('try' in raw) {
      try {
        await this.runSteps(raw.try, depth + 1, `${where}.try`);
      } catch (e) {
        if (e?.isBreak || e?.isStop) throw e;
        V.error = e.message;
        this.say(depth, `✖ ${e.message} → catch`);
        if (raw.screenshotOnError !== false) {
          const shot = await this.screenshotOnError(where);
          if (shot) this.say(depth, `  📷 ${shot}`);
        }
        await this.runSteps(raw.catch || [], depth + 1, `${where}.catch`);
      } finally {
        if (raw.finally) await this.runSteps(raw.finally, depth + 1, `${where}.finally`);
      }
      return;
    }

    if ('call' in raw) {
      const name = render(raw.call, V);
      const block = this.blocks[name];
      if (!block) throw new Error(`blocks に "${name}" がありません`);
      const saved = this.applyWith(raw.with);
      this.say(depth, `▸ call ${name}`);
      try { await this.runSteps(block, depth + 1, `${where}.${name}`); }
      finally { this.restoreWith(saved); }
      return;
    }

    if ('flow' in raw) {
      const file = render(raw.flow, V);
      const flow = this.loadFlow(file);
      const saved = this.applyWith(raw.with);
      const steps = raw.only ? flow.steps.slice(...raw.only) : flow.steps;
      this.say(depth, `▸ flow ${flow.title || file} (${steps.length} steps)`);
      try {
        for (let i = 0; i < steps.length; i++) {
          const s = render(steps[i], this.vars);
          if (raw.skipViewport && s.type === 'setViewport') continue;
          this.say(depth + 1, `· ${describeRecorderStep(s)}`);
          this.stepCount++;
          if (this.dryRun) continue;
          try {
            await runRecorderStep(this.page, s, { timeout: raw.timeout ?? this.timeout, log: (m) => this.say(depth + 1, m) });
          } catch (e) {
            e.message = `[${flow.title || file} step ${i}] ${e.message}`;
            throw e;
          }
        }
      } finally { this.restoreWith(saved); }
      return;
    }

    if (raw.break) {
      if (!raw.when || (await this.check(raw.when, depth))) throw new BreakSignal();
      return;
    }

    // ---- ここから先は値を展開してから実行する
    const s = render(raw, V);

    // Recorder の生ステップを直接書いた場合
    if (s.type) {
      this.say(depth, `· ${describeRecorderStep(s)}`);
      if (!this.dryRun) await runRecorderStep(this.page, s, { timeout: this.timeout, log: (m) => this.say(depth, m) });
      return;
    }

    if ('log' in s) { this.say(depth, `💬 ${typeof s.log === 'object' ? JSON.stringify(s.log) : s.log}`); return; }

    if ('set' in s) {
      Object.assign(V, s.set);
      this.say(depth, `= set ${Object.keys(s.set).join(', ')}`);
      return;
    }

    if ('wait' in s) {
      this.say(depth, `⏱ wait ${s.wait}ms`);
      if (!this.dryRun) await sleep(Number(s.wait));
      return;
    }

    if ('stop' in s) throw new StopSignal(s.stop || 'stop');
    if ('fail' in s) throw new Error(s.fail);

    if (this.dryRun) { this.say(depth, `· ${Object.keys(s)[0]} (dry-run)`); return; }

    // ---- ページ操作のショートカット（手書き用）
    if ('goto' in s) {
      this.say(depth, `→ goto ${s.goto}`);
      await this.page.goto(s.goto, { waitUntil: 'load' });
      return;
    }

    if ('click' in s) {
      this.say(depth, `· click ${label(s.click)}`);
      await runRecorderStep(this.page, { type: 'click', selectors: s.click, assertedEvents: s.navigate ? [{ type: 'navigation' }] : [] , timeout: s.timeout }, { timeout: this.timeout });
      return;
    }

    if ('fill' in s) {
      for (const [sel, value] of Object.entries(s.fill)) {
        this.say(depth, `· fill ${sel} = "${value}"`);
        await runRecorderStep(this.page, { type: 'change', selectors: sel, value, timeout: s.timeout }, { timeout: this.timeout });
      }
      return;
    }

    if ('press' in s) {
      this.say(depth, `· press ${s.press}`);
      const nav = s.navigate ? this.page.waitForNavigation({ timeout: 30000 }).catch(() => null) : null;
      await this.page.keyboard.press(s.press);
      await nav;
      return;
    }

    if ('waitFor' in s) {
      this.say(depth, `⏱ waitFor ${label(s.waitFor)}`);
      if (typeof s.waitFor === 'string' || Array.isArray(s.waitFor)) {
        await findElement(this.page, s.waitFor, { timeout: s.timeout ?? 30000 });
      } else if (!(await this.waitUntil(s.waitFor, s.timeout ?? 30000, depth))) {
        throw new Error(`waitFor タイムアウト: ${label(s.waitFor)}`);
      }
      return;
    }

    if ('extract' in s) {
      const val = await this.extract(s.extract);
      V[s.extract.as] = val;
      this.say(depth, `⇠ extract ${s.extract.as} = ${preview(val)}`);
      return;
    }

    if ('eval' in s) {
      const frame = await resolveFrame(this.page, s.frame);
      const val = await frame.evaluate(s.eval);
      if (s.as) V[s.as] = val;
      this.say(depth, `ƒ eval${s.as ? ` → ${s.as} = ${preview(val)}` : ''}`);
      return;
    }

    if ('screenshot' in s) {
      const opt = typeof s.screenshot === 'string' ? { path: s.screenshot } : s.screenshot;
      const file = this.outPath(opt.path);
      if (opt.selector) {
        const el = await findElement(this.page, opt.selector, { timeout: this.timeout });
        await el.screenshot({ path: file });
      } else {
        await this.page.screenshot({ path: file, fullPage: opt.fullPage ?? true });
      }
      this.say(depth, `📷 ${path.relative(process.cwd(), file)}`);
      return;
    }

    if ('appendCsv' in s) {
      const { file, row, rows } = s.appendCsv;
      const list = rows ? (Array.isArray(rows) ? rows : [rows]) : [row];
      for (const r of list) appendCsv(this.outPath(file), r);
      this.say(depth, `✎ appendCsv ${file} (+${list.length})`);
      return;
    }

    if ('writeJson' in s) {
      const { file, data } = s.writeJson;
      fs.writeFileSync(this.outPath(file), JSON.stringify(data, null, 2));
      this.say(depth, `✎ writeJson ${file}`);
      return;
    }

    throw new Error(`不明なステップ: ${JSON.stringify(raw).slice(0, 120)}`);
  }

  applyWith(w) {
    if (!w) return null;
    const rendered = render(w, this.vars);
    const saved = {};
    for (const k of Object.keys(rendered)) saved[k] = this.vars[k];
    Object.assign(this.vars, rendered);
    return saved;
  }
  restoreWith(saved) {
    if (!saved) return;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete this.vars[k]; else this.vars[k] = v;
    }
  }

  // ---------------------------------------------------------------- 値の抽出
  async extract(spec) {
    const frame = await resolveFrame(this.page, spec.frame);
    // テーブル → [{ヘッダ: 値}, ...]
    if (spec.table) {
      const el = await findElement(this.page, spec.table, { frame: spec.frame, timeout: spec.timeout ?? this.timeout });
      return el.evaluate((t) => {
        const rows = [...t.querySelectorAll('tr')];
        const head = rows.find((r) => r.querySelector('th'));
        const keys = head ? [...head.querySelectorAll('th,td')].map((c) => c.textContent.trim()) : null;
        return rows.filter((r) => r !== head).map((r) => {
          const cells = [...r.querySelectorAll('td,th')].map((c) => c.textContent.trim());
          return keys ? Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ''])) : cells;
        }).filter((r) => (Array.isArray(r) ? r.length : Object.values(r).some(Boolean)));
      });
    }
    const prop = spec.attr ? null : (spec.prop || 'textContent');
    const pick = async (h) => {
      const v = spec.attr ? await h.evaluate((e, a) => e.getAttribute(a), spec.attr) : await h.evaluate((e, p) => e[p], prop);
      let out = typeof v === 'string' ? v.trim() : v;
      if (spec.regex && typeof out === 'string') {
        const m = out.match(new RegExp(spec.regex));
        out = m ? (m[1] ?? m[0]) : null;
      }
      return out;
    };
    if (spec.all) {
      const hs = await frame.$$(typeof spec.all === 'string' ? spec.all : spec.selector);
      return Promise.all(hs.map(pick));
    }
    try {
      const el = await findElement(this.page, spec.selector, { frame: spec.frame, timeout: spec.timeout ?? this.timeout, visible: false });
      return await pick(el);
    } catch (e) {
      if ('default' in spec) return spec.default;
      throw e;
    }
  }

  // ---------------------------------------------------------------- 条件
  async check(cond, depth) {
    if (typeof cond === 'boolean') return cond;
    if (typeof cond === 'string') {
      // "{{...}}" も素の式も Node 側の JS 式として評価
      const expr = cond.replace(/^\{\{\s*|\s*\}\}$/g, '');
      return !!evalExpr(expr, this.vars);
    }
    const c = render(cond, this.vars);
    if (this.dryRun && !('js' in c) && !('all' in c) && !('any' in c) && !('not' in c)) return false;

    if ('not' in cond) return !(await this.check(cond.not, depth));
    if ('all' in cond) { for (const x of cond.all) if (!(await this.check(x, depth))) return false; return true; }
    if ('any' in cond) { for (const x of cond.any) if (await this.check(x, depth)) return true; return false; }
    if ('js' in c) return !!evalExpr(cond.js, this.vars);

    const wait = c.timeout ?? 0;
    if ('exists' in c) return this.poll(async () => (await countElements(this.page, c.exists, c.frame)) > 0, wait);
    if ('notExists' in c) return this.poll(async () => (await countElements(this.page, c.notExists, c.frame)) === 0, wait);
    if ('visible' in c) {
      return findElement(this.page, c.visible, { frame: c.frame, timeout: wait }).then(() => true, () => false);
    }
    if ('urlIncludes' in c) return this.poll(async () => this.page.url().includes(c.urlIncludes), wait);
    if ('pageTextIncludes' in c) {
      return this.poll(async () => (await this.page.evaluate(() => document.body?.innerText || '')).includes(c.pageTextIncludes), wait);
    }
    if ('textIncludes' in c) {
      const { selector, text } = c.textIncludes;
      return this.poll(async () => {
        try {
          const el = await findElement(this.page, selector, { frame: c.frame, timeout: 0, visible: false });
          return (await el.evaluate((e) => e.textContent || '')).includes(text);
        } catch { return false; }
      }, wait);
    }
    if ('expr' in c) {
      const frame = await resolveFrame(this.page, c.frame);
      return this.poll(async () => !!(await frame.evaluate(c.expr)), wait);
    }
    throw new Error(`不明な条件: ${JSON.stringify(cond)}`);
  }

  // 条件全体（any / all / not を含む）が真になるまでポーリング
  async waitUntil(cond, timeout, depth) {
    return this.poll(() => this.check(cond, depth), timeout);
  }

  async poll(fn, timeout) {
    const deadline = Date.now() + timeout;
    for (;;) {
      try { if (await fn()) return true; } catch { /* ページ遷移中など */ }
      if (Date.now() >= deadline) return false;
      await sleep(150);
    }
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function label(x) {
  const s = typeof x === 'string' ? x : JSON.stringify(x);
  return s.length > 70 ? s.slice(0, 67) + '...' : s;
}

function preview(v) {
  const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 77) + '...' : s;
}
