import fs from 'node:fs';
import path from 'node:path';

// 依存なしの CSV パーサ（ダブルクォート、改行入りセル、BOM に対応）
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((v) => v.trim() !== ''));
  const [header, ...body] = nonEmpty;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ''])));
}

export function readCsv(file) {
  return parseCsv(fs.readFileSync(file, 'utf8'));
}

function esc(v) {
  const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// 1行追記。ファイルが無ければヘッダ付きで作る（Excel で文字化けしないよう BOM 付き）
export function appendCsv(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const keys = Object.keys(obj);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, '﻿' + keys.map(esc).join(',') + '\n');
  }
  fs.appendFileSync(file, keys.map((k) => esc(obj[k])).join(',') + '\n');
}
