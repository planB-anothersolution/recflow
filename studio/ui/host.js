// C# (WebView2) とのやり取り
//
//   JS → C#  : window.chrome.webview.postMessage({ id, cmd, args })
//   C# → JS  : { id, ok, result, error }   … 呼び出しへの返事
//              { event: 'log', line }       … 実行ログ1行
//              { event: 'exit', code }      … 実行終了
//
// WebView2 の外（普通のブラウザ）で開いたときは、メモリ上の仮ファイルで動くモックになる。
(function () {
  'use strict';
  var listeners = {};
  var pending = {};
  var seq = 0;

  function emit(ev, data) { (listeners[ev] || []).forEach(function (fn) { fn(data); }); }

  function onMessage(msg) {
    if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (e) { return; } }
    if (msg.event) { emit(msg.event, msg); return; }
    var p = pending[msg.id];
    if (!p) return;
    delete pending[msg.id];
    if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error || 'error'));
  }

  var real = !!(window.chrome && window.chrome.webview);
  var call;

  if (real) {
    window.chrome.webview.addEventListener('message', function (e) { onMessage(e.data); });
    call = function (cmd, args) {
      return new Promise(function (resolve, reject) {
        var id = ++seq;
        pending[id] = { resolve: resolve, reject: reject };
        window.chrome.webview.postMessage({ id: id, cmd: cmd, args: args || {} });
      });
    };
  } else {
    // ---------------------------------------------------------------- モック
    var fs = window.__MOCK_FS__ || {};
    var dialogs = window.__MOCK_DIALOGS__ = window.__MOCK_DIALOGS__ || [];
    function join(base, rel) {
      if (/^([A-Za-z]:|\/)/.test(rel)) return rel;
      return (base ? base.replace(/[\\/]+$/, '') + '/' : '') + rel;
    }
    function dirname(p) { return p.replace(/[\\/][^\\/]*$/, ''); }
    var running = null;
    var mock = {
      getInfo: function () { return { mock: true, appDir: '/mock', node: '(mock)', browser: '(mock)' }; },
      openScenario: function () {
        var p = dialogs.shift() || '/mock/examples/scenario.json';
        if (!(p in fs)) throw new Error('mock: ' + p + ' がありません');
        return { path: p, text: fs[p] };
      },
      saveScenario: function (a) {
        var p = a.path || dialogs.shift() || '/mock/examples/new.json';
        fs[p] = a.text; return { path: p };
      },
      importRecording: function () {
        var p = dialogs.shift();
        if (!p) return null;
        return { path: p, text: fs[p] };
      },
      saveFlow: function (a) {
        var p = join(a.baseDir, a.suggest);
        fs[p] = a.text;
        return { path: p, rel: a.suggest };
      },
      pickFile: function (a) {
        var p = dialogs.shift();
        if (!p) return null;
        var base = (a.baseDir || '').replace(/[\\/]+$/, '') + '/';
        return { path: p, rel: p.indexOf(base) === 0 ? p.slice(base.length) : p };
      },
      readFile: function (a) {
        var p = join(a.baseDir, a.path);
        if (!(p in fs)) throw new Error('mock: ' + p + ' がありません');
        return fs[p];
      },
      run: function (a) {
        var lines = ['▶ (mock) ' + a.path, '💬 モック実行です。Windows の Studio では本当に Chrome が動きます。', '✔ 完了 0 ステップ / 0.0s / エラー 0 件'];
        var i = 0;
        running = setInterval(function () {
          if (i < lines.length) emit('log', { line: lines[i++] });
          else { clearInterval(running); running = null; emit('exit', { code: 0 }); }
        }, 150);
        return true;
      },
      stop: function () {
        if (running) { clearInterval(running); running = null; emit('exit', { code: -1 }); }
        return true;
      },
      openFolder: function () { return true; },
    };
    window.__MOCK_FS_REF__ = fs;
    window.__dirname = dirname;
    call = function (cmd, args) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try { resolve(mock[cmd](args || {})); } catch (e) { reject(e); }
        }, 0);
      });
    };
  }

  window.Host = {
    real: real,
    call: call,
    on: function (ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
  };
})();
