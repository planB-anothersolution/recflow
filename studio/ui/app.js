// recflow Studio 本体（ビルド不要の素の JavaScript）
(function () {
  'use strict';
  var B = window.Blocks;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var SLOT_KEYS = ['then', 'else', 'do', 'onError', 'try', 'catch', 'finally'];

  // ================================================================ 状態
  var S = {
    scenario: emptyScenario(),
    path: null,          // 保存先のフルパス
    baseDir: null,       // シナリオのあるフォルダ（flows/ や data/ の基準）
    dirty: false,
    selected: null,      // 選択中のステップ（オブジェクトそのもの）
    collapsed: new WeakSet(),
    running: false,
    undo: [],
  };

  function emptyScenario() { return { name: '', vars: {}, steps: [] }; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function dirname(p) { return p ? p.replace(/[\\/][^\\/]*$/, '') : null; }
  function basename(p) { return p ? p.replace(/^.*[\\/]/, '') : ''; }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'style' && typeof attrs[k] === 'object') {
        Object.keys(attrs[k]).forEach(function (sk) {
          if (sk.slice(0, 2) === '--') e.style.setProperty(sk, attrs[k][sk]); else e.style[sk] = attrs[k][sk];
        });
      }
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  // ---- 変更の記録（元に戻す用）
  function snapshot() {
    S.undo.push(JSON.stringify(S.scenario));
    if (S.undo.length > 100) S.undo.shift();
  }
  function changed(opts) {
    S.dirty = true;
    updateTitle();
    if (!opts || opts.tree !== false) renderTree();
    if (opts && opts.props) renderProps();
  }
  function undo() {
    var prev = S.undo.pop();
    if (!prev) return;
    // 選択を保つため、選択中ブロックの位置（パス）を覚えておく
    var path = pathOf(S.selected);
    S.scenario = JSON.parse(prev);
    S.selected = path ? stepAt(path) : null;
    S.dirty = true;
    renderAll();
  }

  // ================================================================ ツリーの走査
  // roots: [{ owner, key, title }]  owner[key] がステップ配列
  function roots() {
    var r = [{ owner: S.scenario, key: 'steps', title: 'メイン' }];
    var blocks = S.scenario.blocks || {};
    Object.keys(blocks).forEach(function (name) { r.push({ owner: blocks, key: name, title: name, isBlock: true }); });
    return r;
  }

  // 全ステップを訪問: fn(step, owner, key, index, ancestors)
  function walk(fn) {
    function visit(owner, key, anc) {
      var arr = owner[key];
      if (!Array.isArray(arr)) return;
      arr.forEach(function (s, i) {
        if (fn(s, owner, key, i, anc) === false) return;
        if (s && typeof s === 'object') SLOT_KEYS.forEach(function (k) { if (Array.isArray(s[k])) visit(s, k, anc.concat([s])); });
      });
    }
    roots().forEach(function (r) { visit(r.owner, r.key, []); });
  }

  function locate(step) {
    var found = null;
    walk(function (s, owner, key, index, anc) { if (s === step) found = { owner: owner, key: key, index: index, ancestors: anc }; });
    return found;
  }

  // 位置を文字列パスで（undo 後の再選択用）
  function pathOf(step) {
    if (!step) return null;
    var res = null;
    function visit(arr, prefix) {
      (arr || []).forEach(function (s, i) {
        var p = prefix.concat([i]);
        if (s === step) res = p;
        if (s && typeof s === 'object') SLOT_KEYS.forEach(function (k) { if (Array.isArray(s[k])) visit(s[k], p.concat([k])); });
      });
    }
    roots().forEach(function (r) { visit(r.owner[r.key], [r.isBlock ? 'blocks:' + r.key : 'steps']); });
    return res;
  }
  function stepAt(path) {
    var head = path[0];
    var arr = head === 'steps' ? S.scenario.steps : (S.scenario.blocks || {})[head.slice(7)];
    var cur = null;
    for (var i = 1; i < path.length; i++) {
      if (typeof path[i] === 'number') { cur = arr && arr[path[i]]; }
      else { arr = cur && cur[path[i]]; }
    }
    return cur || null;
  }

  function contains(parent, child) {
    var hit = false;
    (function visit(s) {
      if (!s || typeof s !== 'object' || hit) return;
      SLOT_KEYS.forEach(function (k) { (Array.isArray(s[k]) ? s[k] : []).forEach(function (c) { if (c === child) hit = true; visit(c); }); });
    })(parent);
    return hit;
  }

  // ================================================================ パレット
  function renderPalette() {
    var pal = $('#palette');
    Object.keys(B.GRP).forEach(function (g) {
      var items = B.LIST.filter(function (b) { return b.grp === g && b.palette !== false; });
      if (!items.length) return;
      pal.appendChild(el('h4', { text: B.GRP[g].label }));
      items.forEach(function (b) {
        var item = el('div', { class: 'pal', draggable: 'true', title: b.desc || '', style: { '--grp': B.GRP[g].color } }, [
          el('span', { class: 'ic', text: b.icon }), el('span', { text: b.label }),
        ]);
        item.addEventListener('dragstart', function (e) { drag = { kind: b.kind }; e.dataTransfer.setData('text/plain', b.kind); e.dataTransfer.effectAllowed = 'copy'; });
        item.addEventListener('dragend', function () { drag = null; clearOver(); });
        item.addEventListener('click', function () { insertNew(b.kind); });
        pal.appendChild(item);
      });
    });
  }

  function insertNew(kind) {
    var def = B.BY[kind];
    var step = def.make();
    snapshot();
    var loc = S.selected && locate(S.selected);
    if (loc) {
      // 選択中が「中身が空の入れ物」なら、その中へ。そうでなければ下に追加
      var def2 = B.BY[B.kindOf(S.selected)];
      var firstSlot = def2.slots && def2.slots[0];
      if (firstSlot && (!S.selected[firstSlot.key] || !S.selected[firstSlot.key].length)) {
        S.selected[firstSlot.key] = [step];
      } else {
        loc.owner[loc.key].splice(loc.index + 1, 0, step);
      }
    } else {
      S.scenario.steps.push(step);
    }
    S.selected = step;
    changed({ props: true });
    scrollToSelected();
  }

  // ================================================================ ドラッグ＆ドロップ
  var drag = null; // { kind } または { step }

  function clearOver() { document.querySelectorAll('.drop.over').forEach(function (d) { d.classList.remove('over'); }); }

  function dropZone(owner, key, index) {
    var d = el('div', { class: 'drop' });
    d.addEventListener('dragover', function (e) {
      if (!drag) return;
      if (drag.step && (owner === drag.step || contains(drag.step, owner))) return; // 自分の中には置けない
      e.preventDefault();
      clearOver();
      d.classList.add('over');
    });
    d.addEventListener('dragleave', function () { d.classList.remove('over'); });
    d.addEventListener('drop', function (e) {
      e.preventDefault();
      clearOver();
      if (!drag) return;
      snapshot();
      var step;
      var idx = index;
      if (drag.kind) step = B.BY[drag.kind].make();
      else {
        step = drag.step;
        var from = locate(step);
        if (from) {
          from.owner[from.key].splice(from.index, 1);
          if (from.owner === owner && from.key === key && from.index < idx) idx--;
        }
      }
      if (!Array.isArray(owner[key])) owner[key] = [];
      owner[key].splice(idx, 0, step);
      S.selected = step;
      drag = null;
      changed({ props: true });
    });
    return d;
  }

  // ================================================================ ツリー描画
  function renderTree() {
    var tree = $('#tree');
    var scrollTop = $('#center').scrollTop;
    tree.innerHTML = '';
    roots().forEach(function (r) {
      var head = el('div', { class: 'root-head' });
      if (r.isBlock) {
        var name = el('input', { type: 'text', value: r.key, title: 'サブルーチン名' });
        name.addEventListener('change', function () { renameBlockDef(r.key, name.value.trim()); });
        head.appendChild(el('span', { text: 'サブルーチン' }));
        head.appendChild(name);
        head.appendChild(el('button', { class: 'ghost small', text: '削除', onclick: function () {
          if (!confirm('サブルーチン「' + r.key + '」を削除しますか？')) return;
          snapshot(); delete S.scenario.blocks[r.key];
          if (!Object.keys(S.scenario.blocks).length) delete S.scenario.blocks;
          changed();
        } }));
      } else head.appendChild(el('span', { text: '▶ メイン（上から順に実行）' }));
      tree.appendChild(el('div', { class: 'root' }, [head, renderList(r.owner, r.key)]));
    });
    $('#center').scrollTop = scrollTop;
  }

  function renderList(owner, key) {
    var arr = owner[key] || [];
    var list = el('div', { class: 'list' + (arr.length ? '' : ' empty') });
    list.appendChild(dropZone(owner, key, 0));
    arr.forEach(function (step, i) {
      list.appendChild(renderBlock(step));
      list.appendChild(dropZone(owner, key, i + 1));
    });
    return list;
  }

  function renderBlock(step) {
    var kind = B.kindOf(step);
    var def = B.BY[kind];
    var color = B.GRP[def.grp].color;
    var hasSlots = def.slots && def.slots.length;
    var collapsed = S.collapsed.has(step);
    var blk = el('div', { class: 'blk' + (S.selected === step ? ' sel' : '') + (step.skip ? ' skip' : ''), style: { '--grp': color } });

    var sum = '';
    try { sum = def.sum(step) || ''; } catch (e) { sum = ''; }
    var head = el('div', { class: 'bh', draggable: 'true' }, [
      hasSlots ? el('button', { class: 'collapse', text: collapsed ? '▸' : '▾', title: '折りたたむ', onclick: function (e) {
        e.stopPropagation();
        if (collapsed) S.collapsed.delete(step); else S.collapsed.add(step);
        renderTree();
      } }) : el('span', { style: { width: '16px' } }),
      el('span', { class: 'ic', text: def.icon }),
      el('span', { class: 'title', text: kind === 'raw' ? step.type : def.label }),
      el('span', { class: 'sum', text: sum, title: sum }),
      el('span', { class: 'tools' }, [
        el('button', { text: '↑', title: '上へ', onclick: function (e) { e.stopPropagation(); move(step, -1); } }),
        el('button', { text: '↓', title: '下へ', onclick: function (e) { e.stopPropagation(); move(step, 1); } }),
        el('button', { text: '⧉', title: '複製', onclick: function (e) { e.stopPropagation(); duplicate(step); } }),
        el('button', { text: '✕', title: '削除 (Delete)', onclick: function (e) { e.stopPropagation(); remove(step); } }),
      ]),
    ]);
    head.addEventListener('click', function () { select(step); });
    head.addEventListener('dragstart', function (e) {
      drag = { step: step };
      e.dataTransfer.setData('text/plain', 'move');
      e.dataTransfer.effectAllowed = 'move';
      setTimeout(function () { blk.classList.add('dragging'); }, 0);
    });
    head.addEventListener('dragend', function () { drag = null; blk.classList.remove('dragging'); clearOver(); });
    blk.appendChild(head);

    if (hasSlots && !collapsed) {
      def.slots.forEach(function (slot) {
        if (slot.when && !slot.when(step)) return;
        blk.appendChild(el('div', { class: 'slot' }, [
          el('div', { class: 'slot-label', text: slot.label }),
          renderList(step, slot.key),
        ]));
      });
    }
    return blk;
  }

  function select(step) {
    S.selected = step;
    document.querySelectorAll('.blk.sel').forEach(function (b) { b.classList.remove('sel'); });
    renderTree();
    renderProps();
  }
  function scrollToSelected() {
    setTimeout(function () { var s = document.querySelector('.blk.sel'); if (s) s.scrollIntoView({ block: 'nearest' }); }, 0);
  }
  function move(step, d) {
    var loc = locate(step);
    if (!loc) return;
    var arr = loc.owner[loc.key];
    var j = loc.index + d;
    if (j < 0 || j >= arr.length) return;
    snapshot();
    arr.splice(loc.index, 1);
    arr.splice(j, 0, step);
    changed();
  }
  function duplicate(step) {
    var loc = locate(step);
    if (!loc) return;
    snapshot();
    var c = clone(step);
    loc.owner[loc.key].splice(loc.index + 1, 0, c);
    S.selected = c;
    changed({ props: true });
  }
  function remove(step) {
    var loc = locate(step);
    if (!loc) return;
    snapshot();
    loc.owner[loc.key].splice(loc.index, 1);
    // 空になった else / finally / onError は JSON から消して見通しをよくする
    if (!loc.owner[loc.key].length && ['else', 'finally', 'onError', 'catch'].indexOf(loc.key) >= 0) delete loc.owner[loc.key];
    if (S.selected === step) S.selected = null;
    changed({ props: true });
  }
  function renameBlockDef(oldName, newName) {
    if (!newName || newName === oldName) return renderTree();
    var blocks = S.scenario.blocks;
    if (blocks[newName]) { alert('同じ名前のサブルーチンがあります'); return renderTree(); }
    snapshot();
    var next = {};
    Object.keys(blocks).forEach(function (k) { next[k === oldName ? newName : k] = blocks[k]; });
    S.scenario.blocks = next;
    walk(function (s) { if (s && s.call === oldName) s.call = newName; });
    changed();
  }

  // ================================================================ プロパティ
  var lastFocus = null;
  var pendingSnap = false;

  function bindInput(input, onValue) {
    input.addEventListener('focus', function () { lastFocus = input; pendingSnap = true; });
    input.addEventListener('input', function () {
      if (pendingSnap) { snapshot(); pendingSnap = false; }
      onValue();
      changed();
    });
  }

  function scopeVars(step) {
    var names = {};
    Object.keys(S.scenario.vars || {}).forEach(function (k) { names[k] = 1; });
    var loc = step && locate(step);
    (loc ? loc.ancestors : []).forEach(function (a) {
      var k = B.kindOf(a);
      if (k === 'forEach') { names[a.as || 'item'] = 1; names[a.indexAs || 'index'] = 1; }
      if (k === 'repeat' || k === 'while') names[a.as || 'i'] = 1;
      if (k === 'try') names.error = 1;
    });
    walk(function (s) {
      if (!s || typeof s !== 'object') return;
      if (s.extract && s.extract.as) names[s.extract.as] = 1;
      if (s.eval && s.as) names[s.as] = 1;
      if (s.set) Object.keys(s.set).forEach(function (k) { names[k] = 1; });
    });
    return Object.keys(names);
  }

  function renderProps() {
    var p = $('#props');
    p.innerHTML = '';
    var step = S.selected;
    if (!step || !locate(step)) { S.selected = null; p.appendChild(el('div', { class: 'empty', text: 'ブロックを選ぶと、ここで設定できます' })); return; }
    var kind = B.kindOf(step);
    var def = B.BY[kind];
    p.appendChild(el('h3', {}, [el('span', { text: def.icon }), el('span', { text: kind === 'raw' ? 'Recorder: ' + step.type : def.label })]));
    if (def.desc) p.appendChild(el('p', { class: 'desc', text: def.desc }));

    def.fields.forEach(function (f) { p.appendChild(renderField(step, f)); });

    // 変数チップ（クリックで、最後に触った入力欄へ {{名前}} を挿入）
    var vars = scopeVars(step);
    if (vars.length) {
      var chips = el('div', { class: 'chips' });
      vars.forEach(function (v) {
        chips.appendChild(el('span', { class: 'chip', text: '{{' + v + '}}', title: 'クリックで入力欄に挿入', onmousedown: function (e) {
          e.preventDefault();
          if (!lastFocus || !document.body.contains(lastFocus)) return;
          var t = lastFocus;
          var ins = '{{' + v + '}}';
          var a = t.selectionStart != null ? t.selectionStart : t.value.length;
          var b = t.selectionEnd != null ? t.selectionEnd : t.value.length;
          t.value = t.value.slice(0, a) + ins + t.value.slice(b);
          t.setSelectionRange(a + ins.length, a + ins.length);
          t.dispatchEvent(new Event('input'));
        } }));
      });
      p.appendChild(el('div', { class: 'field' }, [el('label', { text: '使える変数' }), chips]));
    }

    // 無効化
    var skip = el('input', { type: 'checkbox' });
    skip.checked = !!step.skip;
    skip.addEventListener('change', function () { snapshot(); if (skip.checked) step.skip = true; else delete step.skip; changed(); });
    p.appendChild(el('div', { class: 'field' }, [el('label', { class: 'check' }, [skip, 'このブロックを一時的に無効にする'])]));

    // JSON 直接編集
    var ta = el('textarea', { spellcheck: 'false' });
    ta.value = JSON.stringify(step, null, 2);
    var err = el('span', { class: 'err' });
    var raw = el('details', { class: 'raw' }, [
      el('summary', { text: 'JSON で編集' }), ta,
      el('div', { class: 'row' }, [el('button', { text: '反映', onclick: function () {
        try {
          var obj = JSON.parse(ta.value);
          snapshot();
          Object.keys(step).forEach(function (k) { delete step[k]; });
          Object.assign(step, obj);
          changed({ props: true });
        } catch (e) { err.textContent = e.message; }
      } }), err]),
    ]);
    if (kind === 'raw' || kind === 'unknown') raw.open = true;
    p.appendChild(raw);
  }

  function renderField(step, f) {
    var wrap = el('div', { class: 'field' });
    if (f.type !== 'bool') wrap.appendChild(el('label', { text: f.label }));
    var v = f.get(step);

    if (f.type === 'text' || f.type === 'number') {
      var inp = el('input', { type: 'text', placeholder: f.placeholder || '' });
      inp.value = v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
      bindInput(inp, function () {
        var x = inp.value;
        if (f.type === 'number' && x !== '' && !isNaN(Number(x))) x = Number(x);
        f.set(step, x);
      });
      wrap.appendChild(inp);
    } else if (f.type === 'textarea') {
      var ta = el('textarea', { rows: '4', spellcheck: 'false' });
      ta.value = v || '';
      bindInput(ta, function () { f.set(step, ta.value); });
      wrap.appendChild(ta);
    } else if (f.type === 'bool') {
      var cb = el('input', { type: 'checkbox' });
      cb.checked = !!v;
      cb.addEventListener('change', function () { snapshot(); f.set(step, cb.checked); changed({ props: true }); });
      wrap.appendChild(el('label', { class: 'check' }, [cb, f.label]));
    } else if (f.type === 'file') {
      var fi = el('input', { type: 'text' });
      fi.value = v || '';
      bindInput(fi, function () { f.set(step, fi.value); });
      var btn = el('button', { text: '参照…', onclick: function () {
        if (!S.baseDir) { alert('先にシナリオを保存してください（ファイルの場所の基準になります）'); return; }
        Host.call('pickFile', { filter: f.filter, baseDir: S.baseDir }).then(function (r) {
          if (!r) return;
          snapshot(); f.set(step, r.rel); changed({ props: true });
        }).catch(showError);
      } });
      wrap.appendChild(el('div', { class: 'inline' }, [fi, btn]));
    } else if (f.type === 'kv') {
      wrap.appendChild(kvEditor(v || {}, function (obj) { f.set(step, Object.keys(obj).length ? obj : null); }));
    } else if (f.type === 'blockName') {
      var sel = el('select');
      sel.appendChild(el('option', { value: '', text: '（選ぶ）' }));
      Object.keys(S.scenario.blocks || {}).forEach(function (n) { sel.appendChild(el('option', { value: n, text: n })); });
      sel.value = v || '';
      sel.addEventListener('change', function () { snapshot(); f.set(step, sel.value); changed(); });
      wrap.appendChild(sel);
    } else if (f.type === 'cond') {
      wrap.appendChild(condEditor(step, f));
    } else if (f.type === 'extract') {
      wrap.appendChild(extractEditor(step));
    }
    if (f.help) wrap.appendChild(el('div', { class: 'help', text: f.help }));
    return wrap;
  }

  // ---- キー → 値 の表
  function kvEditor(obj, commit) {
    var rows = Object.keys(obj).map(function (k) { return [k, obj[k]]; });
    var table = el('table', { class: 'kv' });
    function toObj() {
      var o = {};
      rows.forEach(function (r) { if (r[0] !== '') o[r[0]] = r[1]; });
      return o;
    }
    function draw() {
      table.innerHTML = '';
      rows.forEach(function (r, i) {
        var k = el('input', { type: 'text', placeholder: '名前' });
        var v = el('input', { type: 'text', placeholder: '値' });
        k.value = r[0];
        v.value = typeof r[1] === 'object' ? JSON.stringify(r[1]) : String(r[1] == null ? '' : r[1]);
        bindInput(k, function () { r[0] = k.value; commit(toObj()); });
        bindInput(v, function () { r[1] = v.value; commit(toObj()); });
        table.appendChild(el('tr', {}, [el('td', {}, [k]), el('td', {}, [v]), el('td', {}, [
          el('button', { class: 'ghost small', text: '✕', onclick: function () { snapshot(); rows.splice(i, 1); commit(toObj()); changed(); draw(); } }),
        ])]));
      });
      table.appendChild(el('tr', {}, [el('td', { colspan: '3' }, [
        el('button', { class: 'ghost small', text: '＋ 追加', onclick: function () { rows.push(['', '']); draw(); } }),
      ])]));
    }
    draw();
    return table;
  }

  // ---- 条件エディタ
  function condEditor(step, f) {
    var box = el('div');
    var c = f.get(step);
    var none = f.optional && (c == null || c === '');
    var type = none ? '' : B.condType(c, f.stringMeaning);
    var sel = el('select');
    if (f.optional) sel.appendChild(el('option', { value: '', text: '（条件なし）' }));
    B.COND_TYPES.forEach(function (t) {
      if (t.key === 'js' && f.stringMeaning === 'selector') return;
      sel.appendChild(el('option', { value: t.key, text: t.label }));
    });
    sel.value = type;
    box.appendChild(sel);

    var area = el('div', { style: { marginTop: '4px' } });
    box.appendChild(area);

    function setCond(v) { f.set(step, v); }

    function draw() {
      area.innerHTML = '';
      var t = sel.value;
      var cur = f.get(step);
      if (!t) return;
      var def = B.COND_TYPES.filter(function (x) { return x.key === t; })[0];
      if (def.arg === 'sel' || def.arg === 'text' || def.arg === 'code') {
        var inp = def.arg === 'code' ? el('textarea', { rows: '2', spellcheck: 'false' }) : el('input', { type: 'text' });
        var val = '';
        if (t === 'js') val = typeof cur === 'string' ? cur : (cur && cur.js) || '';
        else if (t === 'exists' && typeof cur === 'string') val = cur;
        else if (cur && typeof cur === 'object' && t in cur) val = cur[t];
        inp.value = val;
        inp.placeholder = def.arg === 'sel' ? '#id / .class / aria/ラベル / text/文字' : '';
        bindInput(inp, function () {
          if (t === 'js') setCond(inp.value);
          else if (t === 'exists' && f.stringMeaning === 'selector') setCond(inp.value);
          else { var o = {}; o[t] = inp.value; var to = cur && typeof cur === 'object' && cur.timeout; if (to) o.timeout = to; setCond(o); }
        });
        area.appendChild(inp);
      } else if (def.arg === 'seltext') {
        var ti = (cur && cur.textIncludes) || {};
        var s1 = el('input', { type: 'text', placeholder: 'セレクタ' });
        var s2 = el('input', { type: 'text', placeholder: '含まれる文字' });
        s1.value = ti.selector || ''; s2.value = ti.text || '';
        var upd = function () { setCond({ textIncludes: { selector: s1.value, text: s2.value } }); };
        bindInput(s1, upd); bindInput(s2, upd);
        area.appendChild(s1); area.appendChild(el('div', { style: { height: '4px' } })); area.appendChild(s2);
      } else {
        var ta = el('textarea', { rows: '5', spellcheck: 'false' });
        ta.value = JSON.stringify(cur == null ? { any: [{ exists: '#a' }, { exists: '#b' }] } : cur, null, 2);
        var er = el('div', { class: 'err' });
        ta.addEventListener('focus', function () { lastFocus = ta; pendingSnap = true; });
        ta.addEventListener('input', function () {
          try { var o = JSON.parse(ta.value); if (pendingSnap) { snapshot(); pendingSnap = false; } setCond(o); er.textContent = ''; changed(); }
          catch (e) { er.textContent = 'JSON の形が正しくありません'; }
        });
        area.appendChild(ta); area.appendChild(er);
      }
      // 要素系の条件は「出てくるまで待つ」時間を指定できる（if / while 用）
      if (['exists', 'notExists', 'visible', 'pageTextIncludes', 'textIncludes', 'urlIncludes'].indexOf(t) >= 0 && f.key !== 'waitFor') {
        var cur2 = f.get(step);
        if (cur2 && typeof cur2 === 'object') {
          var to = el('input', { type: 'text', placeholder: '0（今の画面で即判定）' });
          to.value = cur2.timeout || '';
          bindInput(to, function () {
            var o = f.get(step);
            if (!o || typeof o !== 'object') return;
            if (to.value && !isNaN(Number(to.value))) o.timeout = Number(to.value); else delete o.timeout;
          });
          area.appendChild(el('div', { class: 'help', text: '出てくるまで待つ時間(ms)' }));
          area.appendChild(to);
        }
      }
    }

    sel.addEventListener('change', function () {
      snapshot();
      var t = sel.value;
      if (!t) setCond(null);
      else if (t === 'js') setCond('');
      else if (t === 'json') setCond({ any: [{ exists: '#a' }, { exists: '#b' }] });
      else if (t === 'textIncludes') setCond({ textIncludes: { selector: '', text: '' } });
      else if (t === 'exists' && f.stringMeaning === 'selector') setCond('');
      else { var o = {}; o[t] = ''; setCond(o); }
      changed();
      draw();
    });
    draw();
    return box;
  }

  // ---- 値の取り出しエディタ
  function extractEditor(step) {
    var box = el('div');
    var e = step.extract = step.extract || { as: 'value' };
    var mode = e.table ? 'table' : e.all ? 'all' : 'one';
    var sel = el('select');
    [['one', '1つの要素の文字・属性'], ['all', '一致する全要素（配列）'], ['table', '表（[{見出し: 値}] の配列）']].forEach(function (m) {
      sel.appendChild(el('option', { value: m[0], text: m[1] }));
    });
    sel.value = mode;
    box.appendChild(sel);
    var area = el('div');
    box.appendChild(area);

    function input(label, get, set, ph) {
      var i = el('input', { type: 'text', placeholder: ph || '' });
      i.value = get() || '';
      bindInput(i, function () { set(i.value); });
      area.appendChild(el('div', { class: 'field' }, [el('label', { text: label }), i]));
    }
    function draw() {
      area.innerHTML = '';
      var m = sel.value;
      input('入れる変数名', function () { return e.as; }, function (v) { e.as = v; }, 'value');
      if (m === 'table') {
        input('表のセレクタ', function () { return e.table; }, function (v) { e.table = v; }, '#list');
        return;
      }
      if (m === 'all') input('セレクタ（全部）', function () { return typeof e.all === 'string' ? e.all : e.selector; }, function (v) { e.all = v; delete e.selector; }, '.item');
      else input('セレクタ', function () { return e.selector; }, function (v) { e.selector = v; }, '#member-id');
      input('属性（空なら文字）', function () { return e.attr; }, function (v) { if (v) e.attr = v; else delete e.attr; }, 'href / value など');
      input('正規表現で一部だけ（任意）', function () { return e.regex; }, function (v) { if (v) e.regex = v; else delete e.regex; }, 'ID:(\\d+)');
      if (m === 'one') input('見つからないときの値（任意）', function () { return e.default; }, function (v) { if (v !== '') e.default = v; else delete e.default; });
    }
    sel.addEventListener('change', function () {
      snapshot();
      var as = e.as;
      var target = e.selector || e.table || (typeof e.all === 'string' ? e.all : '');
      Object.keys(e).forEach(function (k) { delete e[k]; });
      e.as = as;
      if (sel.value === 'table') e.table = target; else if (sel.value === 'all') e.all = target; else e.selector = target;
      changed();
      draw();
    });
    draw();
    return box;
  }

  // ================================================================ 変数タブ・JSON タブ
  function renderVars() {
    var t = $('#varsTable');
    t.innerHTML = '';
    var vars = S.scenario.vars = S.scenario.vars || {};
    t.appendChild(el('tr', {}, [el('th', { text: '名前', style: { textAlign: 'left' } }), el('th', { text: '値', style: { textAlign: 'left' } }), el('th')]));
    Object.keys(vars).forEach(function (k) {
      var kn = el('input', { type: 'text' });
      var vv = el('input', { type: 'text' });
      kn.value = k;
      vv.value = typeof vars[k] === 'string' ? vars[k] : JSON.stringify(vars[k]);
      var key = k;
      kn.addEventListener('change', function () {
        var nk = kn.value.trim();
        if (!nk || nk === key) return;
        snapshot();
        var next = {};
        Object.keys(vars).forEach(function (x) { next[x === key ? nk : x] = vars[x]; });
        S.scenario.vars = next;
        changed({ tree: false });
        renderVars();
      });
      bindInput(vv, function () {
        var x = vv.value;
        if (/^\s*[\[{]/.test(x)) { try { x = JSON.parse(x); } catch (e) { /* 文字列のまま */ } }
        S.scenario.vars[key] = x;
      });
      t.appendChild(el('tr', {}, [el('td', {}, [kn]), el('td', {}, [vv]), el('td', {}, [
        el('button', { class: 'ghost small', text: '✕', onclick: function () { snapshot(); delete S.scenario.vars[key]; changed({ tree: false }); renderVars(); } }),
      ])]));
    });
  }

  function cleanScenario() {
    var s = S.scenario;
    var out = {};
    if (s.name) out.name = s.name;
    Object.keys(s).forEach(function (k) {
      if (k === 'name' || k === 'steps') return;
      if (k === 'vars' && !Object.keys(s.vars || {}).length) return;
      out[k] = s[k];
    });
    out.steps = s.steps || [];
    return out;
  }
  function scenarioText() { return JSON.stringify(cleanScenario(), null, 2) + '\n'; }

  // ================================================================ ファイル操作
  function updateTitle() {
    $('#fileName').textContent = (S.dirty ? '● ' : '') + (S.path || '(新規シナリオ)');
    document.title = (S.dirty ? '● ' : '') + (S.path ? basename(S.path) + ' - ' : '') + 'recflow Studio';
  }

  function load(text, path) {
    var obj = JSON.parse(text);
    if (obj.steps && obj.steps.some(function (s) { return s && s.type; }) && !obj.steps.some(function (s) { return s && !s.type; })) {
      throw new Error('これは Recorder の録画ファイルです。「録画を取り込む」から読み込んでください。');
    }
    obj.steps = obj.steps || [];
    obj.vars = obj.vars || {};
    S.scenario = obj;
    S.path = path;
    S.baseDir = dirname(path);
    S.dirty = false;
    S.selected = null;
    S.undo = [];
    renderAll();
  }

  function confirmDiscard() { return !S.dirty || confirm('保存していない変更があります。破棄しますか？'); }

  function save(as) {
    var args = { text: scenarioText() };
    if (!as && S.path) args.path = S.path;
    else args.suggest = S.path ? basename(S.path) : 'scenario.json';
    return Host.call('saveScenario', args).then(function (r) {
      if (!r) return false;
      S.path = r.path;
      S.baseDir = dirname(r.path);
      S.dirty = false;
      updateTitle();
      sys('保存しました: ' + r.path);
      return true;
    });
  }

  function showError(e) { log('✖ ' + (e && e.message || e), 'e'); alert(e && e.message || e); }

  // ================================================================ 実行
  function log(line, cls) {
    var pre = $('#log');
    var span = el('span', { class: cls || classify(line), text: line + '\n' });
    pre.appendChild(span);
    pre.scrollTop = pre.scrollHeight;
  }
  function sys(line) { log(line, 'sys'); }
  function classify(line) {
    if (/✖|失敗|Error|エラー \d*[1-9]/.test(line) && !/エラー 0 件/.test(line)) return 'e';
    if (/✔/.test(line)) return 'ok';
    if (/⚠|■/.test(line)) return 'w';
    if (/^(🌐|🧭)/.test(line)) return 'sys';
    return '';
  }

  function setRunning(on) {
    S.running = on;
    $('#btnRun').disabled = on;
    $('#btnStop').disabled = !on;
    $('#runState').textContent = on ? '実行中…' : '';
  }

  function run() {
    if (S.running) return;
    var go = function () {
      $('#log').innerHTML = '';
      setRunning(true);
      return Host.call('run', { path: S.path, headful: $('#optHeadful').checked, slow: $('#optSlow').checked });
    };
    var p = (!S.path || S.dirty) ? save(!S.path) : Promise.resolve(true);
    p.then(function (ok) { if (ok) return go(); }).catch(function (e) { setRunning(false); showError(e); });
  }

  Host.on('log', function (m) { log(m.line); });
  Host.on('exit', function (m) {
    setRunning(false);
    var msg = { 0: '正常に終了しました', 1: 'エラーで停止しました', 2: '最後まで実行しましたが、飛ばした行があります', 3: '「中断する」で止まりました', '-1': '停止しました' }[m.code];
    log('── 終了コード ' + m.code + (msg ? '：' + msg : ''), m.code === 0 ? 'ok' : m.code === 2 || m.code === 3 ? 'w' : 'e');
  });

  // ================================================================ 録画の取り込み（変数化）
  var IMP = null;

  function parseCsvFirstRow(text) {
    text = text.replace(/^﻿/, '');
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length && rows.length < 2; i++) {
      var c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); if (row.join('').trim()) rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if ((cell || row.length) && rows.length < 2) { row.push(cell); rows.push(row); }
    return { header: (rows[0] || []).map(function (h) { return h.trim(); }), first: rows[1] || [] };
  }

  function originOf(url) { var m = /^(https?:\/\/[^/]+)/.exec(url || ''); return m ? m[1] : ''; }

  function openImport(rec, path) {
    IMP = { rec: rec, path: path, rows: [] };
    rec.steps.forEach(function (s, i) {
      if (s.type === 'change') IMP.rows.push({ i: i, kind: 'value', step: s, value: String(s.value), varName: '' });
      else if (s.type === 'navigate') IMP.rows.push({ i: i, kind: 'url', step: s, value: originOf(s.url), varName: '' });
      else if (s.type === 'click') IMP.rows.push({ i: i, kind: 'click', step: s, toCheck: false });
    });
    $('#impFile').textContent = path;
    $('#impCsvInfo').textContent = '';
    var base = basename(path).replace(/\.tmpl\.json$|\.json$/, '');
    $('#impSaveName').value = 'flows/' + base + '.tmpl.json';
    drawImport();
    $('#importDlg').hidden = false;
  }

  function selText(s) {
    var sel = s.selectors || [];
    var firstCss = sel.map(function (c) { return c[0]; }).filter(function (x) { return !/^(aria|xpath|pierce|text)\//.test(x); })[0];
    return (sel[0] ? sel[0].join(' >> ') : '') + (firstCss && firstCss !== (sel[0] || [])[0] ? '  |  ' + firstCss : '');
  }

  function drawImport() {
    var t = $('#impTable');
    t.innerHTML = '';
    t.appendChild(el('tr', {}, ['#', '操作', '対象', '録画した値', '変数にする（{{ }} の中身）'].map(function (h) { return el('th', { text: h }); })));
    IMP.rows.forEach(function (r) {
      var tr = el('tr', { class: r.varName ? 'var' : '' });
      tr.appendChild(el('td', { text: String(r.i) }));
      if (r.kind === 'click') {
        var cb = el('input', { type: 'checkbox' });
        cb.checked = r.toCheck;
        cb.addEventListener('change', function () { r.toCheck = cb.checked; });
        tr.appendChild(el('td', {}, [el('span', { class: 'tag', text: 'クリック' })]));
        tr.appendChild(el('td', { class: 'sel', text: selText(r.step), title: selText(r.step) }));
        tr.appendChild(el('td', { colspan: '2' }, [el('label', { class: 'check muted' }, [cb, 'チェックボックス → 「チェックを入れる」に変換'])]));
      } else {
        var inp = el('input', { type: 'text', placeholder: r.kind === 'url' ? '例: baseUrl（URL の先頭部分を置換）' : '例: row.name / user / password' });
        inp.value = r.varName;
        inp.addEventListener('input', function () { r.varName = inp.value.trim(); tr.className = r.varName ? 'var' : ''; });
        tr.appendChild(el('td', {}, [el('span', { class: 'tag', text: r.kind === 'url' ? 'ページを開く' : '入力' })]));
        tr.appendChild(el('td', { class: 'sel', text: r.kind === 'url' ? r.step.url : selText(r.step), title: r.kind === 'url' ? r.step.url : selText(r.step) }));
        tr.appendChild(el('td', { class: 'val', text: r.value, title: r.value }));
        tr.appendChild(el('td', {}, [inp]));
      }
      t.appendChild(tr);
    });
  }

  function buildTemplate() {
    var out = clone(IMP.rec);
    var n = 0;
    IMP.rows.forEach(function (r) {
      var s = out.steps[r.i];
      if (r.kind === 'click' && r.toCheck) {
        s.type = 'change'; s.value = 'on'; delete s.offsetX; delete s.offsetY; n++;
        return;
      }
      if (!r.varName) return;
      var v = /^\{\{[\s\S]*\}\}$/.test(r.varName) ? r.varName : '{{' + r.varName + '}}';
      if (r.kind === 'value') { s.value = v; n++; }
      if (r.kind === 'url' && r.value) {
        s.url = s.url.split(r.value).join(v);
        (s.assertedEvents || []).forEach(function (ev) { if (ev.url) ev.url = ev.url.split(r.value).join(v); });
        n++;
      }
    });
    return { flow: out, count: n };
  }

  function importRecording() {
    var ready = S.baseDir ? Promise.resolve(true) : (alert('取り込んだ録画はシナリオと同じフォルダの flows/ に保存します。先にシナリオの保存場所を決めてください。'), save(true));
    ready.then(function (ok) {
      if (!ok) return null;
      return Host.call('importRecording', { baseDir: S.baseDir });
    }).then(function (r) {
      if (!r) return;
      var rec = JSON.parse(r.text);
      if (!rec.steps || !rec.steps.length || !rec.steps[0].type) throw new Error('Chrome Recorder の JSON ではないようです');
      openImport(rec, r.path);
    }).catch(showError);
  }

  // ================================================================ 画面全体
  function renderAll() {
    $('#scenarioName').value = S.scenario.name || '';
    renderTree();
    renderProps();
    renderVars();
    if ($('#tab-json').classList.contains('on')) $('#jsonText').value = scenarioText();
    updateTitle();
  }

  function wire() {
    renderPalette();

    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.tabs button, .tab').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        $('#tab-' + b.dataset.tab).classList.add('on');
        if (b.dataset.tab === 'json') { $('#jsonText').value = scenarioText(); $('#jsonErr').textContent = ''; }
        if (b.dataset.tab === 'vars') renderVars();
      });
    });

    bindInput($('#scenarioName'), function () { S.scenario.name = $('#scenarioName').value; });

    $('#btnJsonApply').addEventListener('click', function () {
      try {
        var obj = JSON.parse($('#jsonText').value);
        snapshot();
        obj.steps = obj.steps || [];
        S.scenario = obj; S.selected = null; S.dirty = true;
        renderAll();
        $('#jsonErr').textContent = '反映しました';
      } catch (e) { $('#jsonErr').textContent = e.message; }
    });

    $('#btnAddVar').addEventListener('click', function () {
      snapshot();
      var vars = S.scenario.vars = S.scenario.vars || {};
      var n = 1; while (('var' + n) in vars) n++;
      vars['var' + n] = '';
      changed({ tree: false });
      renderVars();
    });

    $('#btnAddBlockDef').addEventListener('click', function () {
      var name = prompt('サブルーチンの名前', '共通処理');
      if (!name) return;
      snapshot();
      S.scenario.blocks = S.scenario.blocks || {};
      if (S.scenario.blocks[name]) { alert('同じ名前があります'); return; }
      S.scenario.blocks[name] = [];
      changed();
    });

    $('#btnNew').addEventListener('click', function () {
      if (!confirmDiscard()) return;
      S.scenario = emptyScenario(); S.path = null; S.baseDir = null; S.dirty = false; S.selected = null; S.undo = [];
      renderAll();
    });
    $('#btnOpen').addEventListener('click', function () {
      if (!confirmDiscard()) return;
      Host.call('openScenario', {}).then(function (r) { if (r) load(r.text, r.path); }).catch(showError);
    });
    $('#btnSave').addEventListener('click', function () { save(false).catch(showError); });
    $('#btnSaveAs').addEventListener('click', function () { save(true).catch(showError); });
    $('#btnImport').addEventListener('click', importRecording);
    $('#btnRun').addEventListener('click', run);
    $('#btnStop').addEventListener('click', function () { Host.call('stop', {}).catch(showError); });
    $('#btnClearLog').addEventListener('click', function () { $('#log').innerHTML = ''; });
    $('#btnOpenOut').addEventListener('click', function () {
      if (!S.baseDir) return;
      Host.call('openFolder', { path: S.baseDir + (S.baseDir.indexOf('\\') >= 0 ? '\\out' : '/out') }).catch(showError);
    });

    // 取り込みダイアログ
    $('#impClose').addEventListener('click', function () { $('#importDlg').hidden = true; });
    $('#impPickCsv').addEventListener('click', function () {
      Host.call('pickFile', { filter: 'csv', baseDir: S.baseDir }).then(function (r) {
        if (!r) return;
        return Host.call('readFile', { path: r.path }).then(function (text) {
          var csv = parseCsvFirstRow(text);
          var hit = 0;
          IMP.rows.forEach(function (row) {
            if (row.kind !== 'value' || row.varName) return;
            var idx = csv.first.map(function (x) { return x.trim(); }).indexOf(row.value.trim());
            if (idx >= 0) { row.varName = 'row.' + csv.header[idx]; hit++; }
          });
          $('#impCsvInfo').textContent = r.rel + '（列: ' + csv.header.join(', ') + '）→ ' + hit + ' 件を自動入力しました';
          drawImport();
        });
      }).catch(showError);
    });
    $('#impSave').addEventListener('click', function () {
      var res = buildTemplate();
      var name = $('#impSaveName').value.trim() || 'flows/flow.tmpl.json';
      Host.call('saveFlow', { baseDir: S.baseDir, suggest: name, text: JSON.stringify(res.flow, null, 2) + '\n' }).then(function (r) {
        if (!r) return;
        sys('録画を変数化して保存しました（' + res.count + ' 箇所）: ' + r.rel);
        $('#importDlg').hidden = true;
        if ($('#impAdd').checked) {
          snapshot();
          var step = { flow: r.rel.replace(/\\/g, '/') };
          var loc = S.selected && locate(S.selected);
          if (loc) loc.owner[loc.key].splice(loc.index + 1, 0, step); else S.scenario.steps.push(step);
          S.selected = step;
          changed({ props: true });
          scrollToSelected();
        }
      }).catch(showError);
    });

    // キーボード
    document.addEventListener('keydown', function (e) {
      var inField = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(false).catch(showError); }
      else if (e.key === 'F5') { e.preventDefault(); run(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); undo(); }
      else if (e.key === 'Delete' && !inField && S.selected) { e.preventDefault(); remove(S.selected); }
      else if (e.key === 'Escape') { $('#importDlg').hidden = true; }
    });

    window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

    Host.call('getInfo', {}).then(function (info) {
      if (info && !info.mock) sys('Node: ' + info.node + ' / ブラウザ: ' + (info.browser || '自動検出'));
      if (info && info.openPath) {
        return Host.call('readFile', { path: info.openPath }).then(function (t) { load(t, info.openPath); });
      }
    }).catch(function () {});

    renderAll();
  }

  // テスト・デバッグ用
  window.Studio = { state: S, load: load, scenarioText: scenarioText, select: select, insertNew: insertNew, locate: locate, undo: undo };

  wire();
})();
