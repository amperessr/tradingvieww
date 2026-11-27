// 圖表上的交易線（持倉、掛單、停利、停損、下單預覽）和成交箭頭，樣子照 TradingView 模擬交易（2026-11 對照）：
// - 線、價格軸標籤、滑過時右邊的連接線、成交箭頭：自己畫在圖表上（series primitive）
//   持倉線＝實線，停利／停損＝點劃線，平常半透明、滑過才全亮
// - 線上的標籤（數量、盈虧、按鈕）：HTML 疊在圖上，才能點和拖曳

const LABEL_H = 20;
const BODY_GAP = 76;   // 標籤右緣到價格軸的距離
const CONN_GAP = 38;   // 滑過時的直向連接線到價格軸的距離
const AXIS_H = 18;
const DASH = { solid: [], dashdot: [8, 3, 1, 3], dashed: [4, 4] };
const ICON = {
  close: '<svg viewBox="0 0 12 12" width="10" height="10"><path stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>',
  reverse: '<svg viewBox="0 0 12 12" width="11" height="11"><path fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="M4 10V2M2 4l2-2 2 2M8 2v8M6 8l2 2 2-2"/></svg>',
  minus: '<svg viewBox="0 0 12 12" width="10" height="10"><path stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M2.5 6h7"/></svg>',
};

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 「+61.05 USD」→ 數字正常大小、USD 小一號（同 TradingView）
const pnlHtml = text => {
  const m = /^(.*\S) (USDT?)$/.exec(text);
  return m ? `${esc(m[1])}<small>${m[2]}</small>` : esc(text);
};

export class TradeLines {
  // getBars(): 目前的 K 棒；getFills(): [{ t, side }] 這個商品的成交（t＝成交時的 K 棒時間）；fmt(price): 價格格式
  constructor({ chart, series, wrap, overlay, round, getAvoid, getBars, getFills, fmt }) {
    Object.assign(this, { chart, series, wrap, overlay, round, getAvoid, getBars, getFills, fmt });
    this.items = new Map();   // key -> { d, el, price }
    this.dragging = null;
    this.hover = null;        // 滑過的群組（持倉＋它的停利停損一起亮）
    this._hoverOff = 0;
    this._makePrimitive();
    series.attachPrimitive(this.prim);
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
    window.addEventListener('pointermove', e => this._onMove(e));
    window.addEventListener('pointerup', () => this._onUp());
  }

  setSeries(series) {
    this.series.detachPrimitive(this.prim);
    this.series = series;
    series.attachPrimitive(this.prim);
  }

  _redraw() { this._requestUpdate?.(); }

  // descs: 目前應該顯示的所有交易線
  set(descs) {
    const keep = new Set();
    for (const d of descs) {
      keep.add(d.key);
      let it = this.items.get(d.key);
      if (!it) {
        it = { d, price: d.price, el: this._makeEl() };
        this.items.set(d.key, it);
        this.overlay.appendChild(it.el);
      }
      it.d = d;
      if (this.dragging?.it !== it) it.price = d.price;
      this._renderEl(it);
    }
    // 拖曳中的「新增停利/停損」暫時線要保留
    for (const [key, it] of this.items) {
      if (keep.has(key) || this.dragging?.it === it) continue;
      this._remove(key);
    }
    this._redraw();
  }

  _remove(key) {
    const it = this.items.get(key);
    if (!it) return;
    it.el.remove();
    this.items.delete(key);
  }

  _kind(d) { return d.kind || (d.preview ? 'pv' : 'br'); }
  _style(d) { return d.lineStyle || (this._kind(d) === 'pos' ? 'solid' : this._kind(d) === 'br' ? 'dashdot' : 'dashed'); }

