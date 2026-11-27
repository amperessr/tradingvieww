// 其他繪圖工具（對照 TradingView 左側工具列補齊的那一批）
// 每個工具：name 名稱、points 需要幾個點（Infinity＝點到雙擊為止）、defaults 預設樣式、
// draw(ctx, d, P, W, H, active) 畫圖、hit(d, P, x, y) 命中測試（沒寫就用「靠近任一線段」）、
// handles(d, P) 可拖曳的點（沒寫就用每個點）、text 會不會帶文字（建立後直接開文字編輯）。
// 函式裡的 this 是 Drawings 物件（toX／toY／getBars／getStep／fmt…）。
import { FONT, box, tag, extendPt, distToSeg, pointInPoly, duration, hexA } from './drawings.js';

const BLUE = '#2962ff', GREEN = '#089981', RED = '#f23645', ORANGE = '#ff9800', PURPLE = '#9c27b0', GRAY = '#808080';
const LEVEL_COLORS = [GRAY, RED, ORANGE, '#4caf50', GREEN, '#00bcd4', GRAY, BLUE, RED, PURPLE, '#e91e63'];

const line = (ctx, a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
const poly = (ctx, P, close = false) => {
  ctx.beginPath();
  P.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (close) ctx.closePath();
};
const nearPoly = (P, x, y, close = false, tol = 5) => {
  for (let i = 1; i < P.length; i++) if (distToSeg(x, y, P[i - 1], P[i]) <= tol) return true;
  return close && P.length > 2 && distToSeg(x, y, P[P.length - 1], P[0]) <= tol;
};
const arrowHead = (ctx, a, b, L = 10) => {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(b.x - L * Math.cos(ang - 0.45), b.y - L * Math.sin(ang - 0.45));
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(b.x - L * Math.cos(ang + 0.45), b.y - L * Math.sin(ang + 0.45));
  ctx.stroke();
};
// 從 a 往 a→b 的方向一路延伸到畫面外（射線）
const rayEnd = (a, b) => extendPt(a, b);
const sgn = v => (v < 0 ? '−' : '');
const label = (ctx, x, y, text, color, align = 'center', base = 'middle') => {
  ctx.font = `12px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = base;
  ctx.fillText(text, x, y);
};
// 在 K 線陣列裡找時間對應的索引
function barIndex(drw, t) { return Math.round((t - drw._base()) / drw.getStep()); }

// 多點型態：依序連線，在指定的點旁邊標字
function drawWave(ctx, d, P, names, { fill = false } = {}) {
  if (fill && P.length >= 3) {
    ctx.fillStyle = hexA(d.color, 0.15);
    poly(ctx, P, true); ctx.fill();
  }
  poly(ctx, P); ctx.stroke();
  P.forEach((p, i) => {
    const n = names[i];
    if (!n) return;
    const prev = P[i - 1] ?? P[i + 1];
    const up = prev ? p.y <= prev.y : true;          // 高點標在上面、低點標在下面
    label(ctx, p.x, p.y + (up ? -12 : 13), n, d.color);
  });
}

// 分叉線：origin 原點，median 經過 p1、p2 中點
function drawPitchfork(ctx, d, P, kind) {
  if (P.length < 3) { poly(ctx, P); ctx.stroke(); return; }
  const [A, B, C] = P;
  const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 };
  let O = A;
  if (kind === 'schiff') O = { x: A.x, y: (A.y + B.y) / 2 };
  if (kind === 'modschiff' || kind === 'inside') O = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  const v = { x: M.x - O.x, y: M.y - O.y };
  if (Math.abs(v.x) < 1e-6 && Math.abs(v.y) < 1e-6) return;
  const ends = [B, C].map(p => rayEnd(p, { x: p.x + v.x, y: p.y + v.y }));
  ctx.fillStyle = hexA(d.color, 0.12);
  poly(ctx, [B, ends[0], ends[1], C], true); ctx.fill();
  ctx.strokeStyle = RED;
  line(ctx, O, rayEnd(O, M));
  ctx.strokeStyle = d.color;
  line(ctx, B, ends[0]); line(ctx, C, ends[1]);
  line(ctx, B, C);
  if (O !== A) { ctx.setLineDash([4, 4]); line(ctx, A, B); ctx.setLineDash([]); }
}
function hitPitchfork(d, P, x, y) {
  if (P.length < 3) return nearPoly(P, x, y);
  const [A, B, C] = P;
  const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 };
  const v = { x: M.x - A.x, y: M.y - A.y };
  const ends = [B, C].map(p => rayEnd(p, { x: p.x + v.x, y: p.y + v.y }));
  return pointInPoly(x, y, [B, ends[0], ends[1], C]) || nearPoly([A, M], x, y) || nearPoly([B, C], x, y);
}

// 線性回歸（收盤價對 K 棒索引）
function regression(drw, d) {
  const bars = drw.getBars();
  let i0 = barIndex(drw, Math.min(d.p[0].t, d.p[1].t)), i1 = barIndex(drw, Math.max(d.p[0].t, d.p[1].t));
  i0 = Math.max(0, i0); i1 = Math.min(bars.length - 1, i1);
  const n = i1 - i0 + 1;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = i0; i <= i1; i++) { const c = bars[i].close; sx += i; sy += c; sxx += i * i; sxy += i * c; }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), icpt = (sy - slope * sx) / n;
  let sd = 0;
  for (let i = i0; i <= i1; i++) sd += (bars[i].close - (icpt + slope * i)) ** 2;
  sd = Math.sqrt(sd / n);
  const at = i => icpt + slope * i;
  return { i0, i1, at, sd, t0: bars[i0].time, t1: bars[i1].time };
}

// 錨定 VWAP：從錨點那根到最新一根
function vwapPoints(drw, d) {
  const bars = drw.getBars();
  const i0 = Math.max(0, barIndex(drw, d.p[0].t));
  const out = [];
  let pv = 0, v = 0;
  for (let i = i0; i < bars.length; i++) {
    const b = bars[i], tp = (b.high + b.low + b.close) / 3;
    pv += tp * (b.volume || 1); v += b.volume || 1;
    out.push({ t: b.time, price: pv / v });
  }
  return out;
}

// 固定範圍成交量分佈
function volumeProfile(drw, d, rows = 24) {
  const bars = drw.getBars();
  let i0 = Math.max(0, barIndex(drw, Math.min(d.p[0].t, d.p[1].t)));
  let i1 = Math.min(bars.length - 1, barIndex(drw, Math.max(d.p[0].t, d.p[1].t)));
  if (i1 < i0) return null;
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, bars[i].low); hi = Math.max(hi, bars[i].high); }
  if (!(hi > lo)) return null;
  const h = (hi - lo) / rows;
  const up = new Array(rows).fill(0), dn = new Array(rows).fill(0);
  for (let i = i0; i <= i1; i++) {
    const b = bars[i];
    const a = Math.min(rows - 1, Math.floor((b.low - lo) / h)), z = Math.min(rows - 1, Math.floor((b.high - lo) / h));
    const share = (b.volume || 0) / (z - a + 1);
    for (let r = a; r <= z; r++) (b.close >= b.open ? up : dn)[r] += share;
  }
  const tot = up.map((u, r) => u + dn[r]);
  const poc = tot.indexOf(Math.max(...tot));
  // 價值區：從 POC 往上下擴張到 70% 成交量
  const all = tot.reduce((a, b) => a + b, 0);
  let va = tot[poc], lo2 = poc, hi2 = poc;
  while (va < all * 0.7 && (lo2 > 0 || hi2 < rows - 1)) {
    const below = lo2 > 0 ? tot[lo2 - 1] : -1, above = hi2 < rows - 1 ? tot[hi2 + 1] : -1;
    if (above >= below) va += tot[++hi2]; else va += tot[--lo2];
  }
  return { lo, h, rows, up, dn, tot, poc, vaLo: lo2, vaHi: hi2, max: Math.max(...tot), t0: bars[i0].time, t1: bars[i1].time };
}

// 帶文字的框（標註、評論、筆記、價格筆記共用）
function textBox(ctx, d, x, y, text, { bg, fg = '#ffffff', pad = 8, size = d.size ?? 14 } = {}) {
  ctx.font = `${size}px ${FONT}`;
  const lines = String(text ?? '').split('\n');
  const w = Math.max(...lines.map(l => ctx.measureText(l).width), 20) + pad * 2;
  const h = lines.length * size * 1.3 + pad * 1.4;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 4); ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, x + pad, y + pad * 0.7 + i * size * 1.3));
  return { x, y, w, h };
}
// 文字框位置（每一幀重算，不存進繪圖資料）
const boxes = new WeakMap();
const inRect = (r, x, y) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

export const EXTRA = {
  // ---------------- 線 ----------------
  infoline: {
    name: '資訊線', points: 2, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      line(ctx, P[0], P[1]);
      const [a, b] = d.p;
      const dp = b.price - a.price, pct = (dp / a.price) * 100;
      const ticks = Math.round(dp * 10 ** this.getPrecision());
      const bars = Math.round((b.t - a.t) / this.getStep());
      const ang = (Math.atan2(-(P[1].y - P[0].y), P[1].x - P[0].x) * 180) / Math.PI;
      const lines = [
        `${sgn(dp)}${this.fmt(Math.abs(dp))} (${sgn(pct)}${Math.abs(pct).toFixed(2)}%) ${sgn(ticks)}${Math.abs(ticks).toLocaleString('en-US')}`,
        `${bars} 根K線, ${duration(Math.abs(b.t - a.t))}`,
        `∠${ang.toFixed(2)}°`,
      ];
      const r = box(ctx, (P[0].x + P[1].x) / 2, Math.max(P[0].y, P[1].y) + 36, lines, 'rgba(41, 98, 255, 0.85)');
      this.labelRects?.push(r);
    },
  },
  trendangle: {
    name: '趨勢角度', points: 2, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      line(ctx, P[0], P[1]);
      const len = Math.max(40, Math.abs(P[1].x - P[0].x));
      const ang = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      line(ctx, P[0], { x: P[0].x + len, y: P[0].y });
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 30, Math.min(0, ang), Math.max(0, ang)); ctx.stroke();
      label(ctx, P[0].x + 38, P[0].y + (ang < 0 ? -8 : 8), `${(-ang * 180 / Math.PI).toFixed(2)}°`, d.color, 'left');
    },
  },
  regression: {
    name: '迴歸趨勢', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P) {
      const r = regression(this, d);
      if (!r) { line(ctx, P[0], P[1]); return; }
      const X0 = this.toX(r.t0), X1 = this.toX(r.t1);
      const y = (i, k) => this.toY(r.at(i) + k * 2 * r.sd);
      const up = [{ x: X0, y: y(r.i0, 1) }, { x: X1, y: y(r.i1, 1) }], dn = [{ x: X0, y: y(r.i0, -1) }, { x: X1, y: y(r.i1, -1) }];
      ctx.fillStyle = hexA(d.color, 0.15);
      poly(ctx, [up[0], up[1], dn[1], dn[0]], true); ctx.fill();
      line(ctx, up[0], up[1]); line(ctx, dn[0], dn[1]);
      ctx.strokeStyle = RED; ctx.setLineDash([5, 4]);
      line(ctx, { x: X0, y: y(r.i0, 0) }, { x: X1, y: y(r.i1, 0) });
    },
    hit(d, P, x, y) {
      const r = regression(this, d);
      if (!r) return nearPoly(P, x, y);
      const X0 = this.toX(r.t0), X1 = this.toX(r.t1);
      const Y = (i, k) => this.toY(r.at(i) + k * 2 * r.sd);
      return pointInPoly(x, y, [{ x: X0, y: Y(r.i0, 1) }, { x: X1, y: Y(r.i1, 1) }, { x: X1, y: Y(r.i1, -1) }, { x: X0, y: Y(r.i0, -1) }]);
    },
    handles(d) {
      const r = regression(this, d);
      if (!r) return d.p.map((q, i) => ({ id: `p${i}`, ...this._xy(q) }));
      const first = d.p[0].t <= d.p[1].t ? 0 : 1;
      return [
        { id: `p${first}`, x: this.toX(r.t0), y: this.toY(r.at(r.i0)) },
        { id: `p${1 - first}`, x: this.toX(r.t1), y: this.toY(r.at(r.i1)) },
      ];
    },
  },
  flattop: {
    name: '平頂/平底', points: 3, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P) {
      if (P.length < 3) { line(ctx, P[0], P[1]); return; }
      const F = [{ x: P[0].x, y: P[2].y }, { x: P[1].x, y: P[2].y }];
      ctx.fillStyle = hexA(d.color, 0.2);
      poly(ctx, [P[0], P[1], F[1], F[0]], true); ctx.fill();
      line(ctx, P[0], P[1]); line(ctx, F[0], F[1]);
    },
    hit(d, P, x, y) {
      if (P.length < 3) return nearPoly(P, x, y);
      return pointInPoly(x, y, [P[0], P[1], { x: P[1].x, y: P[2].y }, { x: P[0].x, y: P[2].y }]);
    },
  },
  disjoint: {
    name: '不相交通道', points: 3, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P) {
      if (P.length < 3) { line(ctx, P[0], P[1]); return; }
      const Q = [{ x: P[0].x, y: P[2].y }, { x: P[1].x, y: P[2].y - (P[1].y - P[0].y) }];
      ctx.fillStyle = hexA(d.color, 0.2);
      poly(ctx, [P[0], P[1], Q[1], Q[0]], true); ctx.fill();
      line(ctx, P[0], P[1]); line(ctx, Q[0], Q[1]);
    },
    hit(d, P, x, y) {
      if (P.length < 3) return nearPoly(P, x, y);
      return pointInPoly(x, y, [P[0], P[1], { x: P[1].x, y: P[2].y - (P[1].y - P[0].y) }, { x: P[0].x, y: P[2].y }]);
    },
  },
  pitchfork: { name: '分叉線', points: 3, defaults: { color: BLUE, width: 1 }, draw(ctx, d, P) { drawPitchfork(ctx, d, P, 'std'); }, hit: hitPitchfork },
  schiff: { name: '希夫分叉線', points: 3, defaults: { color: BLUE, width: 1 }, draw(ctx, d, P) { drawPitchfork(ctx, d, P, 'schiff'); }, hit: hitPitchfork },
  modschiff: { name: '調整希夫分叉線', points: 3, defaults: { color: BLUE, width: 1 }, draw(ctx, d, P) { drawPitchfork(ctx, d, P, 'modschiff'); }, hit: hitPitchfork },
  insidepitchfork: { name: '內部分叉線', points: 3, defaults: { color: BLUE, width: 1 }, draw(ctx, d, P) { drawPitchfork(ctx, d, P, 'inside'); }, hit: hitPitchfork },

  // ---------------- 斐波那契／江恩 ----------------
  fibext: {
    name: '斐波那契趨勢擴展', points: 3, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(128,128,128,.9)';
      poly(ctx, P); ctx.stroke(); ctx.setLineDash([]);
      if (P.length < 3) return;
      const move = d.p[1].price - d.p[0].price;
      const xl = P[2].x, xr = P[2].x + Math.max(80, Math.abs(P[1].x - P[0].x));
      const lv = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236];
      lv.forEach((l, i) => {
        const price = d.p[2].price + move * l, y = Math.round(this.toY(price)) + 0.5;
        ctx.strokeStyle = LEVEL_COLORS[i];
        line(ctx, { x: xl, y }, { x: xr, y });
        label(ctx, xl - 6, y, `${l} (${this.fmt(price)})`, LEVEL_COLORS[i], 'right');
      });
    },
    hit(d, P, x, y) {
      if (nearPoly(P, x, y)) return true;
      if (P.length < 3) return false;
      const move = d.p[1].price - d.p[0].price;
      const ys = [0, 4.236].map(l => this.toY(d.p[2].price + move * l));
      return x >= P[2].x && x <= P[2].x + Math.max(80, Math.abs(P[1].x - P[0].x)) && y >= Math.min(...ys) && y <= Math.max(...ys);
    },
  },
  fibtrendtime: {
    name: '斐波那契趨勢時間', points: 3, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P, W, H) {
      ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(128,128,128,.9)';
      poly(ctx, P); ctx.stroke(); ctx.setLineDash([]);
      if (P.length < 3) return;
      const dt = d.p[1].t - d.p[0].t;
      [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618, 3].forEach((l, i) => {
        const x = Math.round(this.toX(d.p[2].t + dt * l)) + 0.5;
        if (x == null || isNaN(x)) return;
        ctx.strokeStyle = LEVEL_COLORS[i % LEVEL_COLORS.length];
        line(ctx, { x, y: 0 }, { x, y: H });
        label(ctx, x + 4, H - 12, String(l), LEVEL_COLORS[i % LEVEL_COLORS.length], 'left');
      });
    },
  },
  fibfan: {
    name: '斐波那契速度阻力扇', points: 2, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      const [A, B] = P;
      ctx.lineWidth = 1;
      [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1].forEach((l, i) => {
        const c = LEVEL_COLORS[i + 1];
        ctx.strokeStyle = c;
        const pt = { x: B.x, y: A.y + (B.y - A.y) * (1 - l) }, tt = { x: A.x + (B.x - A.x) * (1 - l), y: B.y };
        if (Math.hypot(pt.x - A.x, pt.y - A.y) > 1) { line(ctx, A, rayEnd(A, pt)); label(ctx, B.x + 4, pt.y, String(l), c, 'left'); }
        if (Math.hypot(tt.x - A.x, tt.y - A.y) > 1) line(ctx, A, rayEnd(A, tt));
      });
      ctx.strokeStyle = 'rgba(128,128,128,.6)';
      ctx.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
    },
    hit(d, P, x, y) { const [A, B] = P; return x >= Math.min(A.x, B.x) && x <= Math.max(A.x, B.x) && y >= Math.min(A.y, B.y) && y <= Math.max(A.y, B.y); },
  },
  fibcircles: {
    name: '斐波那契圈', points: 2, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      const r = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
      [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618].forEach((l, i) => {
        ctx.strokeStyle = LEVEL_COLORS[i + 1];
        ctx.beginPath(); ctx.arc(P[0].x, P[0].y, r * l, 0, Math.PI * 2); ctx.stroke();
      });
      ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(128,128,128,.9)'; line(ctx, P[0], P[1]);
    },
    hit(d, P, x, y) { const r = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y); return Math.hypot(x - P[0].x, y - P[0].y) <= r * 2.618 + 4; },
  },
  fibarcs: {
    name: '斐波那契速度阻力弧', points: 2, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      const r = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
      const up = P[1].y < P[0].y;
      [0.236, 0.382, 0.5, 0.618, 0.786, 1].forEach((l, i) => {
        ctx.strokeStyle = LEVEL_COLORS[i + 1];
        ctx.beginPath(); ctx.arc(P[1].x, P[1].y, r * l, up ? 0 : Math.PI, up ? Math.PI : Math.PI * 2); ctx.stroke();
      });
      ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(128,128,128,.9)'; line(ctx, P[0], P[1]);
    },
  },
  gannfan: {
    name: '江恩扇', points: 2, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      const [A, B] = P;
      const dx = B.x - A.x, dy = B.y - A.y;
      [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]].forEach(([p, t], i) => {
        const c = LEVEL_COLORS[(i % (LEVEL_COLORS.length - 1)) + 1];
        const dir = t >= p ? { x: A.x + dx, y: A.y + dy * (p / t) } : { x: A.x + dx * (t / p), y: A.y + dy };
        ctx.strokeStyle = c;
        line(ctx, A, rayEnd(A, dir));
        label(ctx, dir.x + 4, dir.y, `${p}/${t}`, c, 'left');
      });
    },
  },
  gannbox: {
    name: '江恩箱', points: 2, defaults: { color: GRAY, width: 1 },
    draw(ctx, d, P) {
      const [A, B] = P;
      const lv = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
      ctx.fillStyle = hexA(BLUE, 0.06);
      ctx.fillRect(A.x, A.y, B.x - A.x, B.y - A.y);
      lv.forEach((l, i) => {
        ctx.strokeStyle = LEVEL_COLORS[i];
        const x = A.x + (B.x - A.x) * l, y = A.y + (B.y - A.y) * l;
        line(ctx, { x, y: A.y }, { x, y: B.y });
        line(ctx, { x: A.x, y }, { x: B.x, y });
      });
      ctx.strokeStyle = 'rgba(128,128,128,.7)';
      line(ctx, A, B); line(ctx, { x: A.x, y: B.y }, { x: B.x, y: A.y });
    },
    hit(d, P, x, y) { const [A, B] = P; return x >= Math.min(A.x, B.x) && x <= Math.max(A.x, B.x) && y >= Math.min(A.y, B.y) && y <= Math.max(A.y, B.y); },
  },

  // ---------------- 型態 ----------------
  cypher: {
    name: '賽福形態', points: 5, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) { this._drawPattern(ctx, { ...d, type: 'xabcd' }, P); },
    hit(d, P, x, y) { return nearPoly(P, x, y) || (P.length >= 3 && pointInPoly(x, y, P.slice(0, 3))) || (P.length === 5 && pointInPoly(x, y, P.slice(2, 5))); },
  },
  headshoulders: {
    name: '頭肩形態', points: 7, defaults: { color: GREEN, width: 2 },
    draw(ctx, d, P) {
      if (P.length >= 5) {
        // 頸線：兩個低點（第 3、5 點）連線，延伸到第一點與最後一點的時間
        const a = P[2], b = P[4];
        const at = x => (b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
        const xl = P[0].x, xr = P[P.length - 1].x;
        ctx.fillStyle = hexA(d.color, 0.18);
        poly(ctx, [{ x: xl, y: at(xl) }, ...P.slice(1, -1), { x: xr, y: at(xr) }], true); ctx.fill();
        ctx.save(); ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
        line(ctx, { x: xl, y: at(xl) }, { x: xr, y: at(xr) });
        ctx.restore();
      }
      drawWave(ctx, d, P, [null, '左肩', null, '頭', null, '右肩', null]);
    },
  },
  trianglepat: {
    name: '三角形態', points: 4, defaults: { color: PURPLE, width: 2 },
    draw(ctx, d, P) {
      if (P.length === 4) {
        ctx.fillStyle = hexA(d.color, 0.18);
        poly(ctx, [P[0], P[2], P[3], P[1]], true); ctx.fill();
        ctx.save(); ctx.lineWidth = 1;
        line(ctx, P[0], P[2]); line(ctx, P[1], P[3]);
        ctx.restore();
      }
      drawWave(ctx, d, P, ['A', 'B', 'C', 'D']);
    },
  },
  threedrives: {
    name: '三驅形態', points: 7, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) { drawWave(ctx, d, P, [null, '1', null, '2', null, '3', null]); },
  },
  elliott_impulse: { name: '艾略特脈衝波(1·2·3·4·5)', points: 6, defaults: { color: BLUE, width: 2 }, draw(ctx, d, P) { drawWave(ctx, d, P, ['(0)', '(1)', '(2)', '(3)', '(4)', '(5)']); } },
  elliott_correction: { name: '艾略特修正浪(A·B·C)', points: 4, defaults: { color: BLUE, width: 2 }, draw(ctx, d, P) { drawWave(ctx, d, P, ['(0)', '(A)', '(B)', '(C)']); } },
  elliott_triangle: { name: '艾略特三角波(A·B·C·D·E)', points: 6, defaults: { color: '#ff9800', width: 2 }, draw(ctx, d, P) { drawWave(ctx, d, P, ['(0)', '(A)', '(B)', '(C)', '(D)', '(E)']); } },
  elliott_double: { name: '艾略特雙重組合浪(W·X·Y)', points: 4, defaults: { color: '#4caf50', width: 2 }, draw(ctx, d, P) { drawWave(ctx, d, P, ['(0)', '(W)', '(X)', '(Y)']); } },
  elliott_triple: { name: '艾略特三重組合浪(W·X·Y·X·Z)', points: 6, defaults: { color: '#4caf50', width: 2 }, draw(ctx, d, P) { drawWave(ctx, d, P, ['(0)', '(W)', '(X)', '(Y)', '(X)', '(Z)']); } },
  cyclelines: {
    name: '循環線', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P, W, H) {
      const dt = d.p[1].t - d.p[0].t;
      if (!dt) { line(ctx, { x: P[0].x, y: 0 }, { x: P[0].x, y: H }); return; }
      for (let n = 0; n < 300; n++) {
        const x = this.toX(d.p[0].t + n * dt);
        if (x == null || x > W + 5 || x < -5 && dt > 0 && n > 0 && x < P[0].x) break;
        line(ctx, { x: Math.round(x) + 0.5, y: 0 }, { x: Math.round(x) + 0.5, y: H });
      }
    },
    hit(d, P, x) {
      const dt = d.p[1].t - d.p[0].t;
      for (let n = 0; n < 300; n++) { const X = this.toX(d.p[0].t + n * dt); if (X == null) break; if (Math.abs(X - x) <= 4) return true; if (X > this._paneW()) break; }
      return false;
    },
  },
  timecycles: {
    name: '時間循環', points: 2, defaults: { color: '#ff9800', width: 1 },
    draw(ctx, d, P, W) {
      const dt = d.p[1].t - d.p[0].t;
      const ry = Math.max(8, Math.abs(P[1].y - P[0].y));
      if (!dt) return;
      for (let n = 0; n < 200; n++) {
        const x0 = this.toX(d.p[0].t + n * dt), x1 = this.toX(d.p[0].t + (n + 1) * dt);
        if (x0 == null || x1 == null || Math.min(x0, x1) > W) break;
        ctx.fillStyle = hexA(d.color, 0.12);
        ctx.beginPath(); ctx.ellipse((x0 + x1) / 2, P[0].y, Math.abs(x1 - x0) / 2, ry, 0, Math.PI, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    },
  },
  sineline: {
    name: '正弦線', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P, W) {
      const half = P[1].x - P[0].x;
      if (Math.abs(half) < 2) { line(ctx, P[0], P[1]); return; }
      const mid = (P[0].y + P[1].y) / 2, amp = (P[0].y - P[1].y) / 2;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 2) {
        const y = mid + amp * Math.cos((Math.PI * (x - P[0].x)) / half);
        x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    },
    hit(d, P, x, y) {
      const half = P[1].x - P[0].x;
      if (Math.abs(half) < 2) return nearPoly(P, x, y);
      const mid = (P[0].y + P[1].y) / 2, amp = (P[0].y - P[1].y) / 2;
      return Math.abs(mid + amp * Math.cos((Math.PI * (x - P[0].x)) / half) - y) <= 5;
    },
  },

  // ---------------- 預測／成交量 ----------------
  anchoredvwap: {
    name: '錨定VWAP', points: 1, defaults: { color: BLUE, width: 2 },
    draw(ctx, d) {
      const pts = vwapPoints(this, d).map(q => this._xy(q)).filter(p => p.x != null && p.y != null);
      if (!pts.length) return;
      poly(ctx, pts); ctx.stroke();
      const last = pts[pts.length - 1];
      label(ctx, last.x + 6, last.y, 'VWAP', d.color, 'left');
    },
    hit(d, P, x, y) { return nearPoly(vwapPoints(this, d).map(q => this._xy(q)).filter(p => p.x != null), x, y); },
    handles(d) { const v = vwapPoints(this, d)[0]; return v ? [{ id: 'p0', ...this._xy(v) }] : []; },
  },
  fixedvp: {
    name: '固定範圍成交量分佈圖', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d) {
      const vp = volumeProfile(this, d);
      if (!vp) return;
      const xl = this.toX(vp.t0), xr = this.toX(vp.t1);
      if (xl == null || xr == null) return;
      const maxW = Math.max(30, (xr - xl) * 0.3);
      for (let r = 0; r < vp.rows; r++) {
        const yT = this.toY(vp.lo + (r + 1) * vp.h), yB = this.toY(vp.lo + r * vp.h);
        const h = Math.max(1, yB - yT - 1);
        const inVA = r >= vp.vaLo && r <= vp.vaHi;
        const wu = (vp.up[r] / vp.max) * maxW, wd = (vp.dn[r] / vp.max) * maxW;
        ctx.fillStyle = inVA ? 'rgba(30, 136, 229, 0.7)' : 'rgba(30, 136, 229, 0.3)';
        ctx.fillRect(xl, yT, wu, h);
        ctx.fillStyle = inVA ? 'rgba(251, 192, 45, 0.7)' : 'rgba(251, 192, 45, 0.3)';
        ctx.fillRect(xl + wu, yT, wd, h);
      }
      const yP = this.toY(vp.lo + (vp.poc + 0.5) * vp.h);
      ctx.strokeStyle = RED; ctx.lineWidth = 1;
      line(ctx, { x: xl, y: yP }, { x: xr, y: yP });
      ctx.strokeStyle = hexA(BLUE, 0.5); ctx.setLineDash([4, 4]);
      const yHi = this.toY(vp.lo + vp.rows * vp.h), yLo = this.toY(vp.lo);
      ctx.strokeRect(xl, yHi, xr - xl, yLo - yHi);
    },
    hit(d, P, x, y) {
      const vp = volumeProfile(this, d);
      if (!vp) return nearPoly(P, x, y);
      const xl = this.toX(vp.t0), xr = this.toX(vp.t1), yHi = this.toY(vp.lo + vp.rows * vp.h), yLo = this.toY(vp.lo);
      return x >= xl && x <= xr && y >= yHi && y <= yLo;
    },
    handles(d) {
      const vp = volumeProfile(this, d);
      if (!vp) return d.p.map((q, i) => ({ id: `p${i}`, ...this._xy(q) }));
      const first = d.p[0].t <= d.p[1].t ? 0 : 1, yP = this.toY(vp.lo + (vp.poc + 0.5) * vp.h);
      return [{ id: `p${first}`, x: this.toX(vp.t0), y: yP }, { id: `p${1 - first}`, x: this.toX(vp.t1), y: yP }];
    },
  },

  // ---------------- 箭頭與形狀 ----------------
  arrowmarker: {
    name: '箭頭標記', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P) {
      const [A, B] = P;
      const len = Math.hypot(B.x - A.x, B.y - A.y);
      if (len < 2) return;
      const ux = (B.x - A.x) / len, uy = (B.y - A.y) / len, nx = -uy, ny = ux;
      const head = Math.min(len * 0.45, 26), w = 7, hw = 15;
      const hb = { x: B.x - ux * head, y: B.y - uy * head };
      ctx.fillStyle = d.color;
      poly(ctx, [
        { x: A.x + nx * w, y: A.y + ny * w }, { x: hb.x + nx * w, y: hb.y + ny * w }, { x: hb.x + nx * hw, y: hb.y + ny * hw }, B,
        { x: hb.x - nx * hw, y: hb.y - ny * hw }, { x: hb.x - nx * w, y: hb.y - ny * w }, { x: A.x - nx * w, y: A.y - ny * w },
      ], true);
      ctx.fill();
    },
    hit(d, P, x, y) { return distToSeg(x, y, P[0], P[1]) <= 12; },
  },
  arrowup: {
    name: '上箭頭', points: 1, defaults: { color: GREEN },
    draw(ctx, d, P) {
      const { x, y } = P[0];
      ctx.fillStyle = d.color;
      poly(ctx, [{ x, y }, { x: x + 11, y: y + 12 }, { x: x + 5, y: y + 12 }, { x: x + 5, y: y + 26 }, { x: x - 5, y: y + 26 }, { x: x - 5, y: y + 12 }, { x: x - 11, y: y + 12 }], true);
      ctx.fill();
    },
    hit(d, P, x, y) { return Math.abs(x - P[0].x) <= 12 && y >= P[0].y - 2 && y <= P[0].y + 28; },
  },
  arrowdown: {
    name: '下箭頭', points: 1, defaults: { color: RED },
    draw(ctx, d, P) {
      const { x, y } = P[0];
      ctx.fillStyle = d.color;
      poly(ctx, [{ x, y }, { x: x + 11, y: y - 12 }, { x: x + 5, y: y - 12 }, { x: x + 5, y: y - 26 }, { x: x - 5, y: y - 26 }, { x: x - 5, y: y - 12 }, { x: x - 11, y: y - 12 }], true);
      ctx.fill();
    },
    hit(d, P, x, y) { return Math.abs(x - P[0].x) <= 12 && y <= P[0].y + 2 && y >= P[0].y - 28; },
  },
  path: {
    name: '路徑', points: Infinity, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      ctx.lineJoin = 'round';
      poly(ctx, P); ctx.stroke();
      if (P.length >= 2) arrowHead(ctx, P[P.length - 2], P[P.length - 1], 8 + (d.width ?? 2) * 2);
    },
  },
  polyline: {
    name: '折線', points: Infinity, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      ctx.lineJoin = 'round';
      if (d.closed) { ctx.fillStyle = hexA(d.color, 0.2); poly(ctx, P, true); ctx.fill(); }
      poly(ctx, P, d.closed); ctx.stroke();
    },
    hit(d, P, x, y) { return nearPoly(P, x, y, d.closed) || (d.closed && pointInPoly(x, y, P)); },
  },
  ellipse: {
    name: '橢圓', points: 2, defaults: { color: '#ff9800', width: 1 },
    draw(ctx, d, P) {
      const cx = (P[0].x + P[1].x) / 2, cy = (P[0].y + P[1].y) / 2, rx = Math.abs(P[1].x - P[0].x) / 2, ry = Math.abs(P[1].y - P[0].y) / 2;
      ctx.fillStyle = hexA(d.color, 0.2);
      ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(rx, 0.5), Math.max(ry, 0.5), 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    },
    hit(d, P, x, y) {
      const cx = (P[0].x + P[1].x) / 2, cy = (P[0].y + P[1].y) / 2, rx = Math.abs(P[1].x - P[0].x) / 2 + 4, ry = Math.abs(P[1].y - P[0].y) / 2 + 4;
      return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
    },
  },
  triangle: {
    name: '三角形', points: 3, defaults: { color: '#ff9800', width: 1 },
    draw(ctx, d, P) { ctx.fillStyle = hexA(d.color, 0.2); poly(ctx, P, true); ctx.fill(); ctx.stroke(); },
    hit(d, P, x, y) { return P.length === 3 ? pointInPoly(x, y, P) || nearPoly(P, x, y, true) : nearPoly(P, x, y); },
  },
  arc: {
    name: '弧形', points: 3, defaults: { color: PURPLE, width: 1 },
    draw(ctx, d, P) {
      if (P.length < 3) { line(ctx, P[0], P[1]); return; }
      const C = { x: 2 * P[2].x - (P[0].x + P[1].x) / 2, y: 2 * P[2].y - (P[0].y + P[1].y) / 2 };
      ctx.fillStyle = hexA(d.color, 0.2);
      ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.quadraticCurveTo(C.x, C.y, P[1].x, P[1].y); ctx.closePath(); ctx.fill(); ctx.stroke();
    },
    hit(d, P, x, y) {
      if (P.length < 3) return nearPoly(P, x, y);
      const C = { x: 2 * P[2].x - (P[0].x + P[1].x) / 2, y: 2 * P[2].y - (P[0].y + P[1].y) / 2 };
      const pts = []; for (let k = 0; k <= 20; k++) { const t = k / 20; pts.push({ x: (1 - t) ** 2 * P[0].x + 2 * (1 - t) * t * C.x + t * t * P[1].x, y: (1 - t) ** 2 * P[0].y + 2 * (1 - t) * t * C.y + t * t * P[1].y }); }
      return pointInPoly(x, y, pts) || nearPoly(pts, x, y);
    },
  },
  curve: {
    name: '曲線', points: 3, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      if (P.length < 3) { line(ctx, P[0], P[1]); return; }
      const C = { x: 2 * P[2].x - (P[0].x + P[1].x) / 2, y: 2 * P[2].y - (P[0].y + P[1].y) / 2 };
      ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.quadraticCurveTo(C.x, C.y, P[1].x, P[1].y); ctx.stroke();
    },
    hit(d, P, x, y) {
      if (P.length < 3) return nearPoly(P, x, y);
      const C = { x: 2 * P[2].x - (P[0].x + P[1].x) / 2, y: 2 * P[2].y - (P[0].y + P[1].y) / 2 };
      const pts = []; for (let k = 0; k <= 24; k++) { const t = k / 24; pts.push({ x: (1 - t) ** 2 * P[0].x + 2 * (1 - t) * t * C.x + t * t * P[1].x, y: (1 - t) ** 2 * P[0].y + 2 * (1 - t) * t * C.y + t * t * P[1].y }); }
      return nearPoly(pts, x, y);
    },
  },
  doublecurve: {
    name: '雙曲線', points: 3, defaults: { color: BLUE, width: 2 },
    draw(ctx, d, P) {
      if (P.length < 3) { line(ctx, P[0], P[1]); return; }
      const M = { x: (P[0].x + P[1].x) / 2, y: (P[0].y + P[1].y) / 2 };
      const c2 = { x: 2 * M.x - P[2].x, y: 2 * M.y - P[2].y };
      ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.bezierCurveTo(P[2].x, P[2].y, c2.x, c2.y, P[1].x, P[1].y); ctx.stroke();
    },
  },

  // ---------------- 文字和筆記 ----------------
  note: {
    name: '筆記', points: 1, text: true, defaults: { color: BLUE, size: 14, text: '筆記' },
    draw(ctx, d, P) {
      const { x, y } = P[0];
      ctx.fillStyle = d.color;
      ctx.beginPath(); ctx.arc(x, y - 12, 8, 0, Math.PI * 2); ctx.fill();
      poly(ctx, [{ x: x - 5, y: y - 7 }, { x, y }, { x: x + 5, y: y - 7 }], true); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y - 12, 3, 0, Math.PI * 2); ctx.fill();
      boxes.set(d, textBox(ctx, d, x + 12, y - 34, d.text, { bg: 'rgba(30, 34, 45, 0.92)', fg: '#d1d4dc', size: d.size }));
      ctx.strokeStyle = d.color; ctx.lineWidth = 1; ctx.setLineDash([]);
      ctx.beginPath(); ctx.roundRect(boxes.get(d).x, boxes.get(d).y, boxes.get(d).w, boxes.get(d).h, 4); ctx.stroke();
    },
    hit(d, P, x, y) { return Math.hypot(x - P[0].x, y - (P[0].y - 12)) <= 10 || inRect(boxes.get(d), x, y); },
    textPos(d, P) { return { x: P[0].x + 20, y: P[0].y - 28 }; },
  },
  pricenote: {
    name: '價格筆記', points: 2, defaults: { color: BLUE, width: 1 },
    draw(ctx, d, P) {
      line(ctx, P[0], P[1]);
      ctx.fillStyle = d.color; ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 3, 0, Math.PI * 2); ctx.fill();
      const r = box(ctx, P[1].x, P[1].y, [this.fmt(d.p[0].price)], d.color);
      this.labelRects?.push(r);
      boxes.set(d, r);
    },
    hit(d, P, x, y) { return nearPoly(P, x, y) || inRect(boxes.get(d), x, y); },
  },
  callout: {
    name: '標註', points: 2, text: true, defaults: { color: BLUE, size: 14, text: '標註' },
    draw(ctx, d, P) {
      const [A, B] = P;
      ctx.font = `${d.size}px ${FONT}`;
      const lines = String(d.text ?? '').split('\n');
      const w = Math.max(...lines.map(l => ctx.measureText(l).width), 20) + 16, h = lines.length * d.size * 1.3 + 10;
      const bx = B.x - w / 2, by = B.y - h / 2;
      ctx.fillStyle = d.color;
      ctx.beginPath(); ctx.roundRect(bx, by, w, h, 4);
      const cx = Math.min(Math.max(A.x, bx + 10), bx + w - 10);
      const edgeY = A.y < by ? by : by + h;
      ctx.moveTo(cx - 6, edgeY); ctx.lineTo(A.x, A.y); ctx.lineTo(cx + 6, edgeY);
      ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, bx + 8, by + 5 + i * d.size * 1.3));
      boxes.set(d, { x: bx, y: by, w, h });
    },
    hit(d, P, x, y) { return inRect(boxes.get(d), x, y) || distToSeg(x, y, P[0], P[1]) <= 5; },
    textPos(d) { return boxes.get(d) ? { x: boxes.get(d).x + 8, y: boxes.get(d).y + 5 } : null; },
  },
  comment: {
    name: '評論', points: 1, text: true, defaults: { color: BLUE, size: 14, text: '評論' },
    draw(ctx, d, P) {
      const { x, y } = P[0];
      ctx.font = `${d.size}px ${FONT}`;
      const lines = String(d.text ?? '').split('\n');
      const w = Math.max(...lines.map(l => ctx.measureText(l).width), 20) + 16, h = lines.length * d.size * 1.3 + 10;
      const bx = x, by = y - h - 8;
      ctx.fillStyle = d.color;
      ctx.beginPath(); ctx.roundRect(bx, by, w, h, [10, 10, 10, 0]);
      ctx.moveTo(x, by + h); ctx.lineTo(x, y); ctx.lineTo(x + 10, by + h);
      ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, bx + 8, by + 5 + i * d.size * 1.3));
      boxes.set(d, { x: bx, y: by, w, h: h + 8 });
    },
    hit(d, P, x, y) { return inRect(boxes.get(d), x, y); },
    textPos(d) { return boxes.get(d) ? { x: boxes.get(d).x + 8, y: boxes.get(d).y + 5 } : null; },
  },
  flag: {
    name: '旗標', points: 1, defaults: { color: BLUE },
    draw(ctx, d, P) {
      const { x, y } = P[0];
      ctx.strokeStyle = d.color; ctx.lineWidth = 2; ctx.setLineDash([]);
      line(ctx, { x, y }, { x, y: y - 26 });
      ctx.fillStyle = d.color;
      ctx.beginPath(); ctx.moveTo(x, y - 26); ctx.lineTo(x + 18, y - 26); ctx.lineTo(x + 14, y - 20); ctx.lineTo(x + 18, y - 14); ctx.lineTo(x, y - 14); ctx.closePath(); ctx.fill();
    },
    hit(d, P, x, y) { return x >= P[0].x - 3 && x <= P[0].x + 19 && y >= P[0].y - 27 && y <= P[0].y + 2; },
  },
};

// 左側工具列有、但還沒做的 TradingView 工具（顯示在選單裡，點了會提示）
export const SOON = {
  demonstration: '螢光筆', fibchannel: '斐波那契通道', fibspiral: '斐波那契螺旋', fibwedge: '斐波那契楔形', pitchfan: '傾斜扇形',
  gannsquarefixed: '固定江恩正方', gannsquare: '江恩正方', forecast: '倉位預測', barspattern: 'K線形態', ghostfeed: '模擬K線',
  projection: '扇形', anchoredvp: '錨定成交量分佈圖', rotrect: '旋轉矩形', anchoredtext: '固定', table: '表格', signpost: '指示牌',
  image: '圖片', post: '貼文', idea: '想法',
};

// 兩點之間用來判斷文字繪圖的文字框（drawings.js 的 _editText 用）
export function extraTextPos(drw, d) {
  const ex = EXTRA[d.type];
  if (!ex?.textPos) return null;
  const P = d.p.map(q => drw._xy(q));
  return ex.textPos.call(drw, d, P);
}
void tag;
