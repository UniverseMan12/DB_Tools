(function (root) {
  'use strict';
  // Understands part lists the way people write them, e.g.
  //   "Küchenfront 60 x 72 4 Stk"   "2x Seitenwand 58/210"   "Blende: 900 × 180 mm, 3 Stück, Zugabe 2"
  // and simple arithmetic in single fields ("72-0,5", "2*36", "720 mm").

  const NUM = '(\\d+(?:[.,]\\d+)?)';
  const toNum = s => Number(String(s).replace(',', '.'));
  const fmt = n => String(Math.round(n * 100) / 100).replace('.', ',');

  // Safe arithmetic: numbers, + - * / and parentheses; optional mm/cm/m unit.
  function evaluate(input) {
    let text = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/[×x]/g, '*').replace(/:/g, '/').replace(/,/g, '.');
    if (!text) return NaN;
    let factor = 1;
    const unit = /(mm|cm|m)$/.exec(text);
    if (unit) { factor = unit[1] === 'mm' ? 0.1 : unit[1] === 'm' ? 100 : 1; text = text.slice(0, -unit[1].length); }
    if (!/^[0-9.+\-*/()]+$/.test(text)) return NaN;
    let i = 0;
    const peek = () => text[i];
    function number() {
      const m = /^\d*\.?\d+/.exec(text.slice(i));
      if (!m) throw 0;
      i += m[0].length;
      return Number(m[0]);
    }
    function factorExpr() {
      if (peek() === '(') { i++; const v = sum(); if (peek() !== ')') throw 0; i++; return v; }
      if (peek() === '-') { i++; return -factorExpr(); }
      return number();
    }
    function product() {
      let v = factorExpr();
      while (peek() === '*' || peek() === '/') { const op = text[i++]; const r = factorExpr(); v = op === '*' ? v * r : v / r; }
      return v;
    }
    function sum() {
      let v = product();
      while (peek() === '+' || peek() === '-') { const op = text[i++]; const r = product(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    try {
      const v = sum();
      if (i !== text.length || !Number.isFinite(v)) return NaN;
      return Math.round(v * factor * 100) / 100;
    } catch { return NaN; }
  }

  function cleanName(s) {
    return s.replace(/[\s\-–•*·:;,=]+$/, '').replace(/^[\s\-–•*·:;,=]+/, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim().slice(0, 80);
  }

  // One line → { row: [name, w, h, count, allowance] } or { error }.
  function parseLine(line, options = {}) {
    let text = String(line).replace(/ /g, ' ').trim();
    if (!text) return null;
    const defaultAllowance = options.allowance ?? '3';
    // Tables (Excel, Numbers, CSV with ;)
    if (/\t|;/.test(text)) {
      const cells = text.split(/\t|;/).map(c => c.trim());
      const nums = cells.map(c => evaluate(c));
      let row = null;
      if (cells.length >= 3 && !Number.isFinite(nums[0]) && nums[1] > 0 && nums[2] > 0)
        row = [cells[0], fmt(nums[1]), fmt(nums[2]), Number.isInteger(nums[3]) && nums[3] > 0 ? String(nums[3]) : '1', nums[4] >= 0 ? fmt(nums[4]) : defaultAllowance];
      else if (cells.length >= 2 && nums[0] > 0 && nums[1] > 0)
        row = ['', fmt(nums[0]), fmt(nums[1]), Number.isInteger(nums[2]) && nums[2] > 0 ? String(nums[2]) : '1', nums[3] >= 0 ? fmt(nums[3]) : defaultAllowance];
      if (row) return { row };
      if (cells.every(c => !Number.isFinite(evaluate(c)))) return { skip: true }; // header line
      return { error: 'Tabellenzeile nicht erkannt' };
    }
    text = text.replace(/^\s*(?:[-–•*·]|\d+[.)])\s+/, '');                 // bullets, "1." numbering
    const lower = text.toLowerCase();
    const mm = /\bmm\b|\d\s*mm/.test(lower) && !/\bcm\b|\d\s*cm/.test(lower);
    const scale = v => mm ? v / 10 : v;

    // Allowance: "Zugabe 2", "Zug. 2 cm", "+3"
    let allowance = null;
    text = text.replace(new RegExp('(?:zugabe|zug\\.)\\s*:?\\s*' + NUM + '\\s*(mm|cm)?', 'i'), (_, n, u) => { allowance = toNum(n) / (u === 'mm' ? 10 : 1); return ' '; });
    text = text.replace(new RegExp('(?:^|\\s)\\+\\s*' + NUM + '\\s*(mm|cm)?(?=\\s|$)', 'i'), (_, n, u) => { allowance = toNum(n) / (u === 'mm' ? 10 : 1); return ' '; });

    // Size: "60 x 72", "60x72cm", "600 × 720 mm", "60/72", "60*72", "B 60 L 72"
    let w, h, at = -1;
    const size = new RegExp(NUM + '\\s*(?:mm|cm)?\\s*[x×X*/]\\s*' + NUM + '\\s*(?:mm|cm)?').exec(text);
    if (size) { w = toNum(size[1]); h = toNum(size[2]); at = size.index; text = text.slice(0, size.index) + ' § ' + text.slice(size.index + size[0].length); }
    else {
      const bl = new RegExp('(?:breite|b)\\s*:?\\s*' + NUM + '[^\\d]+(?:länge|laenge|l|höhe|hoehe|h)\\s*:?\\s*' + NUM, 'i').exec(text);
      if (bl) { w = toNum(bl[1]); h = toNum(bl[2]); at = bl.index; text = text.slice(0, bl.index) + ' § ' + text.slice(bl.index + bl[0].length); }
    }

    // Count: "4 Stk", "4 Stück", "4x", "x4", "à 4", "Anzahl 4", "4 mal"
    let count = null;
    const countRe = [
      /(?:anzahl|menge)\s*:?\s*(\d+)/i,
      /(\d+)\s*(?:stk\.?|stück|stueck|st\.|pcs|mal)(?=\W|$)/i,
      /(?:^|\s)(\d+)\s*[x×](?=\s|$)/i,
      /(?:^|\s)[x×]\s*(\d+)(?=\s|$)/i,
      /(?:^|\s)(?:à|a|je)\s+(\d+)(?=\s|$)/i
    ];
    for (const re of countRe) {
      const m = re.exec(text);
      if (m) { count = Number(m[1]); text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length); break; }
    }

    // Plain numbers left over: "Front 60 72 4" (no x)
    const rest = [...text.matchAll(new RegExp('(?<![\\w])' + NUM + '(?![\\w])', 'g'))];
    if (w === undefined) {
      if (rest.length < 2) return { error: 'Keine Masse gefunden (z. B. 60 x 72)' };
      w = toNum(rest[0][1]); h = toNum(rest[1][1]); at = rest[0].index;
      if (count === null && rest[2] && Number.isInteger(toNum(rest[2][1]))) count = toNum(rest[2][1]);
      for (const m of rest.slice(0, count === null ? 2 : 3).reverse()) text = text.slice(0, m.index) + ' § ' + text.slice(m.index + m[0].length);
    } else if (count === null) {
      const lone = rest.find(m => Number.isInteger(toNum(m[1])) && toNum(m[1]) > 0 && toNum(m[1]) <= 500);
      if (lone) { count = toNum(lone[1]); text = text.slice(0, lone.index) + ' ' + text.slice(lone.index + lone[0].length); }
    }
    w = scale(w); h = scale(h);
    if (!(w > 0 && h > 0)) return { error: 'Masse müssen grösser als 0 sein' };
    if (count !== null && !(count >= 1 && count <= 500)) return { error: 'Anzahl muss zwischen 1 und 500 liegen' };
    // Name: text around the size marker, without units and filler words
    const name = cleanName(text.replace(/§/g, ' ').replace(/\b(?:mm|cm|stk|stück|anzahl|je)\b\.?/gi, ' ').replace(/[x×]\s*$/i, ''));
    return { row: [name, fmt(w), fmt(h), String(count || 1), allowance !== null ? fmt(allowance) : defaultAllowance] };
  }

  function parseList(text, options = {}) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const out = [];
    let n = 0;
    lines.forEach((line, index) => {
      const r = parseLine(line, options);
      if (!r || r.skip) return;
      if (r.row && !r.row[0]) r.row[0] = (options.unnamed || 'Teil') + ' ' + (++n);
      out.push({ line: index + 1, text: line.trim(), ...r });
    });
    return out;
  }

  const api = { parseList, parseLine, evaluate, format: fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.QuickEntry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
