// recflow Studio デモモード（画面収録用）
// examples\.demo-on があると待機し、examples\.demo-go ができたら台本どおりに自動で操作する。
// どちらのファイルも無ければ何もしない（普段の Studio には影響しない）。
(function () {
  'use strict';
  var TEST = /demotest/.test(location.search);   // ブラウザでの確認用（モックで台本だけ流す）
  if (!window.Host || (!Host.real && !TEST)) return;
  var SEP = TEST ? '/' : '\\';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var appDir = null;

  function exists(p) {
    if (TEST) return Promise.resolve(true);
     return Host.call('readFile', { path: p }).then(function () { return true; }, function () { return false; }); }

  // ------------------------------------------------------------ 見た目（カーソル・字幕）
  var css = [
    '#demoCursor{position:fixed;left:-40px;top:-40px;z-index:99999;pointer-events:none;width:28px;height:28px;',
    'transition:left .55s cubic-bezier(.4,0,.2,1),top .55s cubic-bezier(.4,0,.2,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}',
    '#demoRipple{position:fixed;z-index:99998;pointer-events:none;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;',
    'border:3px solid #2F7FD6;opacity:0;transform:scale(.3)}',
    '#demoRipple.go{animation:demoRip .45s ease-out}',
    '@keyframes demoRip{0%{opacity:.9;transform:scale(.3)}100%{opacity:0;transform:scale(1.6)}}',
    '#demoCap{position:fixed;right:28px;bottom:28px;transform:translateY(20px);z-index:99997;pointer-events:none;',
    'background:rgba(31,41,51,.92);color:#fff;font-size:22px;font-weight:700;padding:14px 28px;border-radius:12px;',
    'box-shadow:0 8px 24px rgba(0,0,0,.25);opacity:0;transition:opacity .35s,transform .35s;white-space:nowrap}',
    '#demoCap.on{opacity:1;transform:translateY(0)}',
    '#demoCap small{display:block;font-size:14px;font-weight:400;opacity:.8;margin-top:4px}',
    '#demoTitle{position:fixed;inset:0;z-index:99996;display:flex;flex-direction:column;align-items:center;justify-content:center;',
    'background:rgba(255,255,255,.96);opacity:0;transition:opacity .5s;pointer-events:none}',
    '#demoTitle.on{opacity:1}',
    '#demoTitle h1{font-size:54px;margin:0;color:#1F2933}#demoTitle h1 b{color:#2F7FD6}',
    '#demoTitle p{font-size:22px;color:#5F6B7A;margin:14px 0 0}',
    '.demo-hl{outline:3px solid #2F7FD6 !important;outline-offset:2px;transition:outline .2s}',
  ].join('');

  function setupUi() {
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
    var cur = document.createElement('div');
    cur.id = 'demoCursor';
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28"><path d="M4 2l15 11.5-6.6 1.1 3.9 7.3-2.6 1.4-3.9-7.4L4 20z" fill="#fff" stroke="#1F2933" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cur);
    var rip = document.createElement('div'); rip.id = 'demoRipple'; document.body.appendChild(rip);
    var cap = document.createElement('div'); cap.id = 'demoCap'; document.body.appendChild(cap);
    var t = document.createElement('div'); t.id = 'demoTitle'; document.body.appendChild(t);
  }

  var pos = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  function moveTo(target, ox, oy) {
    var r = target.getBoundingClientRect();
    var x = r.left + (ox != null ? ox : Math.min(r.width / 2, 60));
    var y = r.top + (oy != null ? oy : r.height / 2);
    var cur = $('#demoCursor');
    cur.style.left = x + 'px'; cur.style.top = y + 'px';
    pos = { x: x, y: y };
    return sleep(600);
  }
  function ripple() {
    var rip = $('#demoRipple');
    rip.style.left = pos.x + 'px'; rip.style.top = pos.y + 'px';
    rip.classList.remove('go'); void rip.offsetWidth; rip.classList.add('go');
  }
  function click(target, ox, oy) {
    return moveTo(target, ox, oy).then(function () { ripple(); target.click(); return sleep(450); });
  }
  function caption(text, sub) {
    var cap = $('#demoCap');
    if (!text) { cap.classList.remove('on'); return sleep(300); }
    cap.classList.remove('on');
    return sleep(250).then(function () {
      cap.innerHTML = '';
      cap.appendChild(document.createTextNode(text));
      if (sub) { var s = document.createElement('small'); s.textContent = sub; cap.appendChild(s); }
      cap.classList.add('on');
      return sleep(400);
    });
  }
  function title(h, p) {
    var t = $('#demoTitle');
    if (!h) { t.classList.remove('on'); return sleep(500); }
    t.innerHTML = '<h1>' + h + '</h1>' + (p ? '<p>' + p + '</p>' : '');
    t.classList.add('on');
    return sleep(500);
  }
  // 入力欄に1文字ずつ打つ（Studio 側の input イベントで JSON に反映される）
  function type(input, text, perChar) {
    return click(input).then(function () {
      input.focus();
      input.select();
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      var i = 0;
      return new Promise(function (resolve) {
        (function next() {
          if (i >= text.length) { input.dispatchEvent(new Event('change', { bubbles: true })); resolve(sleep(350)); return; }
          input.value += text[i++];
          input.dispatchEvent(new Event('input', { bubbles: true }));
          setTimeout(next, perChar || 70);
        })();
      });
    });
  }
  function pal(label) { return $$('#palette .pal').filter(function (p) { return p.textContent.indexOf(label) >= 0; })[0]; }
  function propInput(n) { return $$('#props .field input[type=text]')[n || 0]; }
  function tab(name) { return $('.tabs button[data-tab="' + name + '"]'); }
  function blur() { if (document.activeElement) document.activeElement.blur(); }

  // ------------------------------------------------------------ 台本（約1分）
  function script() {
    var St = window.Studio;
    var ex = appDir + SEP + 'examples';
    St.state.dirty = false;
    $('#btnNew').click();
    $('#log').innerHTML = '';

    return Promise.resolve()
      .then(function () { return title('recflow <b>Studio</b>', '録画した操作を、ブロックで組み立てて自動化する'); })
      .then(function () { return sleep(2600); })
      .then(function () { return title(null); })

      // 1. シナリオ名
      .then(function () { return caption('シナリオに名前を付ける'); })
      .then(function () { return type($('#scenarioName'), '会員の一括登録', 110); })
      .then(blur)

      // 2. 録画（ログイン）を置く
      .then(function () { return caption('① Chrome で録画したログイン操作を置く', '録画した JSON がそのまま1ブロックになる'); })
      .then(function () { return click(pal('録画を再生')); })
      .then(function () { return type(propInput(0), 'flows/login.tmpl.json', 45); })
      .then(blur)

      // 3. CSV の行ごとに繰り返す
      .then(function () { return caption('② CSV の行ごとに繰り返す', '会員リストの1行 = 1回分の登録'); })
      .then(function () { return click(pal('CSV の行ごとに')); })
      .then(function () { return type(propInput(0), 'data/members.csv', 45); })
      .then(blur)

      // 4. 繰り返しの中に、登録フォームの録画
      .then(function () { return caption('③ 繰り返しの中に、登録フォームの録画', '入力値は {{row.name}} などの変数に置き換え済み'); })
      .then(function () { return click(pal('録画を再生')); })
      .then(function () { return type(propInput(0), 'flows/register.tmpl.json', 45); })
      .then(blur)

      // 5. 条件分岐
      .then(function () { return caption('④ 登録できたかどうかで分岐する'); })
      .then(function () { return click(pal('条件分岐')); })
      .then(function () { return type(propInput(0), '#member-id', 70); })
      .then(blur)
      .then(function () { return sleep(900); })

      // 6. JSON タブ
      .then(function () { return caption('⑤ 画面のブロックは、そのまま JSON', '1ブロック ＝ 1ステップ'); })
      .then(function () { return click(tab('json')); })
      .then(function () { return sleep(2600); })
      .then(function () { return click(tab('flow')); })

      // 7. 完成版を開いて実行
      .then(function () { return caption('⑥ 完成版のシナリオを開いて実行', '分岐・ループ・ページ送りまで入ったもの'); })
      .then(function () {
        return Host.call('readFile', { path: ex + SEP + 'scenario.json' }).then(function (text) {
          St.state.dirty = false;
          St.load(text, ex + SEP + 'scenario.json');
        });
      })
      .then(function () { return sleep(2200); })
      .then(function () { $('#optHeadful').checked = true; $('#optSlow').checked = false; })
      .then(function () { return caption('▶ 実行すると、ブラウザが自動で動く'); })
      .then(function () { return click($('#btnRun')); })

      // 8. 実行の終わりを待つ
      .then(function () {
        return new Promise(function (resolve) {
          var started = Date.now();
          (function wait() {
            if ((!St.state.running && Date.now() - started > 3000) || Date.now() - started > 120000) resolve();
            else setTimeout(wait, 300);
          })();
        });
      })
      .then(function () { return caption('✔ 完了：5件を登録し、一覧を全ページ取得', '結果は out\\日時\\ に CSV・JSON・スクショで保存'); })
      .then(function () { return moveTo($('#log'), 200, 40); })
      .then(function () { return sleep(4000); })
      .then(function () { return caption(null); })
      .then(function () { return title('recflow <b>Studio</b>', 'npm なし・インストールなしで、職場の PC でも動く'); })
      .then(function () { return sleep(3500); });
  }

  // ------------------------------------------------------------ 起動
  Host.call('getInfo', {}).then(function (info) {
    if (!info || !info.appDir || (info.mock && !TEST)) return;
    appDir = info.appDir;
    return exists(appDir + SEP + 'examples' + SEP + '.demo-on').then(function (on) {
      if (!on) return;
      setupUi();
      var started = false;
      function start() {
        if (started) return;
        started = true;
        var bd = document.getElementById('demoBadge'); if (bd) bd.remove();
        script().catch(function (e) { caption('デモ中断: ' + (e && e.message || e)); });
      }
      var badge = document.createElement('div');
      badge.id = 'demoBadge';
      badge.textContent = '▶ ここをクリックするとデモが始まります';
      badge.style.cssText = 'position:fixed;left:50%;top:45%;transform:translate(-50%,-50%);z-index:99999;background:#2F7FD6;color:#fff;font-size:26px;font-weight:700;padding:22px 40px;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.3);cursor:pointer';
      document.body.appendChild(badge);
      // 待機中に Studio の画面をクリックしても開始する（録画中にほかのアプリを触らずに済む）
      document.addEventListener('mousedown', function (e) {
        if (started) return;
        e.preventDefault(); e.stopPropagation();
        start();
      }, true);
      (function poll() {
        exists(appDir + SEP + 'examples' + SEP + '.demo-go').then(function (go) {
          if (go && !started) start();
          else if (!started) setTimeout(poll, 300);
        });
      })();
    });
  });
})();