  // ---------- HTML 標籤 ----------
  _makeEl() {
    const el = document.createElement('div');
    el.className = 'tl';
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const it = [...this.items.values()].find(x => x.el === el);
      if (!it) return;
      e.stopPropagation();
      e.preventDefault();
      const role = e.target.closest('[data-role]')?.dataset.role;
      if (role === 'close') { it.d.onClose?.(); return; }
      if (role === 'reverse') { it.d.onReverse?.(); return; }
      if (role === 'pct') { it.d.onPct?.(); return; }
      if (role === 'add-tp' || role === 'add-sl') { this._startGhost(it, role === 'add-tp' ? 'tp' : 'sl', e); return; }
      if (it.d.onCommit) this._startDrag(it, e);
    });
    return el;
  }

  _renderEl(it) {
    const { d } = it;
    const kind = this._kind(d);
    const { text, cls } = d.text(it.price);
    const sig = `${kind}|${d.color}|${text}|${cls}|${d.qty}|${!!d.onClose}|${!!d.onReverse}|${!!d.addTP}|${!!d.addSL}|${d.dir}|${!!d.onPct}|${d.closeTitle}`;
    if (it.sig === sig) return;
    it.sig = sig;
    const el = it.el;
    el.style.setProperty('--c', d.color);
    el.className = `tl ${kind}${this.hover != null && this.hover === d.group ? ' hov' : ''}${this.dragging?.it === it ? ' dragging' : ''}`;
    el.style.cursor = d.onCommit ? 'ns-resize' : 'default';
    // 滑過時左邊的圓形按鈕：持倉＝平倉、反向持倉；掛單＝取消；停利停損＝取消
    const btns = [];
    if (d.onClose) btns.push(`<span class="tl-btn ${kind === 'br' ? '' : 'fill'}" data-role="close" title="${esc(d.closeTitle || '取消')}">${kind === 'br' ? ICON.minus : ICON.close}</span>`);
    if (d.onReverse) btns.push(`<span class="tl-btn rev" data-role="reverse" title="反向持倉">${ICON.reverse}</span>`);
    // 還沒有停利／停損時，滑過會出現可以拖出來的「TP」「SL」
    const up = (d.dir ?? 1) > 0;
    const ghost = (role, label, top) => `<span class="tl-ghost ${top ? 'g-up' : 'g-down'}" data-role="${role}" title="拖曳以設定${label === 'TP' ? '停利' : '停損'}"><i class="tl-dots"></i>${label}</span>`;
    el.innerHTML =
      (btns.length ? `<span class="tl-btns">${btns.join('')}</span>` : '') +
      (d.addTP ? ghost('add-tp', 'TP', up) : '') +
      (d.addSL ? ghost('add-sl', 'SL', !up) : '') +
      (kind === 'br' && d.onCommit ? '<span class="tl-grip"><i class="tl-dots"></i></span>' : '') +
      (d.qty != null ? `<span class="tl-qty">${esc(d.qty)}</span>` : '') +
      `<span class="tl-text ${cls || ''}"${d.onPct ? ' data-role="pct" title="點一下切換盈虧顯示：USD／收益率"' : ''}>${pnlHtml(text)}</span>`;
  }

  _setHover(g) {
    clearTimeout(this._hoverOff);
    if (g == null && this.hover != null) {
      // 滑到按鈕或 TP/SL 中間的空隙時不要馬上消失
      this._hoverOff = setTimeout(() => this._applyHover(null), 250);
      return;
    }
    this._applyHover(g);
  }

  _applyHover(g) {
    if (this.hover === g) return;
    this.hover = g;
    for (const it of this.items.values()) it.el.classList.toggle('hov', g != null && it.d.group === g);
    this._redraw();
  }

  _startDrag(it, e) {
    this.dragging = { it, moved: false, y0: e.clientY };
    it.el.classList.add('dragging');
    this.wrap.classList.add('cursor-ns');
  }

  // 從持倉/掛單線上拖出新的停利或停損
  _startGhost(parent, kind, e) {
    const spec = kind === 'tp' ? parent.d.addTP : parent.d.addSL;
    const d = {
      key: `${parent.d.key}:new-${kind}`, price: parent.price, color: kind === 'tp' ? '#089981' : '#ff9800',
      kind: 'br', group: parent.d.group, qty: parent.d.qty, text: spec.text, onCommit: spec.onCommit,
    };
    const it = { d, price: parent.price, el: this._makeEl(), ghost: true };
    this.items.set(d.key, it);
    this.overlay.appendChild(it.el);
    this._renderEl(it);
    this._startDrag(it, e);
  }

  _onMove(e) {
    if (!this.dragging) {
      this._hoverAt(e);
      return;
    }
    const { it } = this.dragging;
    if (Math.abs(e.clientY - this.dragging.y0) > 2) this.dragging.moved = true;
    const r = this.wrap.getBoundingClientRect();
    const p = this.series.coordinateToPrice(e.clientY - r.top);
    if (p == null) return;
    it.price = this.round(p);
    this._renderEl(it);
    it.d.onDrag?.(it.price);
    this._redraw();
  }

  // 滑過標籤或線（上下 4px 內）就亮起那一組
  _hoverAt(e) {
    const tl = e.target.closest?.('.tl');
    if (tl) {
      const it = [...this.items.values()].find(x => x.el === tl);
      this._setHover(it?.d.group ?? null);
      return;
    }
    const r = this.wrap.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const paneW = this.chart.timeScale().width();
    let g = null;
    if (x >= 0 && x <= paneW && y >= 0 && y <= r.height) {
      for (const it of this.items.values()) {
        const ly = this.series.priceToCoordinate(it.price);
        if (ly != null && Math.abs(ly - y) <= 4 && it.d.group != null) { g = it.d.group; break; }
      }
    }
    this._setHover(g);
  }

  _onUp() {
    if (!this.dragging) return;
    const { it, moved } = this.dragging;
    this.dragging = null;
    it.el.classList.remove('dragging');
    this.wrap.classList.remove('cursor-ns');
    if (it.ghost) this._remove(it.d.key);
    if (moved) it.d.onCommit(it.price);
    else if (!it.ghost) { it.price = it.d.price; this._renderEl(it); }
    this._redraw();
  }

  _loop() {
    const paneW = this.chart.timeScale().width();
    const paneH = this.chart.panes()[0]?.getHeight() ?? 0;
    // 價格太接近的標籤往左錯開，避免互相蓋住；也避開部位框等繪圖的文字標籤
    const placed = (this.getAvoid?.() || []).map(r => ({ x: r.x, top: r.y, w: r.w, h: r.h }));
    for (const it of this.items.values()) {
      const y = this.series.priceToCoordinate(it.price);
      if (y == null || y < 0 || y > paneH) { it.el.style.display = 'none'; continue; }
      it.el.style.display = '';
      const w = it.el.offsetWidth, h = LABEL_H, top = Math.round(y - h / 2);
      let x = Math.max(4, paneW - BODY_GAP - w);   // 和 TradingView 一樣：標籤靠右，右邊留給連接線
      for (let moved = true, n = 0; moved && n < 30; n++) {
        moved = false;
        for (const p of placed) {
          const vert = top < p.top + p.h + 1 && top + h > p.top - 1;
          if (vert && x < p.x + p.w + 14 && x + w + 12 > p.x - 4) { x = p.x - w - 18; moved = true; }
        }
      }
      placed.push({ x, top, w: w + 10, h });
      it.el.style.transform = `translate(${Math.max(4, x)}px, ${top}px)`;
    }
    requestAnimationFrame(this._loop);
  }

  // ---------- 畫在圖表上的部分 ----------
  _makePrimitive() {
    const self = this;
    const paneRenderer = { draw: target => target.useBitmapCoordinateSpace(s => self._drawPane(s)) };
    const axisRenderer = { draw: target => target.useMediaCoordinateSpace(s => self._drawAxis(s)) };
    this.prim = {
      attached({ requestUpdate }) { self._requestUpdate = requestUpdate; },
      detached() { self._requestUpdate = null; },
      updateAllViews() {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => paneRenderer }],
      priceAxisPaneViews: () => [{ zOrder: () => 'top', renderer: () => axisRenderer }],
    };
  }

  _visible() {
    const out = [];
    for (const it of this.items.values()) {
      const y = this.series.priceToCoordinate(it.price);
      if (y != null) out.push({ it, d: it.d, y, kind: this._kind(it.d) });
    }
    return out;
  }

  _drawPane({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) {
    const lw = Math.max(1, Math.floor(vr));
    const crisp = v => Math.round(v) + (lw % 2 ? 0.5 : 0);
    const vis = this._visible();
    ctx.save();
    ctx.lineWidth = lw;
    for (const { it, d, y } of vis) {
      const hot = (this.hover != null && d.group === this.hover) || this.dragging?.it === it;
      ctx.strokeStyle = rgba(d.color, hot ? 1 : d.preview ? 0.8 : 0.5);
      ctx.setLineDash(DASH[this._style(d)].map(v => Math.max(1, Math.round(v * hr))));
      const yy = crisp(y * vr);
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(bitmapSize.width, yy); ctx.stroke();
    }
    ctx.setLineDash([]);

    // 滑過時：右邊一條直線把持倉和它的停利、停損連起來，每條線上一個小圓點
    const grp = this.hover != null ? vis.filter(v => v.d.group === this.hover) : [];
    if (grp.length > 1 || (grp.length === 1 && grp[0].kind !== 'pv')) {
      const main = grp.find(v => v.kind === 'pos' || v.kind === 'ord') || grp[0];
      const x = crisp((this.chart.timeScale().width() - CONN_GAP) * hr);
      const ys = grp.map(v => v.y * vr);
      ctx.strokeStyle = main.d.color;
      ctx.beginPath(); ctx.moveTo(x, Math.min(...ys)); ctx.lineTo(x, Math.max(...ys)); ctx.stroke();
      const r = 3.5 * hr;
      for (const v of grp) {
        ctx.beginPath(); ctx.arc(x, v.y * vr, r, 0, Math.PI * 2);
        ctx.fillStyle = v === main ? v.d.color : '#000';
        ctx.fill();
        ctx.strokeStyle = v.d.color; ctx.stroke();
      }
    }

    this._drawFills(ctx, hr, vr);
    ctx.restore();
  }

  // 成交箭頭：買入＝藍色向上箭頭在 K 棒下方，賣出＝紅色向下箭頭在 K 棒上方
  _drawFills(ctx, hr, vr) {
    const fills = this.getFills?.() || [];
    const bars = this.getBars?.() || [];
    if (!fills.length || !bars.length) return;
    const ts = this.chart.timeScale();
    const stack = new Map();
    ctx.lineWidth = Math.max(1, Math.round(1.6 * hr));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const f of fills) {
      if (f.t < bars[0].time) continue;
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].time <= f.t) lo = m; else hi = m - 1; }
      const b = bars[lo];
      const x = ts.timeToCoordinate(b.time);
      if (x == null) continue;
      const buy = f.side === 'buy';
      const k = `${b.time}|${f.side}`;
      const n = stack.get(k) || 0;
      stack.set(k, n + 1);
      const py = this.series.priceToCoordinate(buy ? b.low : b.high);
      if (py == null) continue;
      const tip = buy ? py + 5 + n * 17 : py - 5 - n * 17;
      const s = buy ? 1 : -1;
      const X = Math.round(x * hr) + 0.5, Y = tip * vr, L = 13 * vr, W = 4.5 * hr, Hh = 5 * vr;
      ctx.strokeStyle = buy ? '#2962ff' : '#f23645';
      ctx.beginPath();
      ctx.moveTo(X - W, Y + s * Hh); ctx.lineTo(X, Y); ctx.lineTo(X + W, Y + s * Hh);
      ctx.moveTo(X, Y); ctx.lineTo(X, Y + s * L);
      ctx.stroke();
    }
  }

  // 價格軸標籤：持倉／掛單＝實心，停利／停損＝黑底描邊；避開最新價（和收盤倒數）標籤
  _drawAxis({ context: ctx, mediaSize }) {
    const vis = this._visible();
    if (!vis.length) return;
    const lay = this.chart.options().layout;
    const fs = lay.fontSize || 12;
    ctx.save();
    ctx.font = `${fs}px ${lay.fontFamily}`;
    ctx.textBaseline = 'middle';
    const h = AXIS_H;
    const taken = [];
    const bars = this.getBars?.() || [];
    const last = bars.length ? (this.series.dataByIndex?.(bars.length - 1) ?? bars[bars.length - 1]) : null;
    const lastP = last ? (last.close ?? last.value) : null;
    const ly = lastP != null ? this.series.priceToCoordinate(lastP) : null;
    if (ly != null) taken.push([ly - h / 2, ly + h / 2 + 15]);   // 最新價＋下面的收盤倒數
    const order = { pos: 0, ord: 1, br: 2, pv: 3 };
    vis.sort((a, b) => order[a.kind] - order[b.kind]);
    for (const v of vis) {
      let top = v.y - h / 2;
      for (let n = 0; n < 6; n++) {
        const hit = taken.find(([a, b]) => top < b && top + h > a);
        if (!hit) break;
        const upTop = hit[0] - h, downTop = hit[1];
        top = Math.abs(upTop - top) <= Math.abs(downTop - top) ? upTop : downTop;
      }
      taken.push([top, top + h]);
      const w = mediaSize.width;
      const solid = v.kind === 'pos' || v.kind === 'ord' || (v.kind === 'pv' && !v.d.bracket);
      const hot = this.hover != null && v.d.group === this.hover;
      ctx.beginPath();
      ctx.roundRect(0.5, Math.round(top) + 0.5, w - 1.5, h - 1, 2);
      if (solid) {
        ctx.fillStyle = v.kind === 'pv' ? rgba(v.d.color, 0.8) : v.d.color;
        ctx.fill();
      } else {
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(v.d.color, hot ? 1 : 0.85);
        ctx.stroke();
      }
      ctx.fillStyle = solid ? '#ffffff' : v.d.color;
      ctx.fillText(this.fmt ? this.fmt(v.it.price) : String(v.it.price), 9, Math.round(top) + h / 2 + 0.5);
    }
    ctx.restore();
  }
}
