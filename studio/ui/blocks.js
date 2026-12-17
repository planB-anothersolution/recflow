// ブロックの定義
// 1つのブロック = シナリオ JSON の1ステップ。画面の並びと JSON が1対1で対応する。
(function () {
  'use strict';

  var GRP = {
    flow: { label: '録画', color: 'var(--c-flow)' },
    ctrl: { label: '分岐・繰り返し', color: 'var(--c-ctrl)' },
    act: { label: 'ページ操作', color: 'var(--c-act)' },
    data: { label: 'データ・記録', color: 'var(--c-data)' },
    raw: { label: 'その他', color: 'var(--c-raw)' },
  };

  function short(v, n) {
    var s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s == null) return '';
    n = n || 60;
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  // ---------------------------------------------------------------- 条件の表示
  var COND_TYPES = [
    { key: 'exists', label: '要素がある', arg: 'sel' },
    { key: 'notExists', label: '要素がない', arg: 'sel' },
    { key: 'visible', label: '要素が表示されている', arg: 'sel' },
    { key: 'pageTextIncludes', label: 'ページに文字がある', arg: 'text' },
    { key: 'textIncludes', label: '要素の中に文字がある', arg: 'seltext' },
    { key: 'urlIncludes', label: 'URL に文字が含まれる', arg: 'text' },
    { key: 'expr', label: 'ページ内の JS が真', arg: 'code' },
    { key: 'js', label: '変数の式が真（例: row.plan === \'pro\'）', arg: 'code' },
    { key: 'json', label: 'JSON で指定（any / all / not）', arg: 'json' },
  ];

  function condType(c, stringMeaning) {
    if (c == null || c === '') return stringMeaning === 'selector' ? 'exists' : 'js';
    if (typeof c === 'string') return stringMeaning === 'selector' ? 'exists' : 'js';
    if (typeof c === 'boolean') return 'json';
    for (var i = 0; i < COND_TYPES.length; i++) {
      var k = COND_TYPES[i].key;
      if (k !== 'json' && k !== 'js' && k in c) return k;
    }
    if ('js' in c) return 'js';
    return 'json';
  }

  function condLabel(c, stringMeaning) {
    if (c == null || c === '') return '(条件なし)';
    if (typeof c === 'string') return stringMeaning === 'selector' ? '要素 ' + short(c, 40) : short(c, 50);
    if (typeof c !== 'object') return String(c);
    if ('exists' in c) return short(c.exists, 40) + ' がある';
    if ('notExists' in c) return short(c.notExists, 40) + ' がない';
    if ('visible' in c) return short(c.visible, 40) + ' が見える';
    if ('pageTextIncludes' in c) return 'ページに「' + short(c.pageTextIncludes, 30) + '」';
    if ('textIncludes' in c) return short(c.textIncludes.selector, 30) + ' に「' + short(c.textIncludes.text, 20) + '」';
    if ('urlIncludes' in c) return 'URL に「' + short(c.urlIncludes, 30) + '」';
    if ('expr' in c) return 'JS: ' + short(c.expr, 40);
    if ('js' in c) return short(c.js, 50);
    if ('not' in c) return 'ではない: ' + condLabel(c.not);
    if ('any' in c) return c.any.map(function (x) { return condLabel(x); }).join(' または ');
    if ('all' in c) return c.all.map(function (x) { return condLabel(x); }).join(' かつ ');
    return short(c, 50);
  }

  // ---------------------------------------------------------------- フィールド
  function F(label, type, key, opts) {
    opts = opts || {};
    return {
      label: label, type: type, key: key, help: opts.help, placeholder: opts.placeholder,
      options: opts.options, stringMeaning: opts.stringMeaning, filter: opts.filter,
      get: opts.get || function (s) { return s[key]; },
      set: opts.set || function (s, v) {
        if (v === '' || v == null || v === false) { if (!opts.keep) delete s[key]; else s[key] = v; }
        else s[key] = v;
      },
    };
  }

  var BLOCKS = [
    // ---- 録画
    { kind: 'flow', grp: 'flow', icon: '⏺', label: '録画を再生',
      desc: 'Chrome Recorder で録画した JSON（flows フォルダ）をそのまま再生します。{{変数}} は実行時に置き換わります。',
      make: function () { return { flow: 'flows/' }; },
      sum: function (s) { return s.flow + (s.with ? '  with ' + Object.keys(s.with).join(', ') : ''); },
      fields: [
        F('録画ファイル', 'file', 'flow', { keep: true, filter: 'json', help: 'シナリオからの相対パス。上の「録画を取り込む」で変数化したものを選ぶと便利' }),
        F('この録画の中だけ変数を上書き', 'kv', 'with', { help: '例: user → {{row.id}}' }),
        F('録画の画面サイズ設定を無視', 'bool', 'skipViewport'),
        F('要素待ちのタイムアウト(ms)', 'number', 'timeout'),
      ] },

    // ---- 制御
    { kind: 'if', grp: 'ctrl', icon: '◇', label: '条件分岐',
      desc: '条件が成り立てば「はい」、成り立たなければ「いいえ」の中を実行します。',
      make: function () { return { if: { exists: '#selector' }, then: [], else: [] }; },
      sum: function (s) { return 'もし ' + condLabel(s.if); },
      slots: [{ key: 'then', label: 'はい' }, { key: 'else', label: 'いいえ' }],
      fields: [F('条件', 'cond', 'if', { keep: true, stringMeaning: 'js' })] },

    { kind: 'forEach', grp: 'ctrl', icon: '↻', label: 'CSV の行ごとに繰り返す',
      desc: 'CSV（または JSON 配列 / {{変数}}）の1行ずつ、中の処理を繰り返します。行は {{row.列名}} で使えます。',
      make: function () { return { forEach: 'data/', as: 'row', continueOnError: true, do: [] }; },
      sum: function (s) { return short(s.forEach, 40) + ' の各行 → {{' + (s.as || 'item') + '}}' + (s.continueOnError ? '（エラー行は飛ばす）' : ''); },
      slots: [{ key: 'do', label: '各行で実行' }, { key: 'onError', label: 'その行でエラーになったとき', when: function (s) { return s.continueOnError; } }],
      fields: [
        F('データ', 'file', 'forEach', { keep: true, filter: 'csv', help: 'CSV ファイル、または {{変数名}}（抽出した配列など）' }),
        F('1行の変数名', 'text', 'as', { placeholder: 'row' }),
        F('行番号の変数名', 'text', 'indexAs', { placeholder: 'index（0 始まり）' }),
        F('エラーの行は記録して次の行へ', 'bool', 'continueOnError'),
      ] },

    { kind: 'repeat', grp: 'ctrl', icon: '🔁', label: '回数を指定して繰り返す',
      desc: '決まった回数だけ繰り返します。途中で抜けるには「ループを抜ける」を中に置きます。',
      make: function () { return { repeat: 3, as: 'i', do: [] }; },
      sum: function (s) { return s.repeat + ' 回（{{' + (s.as || 'i') + '}} = 0〜）'; },
      slots: [{ key: 'do', label: '繰り返す処理' }],
      fields: [F('回数', 'text', 'repeat', { keep: true, help: '数字、または {{変数}}' }), F('回数の変数名', 'text', 'as', { placeholder: 'i' })] },

    { kind: 'while', grp: 'ctrl', icon: '⟳', label: '条件の間 繰り返す',
      desc: '条件が成り立っている間、繰り返します。無限ループ防止の上限つき。',
      make: function () { return { while: { exists: '#next:not([disabled])' }, max: 50, do: [] }; },
      sum: function (s) { return condLabel(s.while) + ' の間（最大 ' + (s.max || 100) + ' 回）'; },
      slots: [{ key: 'do', label: '繰り返す処理' }],
      fields: [F('条件', 'cond', 'while', { keep: true, stringMeaning: 'js' }), F('最大回数', 'number', 'max'), F('回数の変数名', 'text', 'as', { placeholder: 'i' })] },

    { kind: 'break', grp: 'ctrl', icon: '⤴', label: 'ループを抜ける',
      desc: 'いちばん内側の繰り返しを終わらせます。条件を付けると、その条件のときだけ抜けます。',
      make: function () { return { break: true, when: { exists: '#next[disabled]' } }; },
      sum: function (s) { return s.when ? 'もし ' + condLabel(s.when) : '（無条件）'; },
      fields: [F('条件（空なら必ず抜ける）', 'cond', 'when', { stringMeaning: 'js', optional: true })] },

    { kind: 'try', grp: 'ctrl', icon: '🛡', label: 'エラー処理',
      desc: '「試す」の中でエラーが起きたら「エラー時」を実行します（エラー内容は {{error}}）。「最後に」は必ず実行されます。',
      make: function () { return { try: [], catch: [{ log: 'エラー: {{error}}' }] }; },
      sum: function () { return ''; },
      slots: [{ key: 'try', label: '試す' }, { key: 'catch', label: 'エラー時' }, { key: 'finally', label: '最後に（任意）' }],
      fields: [F('エラー時に自動でスクショ', 'bool', 'screenshotOnError', {
        get: function (s) { return s.screenshotOnError !== false; },
        set: function (s, v) { if (v) delete s.screenshotOnError; else s.screenshotOnError = false; } })] },

    { kind: 'call', grp: 'ctrl', icon: '↪', label: 'サブルーチンを呼ぶ',
      desc: '「サブルーチン（ブロック）」として定義した処理を呼び出します。',
      make: function () { return { call: '' }; },
      sum: function (s) { return s.call; },
      fields: [F('サブルーチン名', 'blockName', 'call', { keep: true }), F('変数の上書き', 'kv', 'with')] },

    { kind: 'stop', grp: 'ctrl', icon: '⏹', label: '中断する',
      desc: 'シナリオをここで止めます（終了コード 3）。',
      make: function () { return { stop: '理由' }; },
      sum: function (s) { return s.stop; },
      fields: [F('理由（ログに出ます）', 'text', 'stop', { keep: true })] },

    { kind: 'fail', grp: 'ctrl', icon: '✖', label: 'エラーにする',
      desc: 'わざとエラーを起こします。「エラー処理」や「エラーの行は次へ」と組み合わせて使います。',
      make: function () { return { fail: 'メッセージ' }; },
      sum: function (s) { return s.fail; },
      fields: [F('メッセージ', 'text', 'fail', { keep: true })] },

    // ---- ページ操作
    { kind: 'goto', grp: 'act', icon: '🌐', label: 'ページを開く',
      make: function () { return { goto: '{{baseUrl}}/' }; },
      sum: function (s) { return s.goto; },
      fields: [F('URL', 'text', 'goto', { keep: true })] },

    { kind: 'click', grp: 'act', icon: '👆', label: 'クリック',
      desc: 'セレクタは CSS のほか aria/ラベル・text/文字 も使えます。',
      make: function () { return { click: '#button' }; },
      sum: function (s) { return short(s.click, 50); },
      fields: [F('セレクタ', 'text', 'click', { keep: true }), F('クリック後のページ遷移を待つ', 'bool', 'navigate'), F('タイムアウト(ms)', 'number', 'timeout')] },

    { kind: 'fill', grp: 'act', icon: '⌨', label: '入力する',
      desc: 'テキスト欄・セレクト・チェックボックスに値を入れます（チェックは on / off）。',
      make: function () { return { fill: { '#name': '{{row.name}}' } }; },
      sum: function (s) { return Object.keys(s.fill || {}).map(function (k) { return k + '=' + s.fill[k]; }).join(', '); },
      fields: [F('セレクタ → 値', 'kv', 'fill', { keep: true })] },

    { kind: 'press', grp: 'act', icon: '⏎', label: 'キーを押す',
      make: function () { return { press: 'Enter' }; },
      sum: function (s) { return s.press; },
      fields: [F('キー', 'text', 'press', { keep: true, help: 'Enter / Tab / Escape / ArrowDown など' }), F('押した後のページ遷移を待つ', 'bool', 'navigate')] },

    { kind: 'waitFor', grp: 'act', icon: '⏱', label: '待つ（条件）',
      desc: '要素が出る・文字が出る などの条件が成り立つまで待ちます。固定秒数より速くて確実です。',
      make: function () { return { waitFor: '#result', timeout: 10000 }; },
      sum: function (s) { return condLabel(s.waitFor, 'selector'); },
      fields: [F('待つ条件', 'cond', 'waitFor', { keep: true, stringMeaning: 'selector' }), F('タイムアウト(ms)', 'number', 'timeout')] },

    { kind: 'wait', grp: 'act', icon: '⌛', label: '待つ（秒数）',
      make: function () { return { wait: 1000 }; },
      sum: function (s) { return s.wait + ' ms'; },
      fields: [F('ミリ秒', 'number', 'wait', { keep: true })] },

    // ---- データ
    { kind: 'extract', grp: 'data', icon: '⇠', label: '値を取り出す',
      desc: '画面の文字・属性・表を変数に取り出します。',
      make: function () { return { extract: { selector: '#id', as: 'value' } }; },
      sum: function (s) {
        var e = s.extract || {};
        var src = e.table ? '表 ' + e.table : e.all ? '全部 ' + (typeof e.all === 'string' ? e.all : e.selector) : e.selector;
        return '{{' + e.as + '}} ← ' + short(src, 40);
      },
      fields: [{ label: '取り出し方', type: 'extract' }] },

    { kind: 'set', grp: 'data', icon: '=', label: '変数に入れる',
      desc: '値には {{式}} も書けます。例: {{ collected.concat(pageRows) }}',
      make: function () { return { set: { name: 'value' } }; },
      sum: function (s) { return Object.keys(s.set || {}).join(', '); },
      fields: [F('変数名 → 値', 'kv', 'set', { keep: true })] },

    { kind: 'appendCsv', grp: 'data', icon: '✎', label: 'CSV に1行追加',
      desc: '結果フォルダ（out/日時/）の CSV に追記します。Excel で開ける形式です。',
      make: function () { return { appendCsv: { file: 'results.csv', row: { '名前': '{{row.name}}', '結果': '{{status}}' } } }; },
      sum: function (s) { return (s.appendCsv || {}).file; },
      fields: [
        F('ファイル名', 'text', 'file', { keep: true, get: function (s) { return (s.appendCsv || {}).file; }, set: function (s, v) { s.appendCsv = s.appendCsv || {}; s.appendCsv.file = v; } }),
        F('列名 → 値', 'kv', 'row', { get: function (s) { return (s.appendCsv || {}).row; }, set: function (s, v) { s.appendCsv = s.appendCsv || {}; if (v) s.appendCsv.row = v; else delete s.appendCsv.row; } }),
        F('配列をまとめて追加（{{変数}}）', 'text', 'rows', { get: function (s) { return (s.appendCsv || {}).rows; }, set: function (s, v) { s.appendCsv = s.appendCsv || {}; if (v) s.appendCsv.rows = v; else delete s.appendCsv.rows; } }),
      ] },

    { kind: 'screenshot', grp: 'data', icon: '📷', label: 'スクリーンショット',
      make: function () { return { screenshot: 'shot-{{index}}.png' }; },
      sum: function (s) { return typeof s.screenshot === 'string' ? s.screenshot : (s.screenshot || {}).path; },
      fields: [
        F('ファイル名', 'text', 'path', { get: function (s) { return typeof s.screenshot === 'string' ? s.screenshot : (s.screenshot || {}).path; },
          set: function (s, v) { if (typeof s.screenshot === 'object') s.screenshot.path = v; else s.screenshot = v; } }),
        F('この要素だけ撮る（任意）', 'text', 'selector', { get: function (s) { return typeof s.screenshot === 'object' ? s.screenshot.selector : ''; },
          set: function (s, v) {
            var p = typeof s.screenshot === 'string' ? s.screenshot : (s.screenshot || {}).path;
            s.screenshot = v ? { path: p, selector: v } : p;
          } }),
      ] },

    { kind: 'writeJson', grp: 'data', icon: '{}', label: 'JSON に保存',
      make: function () { return { writeJson: { file: 'data.json', data: '{{collected}}' } }; },
      sum: function (s) { return (s.writeJson || {}).file; },
      fields: [
        F('ファイル名', 'text', 'file', { get: function (s) { return (s.writeJson || {}).file; }, set: function (s, v) { s.writeJson = s.writeJson || {}; s.writeJson.file = v; } }),
        F('データ', 'text', 'data', { get: function (s) { return (s.writeJson || {}).data; }, set: function (s, v) { s.writeJson = s.writeJson || {}; s.writeJson.data = v; } }),
      ] },

    { kind: 'log', grp: 'data', icon: '💬', label: 'ログに出す',
      make: function () { return { log: '{{row.name}} を処理中' }; },
      sum: function (s) { return short(s.log, 60); },
      fields: [F('メッセージ', 'text', 'log', { keep: true })] },

    { kind: 'eval', grp: 'data', icon: 'ƒ', label: 'ページ内で JS 実行',
      make: function () { return { eval: 'document.title', as: 'title' }; },
      sum: function (s) { return (s.as ? '{{' + s.as + '}} ← ' : '') + short(s.eval, 40); },
      fields: [F('JavaScript（式）', 'textarea', 'eval', { keep: true }), F('結果を入れる変数', 'text', 'as')] },

    // ---- その他（Recorder の生ステップなど）
    { kind: 'raw', grp: 'raw', icon: '⏺', label: 'Recorder のステップ', palette: false,
      desc: 'Chrome Recorder 形式のステップ1つです。JSON で編集します。',
      sum: function (s) { return s.type + ' ' + short((s.selectors && s.selectors[0]) || s.url || s.value || '', 40); },
      fields: [] },
    { kind: 'unknown', grp: 'raw', icon: '?', label: '不明なステップ', palette: false, sum: function (s) { return short(s, 60); }, fields: [] },
  ];

  var BY = {};
  BLOCKS.forEach(function (b) { BY[b.kind] = b; });

  var ORDER = ['if', 'forEach', 'repeat', 'while', 'try', 'call', 'flow', 'break'];
  var SIMPLE = ['log', 'set', 'wait', 'stop', 'fail', 'goto', 'click', 'fill', 'press', 'waitFor', 'extract', 'eval', 'screenshot', 'appendCsv', 'writeJson'];

  function kindOf(s) {
    if (!s || typeof s !== 'object') return 'unknown';
    for (var i = 0; i < ORDER.length; i++) if (ORDER[i] in s) return ORDER[i];
    if (s.type) return 'raw';
    for (var j = 0; j < SIMPLE.length; j++) if (SIMPLE[j] in s) return SIMPLE[j];
    return 'unknown';
  }

  window.Blocks = {
    GRP: GRP, LIST: BLOCKS, BY: BY, kindOf: kindOf,
    COND_TYPES: COND_TYPES, condType: condType, condLabel: condLabel, short: short,
  };
})();
