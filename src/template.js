// {{ path.to.value }} 形式のプレースホルダを展開する
// - 文字列全体が "{{x}}" だけなら、値をそのままの型で返す（配列やオブジェクトも渡せる）
// - それ以外は文字列として埋め込む
// - "{{ a.b || 'default' }}" のような簡単な JS 式も書ける

const ONLY = /^\{\{\s*([\s\S]+?)\s*\}\}$/;
const ANY = /\{\{\s*([\s\S]+?)\s*\}\}/g;

export function evalExpr(expr, ctx) {
  // 単純なパス（a.b.c / a[0].b）は高速に解決
  if (/^[\w$]+(\.[\w$]+|\[\d+\])*$/.test(expr)) {
    return expr
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .reduce((o, k) => (o == null ? undefined : o[k]), ctx);
  }
  // それ以外は JS 式として評価（シナリオは自分で書くファイルなので信頼する前提）
  const keys = Object.keys(ctx).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
  // eslint-disable-next-line no-new-func
  const fn = new Function(...keys, `return (${expr});`);
  return fn(...keys.map((k) => ctx[k]));
}

export function render(value, ctx) {
  if (typeof value === 'string') {
    const m = value.match(ONLY);
    if (m) return evalExpr(m[1], ctx);
    return value.replace(ANY, (_, e) => {
      const v = evalExpr(e, ctx);
      if (v == null) return '';
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => render(v, ctx));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = render(v, ctx);
    return out;
  }
  return value;
}
