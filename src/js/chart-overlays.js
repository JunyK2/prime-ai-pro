const CATEGORY_COLORS = [
  { match: /order.?block|\bob\b/i, fill: 'rgba(96,165,250,0.16)', stroke: 'rgba(96,165,250,0.72)' },
  { match: /fvg/i, fill: 'rgba(16,185,129,0.14)', stroke: 'rgba(16,185,129,0.68)' },
  { match: /breaker/i, fill: 'rgba(167,139,250,0.15)', stroke: 'rgba(167,139,250,0.75)' },
  { match: /supply/i, fill: 'rgba(239,83,80,0.13)', stroke: 'rgba(239,83,80,0.72)' },
  { match: /demand/i, fill: 'rgba(16,185,129,0.13)', stroke: 'rgba(16,185,129,0.72)' },
  { match: /ote/i, fill: 'rgba(249,115,22,0.12)', stroke: 'rgba(249,115,22,0.72)' }
];

function categoryStyle(category) {
  const found = CATEGORY_COLORS.find(item => item.match.test(category || ''));
  return found || { fill: 'rgba(148,163,184,0.12)', stroke: 'rgba(148,163,184,0.65)' };
}
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function format(value) { return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

export class InstitutionalOverlayPrimitive {
  constructor() {
    this.payload = { zones: [], lines: [], projection: [], firstTime: null, lastTime: null, lastLogicalIndex: 0, toggles: {} };
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
    this.view = {
      zOrder: () => 'top',
      renderer: () => ({ draw: target => target.useMediaCoordinateSpace(scope => this.draw(scope.context, scope.mediaSize)) })
    };
  }
  attached({ chart, series, requestUpdate }) {
    this.chart = chart; this.series = series; this.requestUpdate = requestUpdate;
  }
  detached() { this.chart = null; this.series = null; this.requestUpdate = null; }
  paneViews() { return [this.view]; }
  updateAllViews() { /* As coordenadas são resolvidas dentro de draw() a cada repintura. */ }
  setPayload(payload) { this.payload = { ...this.payload, ...payload }; this.requestUpdate?.(); }

  timeX(time) {
    if (time == null || !this.chart) return null;
    const scale = this.chart.timeScale();
    const direct = scale.timeToCoordinate(time);
    if (Number.isFinite(direct)) return direct;
    // timestamp_referencia e pontos projetados podem cair entre aberturas de candles.
    // Interpolamos no eixo lógico usando apenas os timestamps reais da série.
    const points = this.payload.timePoints || [];
    if (!points.length) return null;
    let lo = 0, hi = points.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid] < time) lo = mid + 1;
      else hi = mid - 1;
    }
    const right = lo, left = right - 1;
    if (left < 0) return scale.logicalToCoordinate(0);
    if (right >= points.length) return scale.logicalToCoordinate(points.length - 1);
    const span = points[right] - points[left];
    const fraction = span > 0 ? (time - points[left]) / span : 0;
    return scale.logicalToCoordinate(left + fraction);
  }
  priceY(price) {
    if (price == null || !this.series) return null;
    const y = this.series.priceToCoordinate(Number(price));
    return Number.isFinite(y) ? y : null;
  }
  draw(ctx, size) {
    if (!this.chart || !this.series || !size?.width || !size?.height) return;
    const width = size.width, height = size.height;
    ctx.save();
    this.drawPosition(ctx, width, height);
    this.drawZones(ctx, width, height);
    this.drawLevels(ctx, width, height);
    this.drawProjection(ctx, width, height);
    ctx.restore();
  }

  drawPosition(ctx, width, height) {
    const plan = this.payload.plan;
    if (!plan || this.payload.toggles?.position === false) return;
    const start = plan.timestampReference ?? plan.entryTime ?? this.payload.firstTime;
    const x1 = this.timeX(start);
    let x2 = this.chart.timeScale().logicalToCoordinate((this.payload.lastLogicalIndex || 0) + 22);
    if (!Number.isFinite(x2)) x2 = width - 10;
    if (x1 == null) return;
    const right = clamp(Math.max(x1 + 24, x2), 0, width);
    const entryY = this.priceY(plan.entry), stopY = this.priceY(plan.stop), tp1Y = this.priceY(plan.tp1), tp2Y = this.priceY(plan.tp2 ?? plan.tp1);
    if ([entryY, stopY, tp1Y, tp2Y].some(v => v == null)) return;
    const left = clamp(x1, 0, width);
    const isLong = plan.direction === 'LONG';
    const targetY = isLong ? Math.min(tp1Y, tp2Y) : Math.max(tp1Y, tp2Y);
    const riskY = stopY;
    ctx.fillStyle = 'rgba(16,185,129,0.10)';
    ctx.fillRect(left, Math.min(entryY, targetY), Math.max(1, right - left), Math.abs(targetY - entryY));
    ctx.fillStyle = 'rgba(239,83,80,0.12)';
    ctx.fillRect(left, Math.min(entryY, riskY), Math.max(1, right - left), Math.abs(riskY - entryY));
    this.drawHorizontal(ctx, left, right, entryY, '#f97316', 'Entrada', plan.entry, [7, 4]);
    this.drawHorizontal(ctx, left, right, stopY, '#ef5350', 'STOP', plan.stop, [5, 4]);
    this.drawHorizontal(ctx, left, right, tp1Y, '#10b981', 'TP1', plan.tp1, [5, 4]);
    if (plan.tp2 != null) this.drawHorizontal(ctx, left, right, tp2Y, '#34d399', 'TP2', plan.tp2, [5, 4]);
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(left + 5, Math.max(5, Math.min(height - 25, entryY - 23)), 120, 18);
    ctx.fillStyle = '#f4f4f5'; ctx.font = '700 10px Montserrat, Arial';
    ctx.fillText(isLong ? 'LONG POSITION' : 'SHORT POSITION', left + 10, Math.max(18, Math.min(height - 12, entryY - 10)));
  }

  drawHorizontal(ctx, left, right, y, color, label, price, dash = []) {
    if (!Number.isFinite(y)) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = color; ctx.font = '700 9px Montserrat, Arial';
    const text = `${label} ${format(price)}`;
    const textWidth = ctx.measureText(text).width;
    const bx = Math.max(left + 3, right - textWidth - 14);
    ctx.fillStyle = 'rgba(0,0,0,.76)'; ctx.fillRect(bx, y - 17, textWidth + 10, 15);
    ctx.fillStyle = color; ctx.fillText(text, bx + 5, y - 6);
    ctx.restore();
  }

  drawZones(ctx, width, height) {
    const zones = this.payload.zones || [];
    for (const zone of zones) {
      const category = String(zone.category || 'Zona');
      if (this.payload.toggles?.[category] === false) continue;
      const x1Raw = this.timeX(zone.startTime ?? this.payload.firstTime);
      const x2Raw = zone.endTime != null ? this.timeX(zone.endTime) : width - 5;
      const y1 = this.priceY(zone.high), y2 = this.priceY(zone.low);
      if (x1Raw == null || x2Raw == null || y1 == null || y2 == null) continue;
      const x1 = clamp(Math.min(x1Raw, x2Raw), 0, width), x2 = clamp(Math.max(x1Raw, x2Raw), 0, width);
      const top = clamp(Math.min(y1, y2), 0, height), bottom = clamp(Math.max(y1, y2), 0, height);
      const style = categoryStyle(category);
      ctx.fillStyle = style.fill; ctx.strokeStyle = style.stroke; ctx.lineWidth = 1;
      ctx.fillRect(x1, top, Math.max(1, x2 - x1), Math.max(1, bottom - top));
      ctx.strokeRect(x1, top, Math.max(1, x2 - x1), Math.max(1, bottom - top));
      if (x2 - x1 > 55 && bottom - top > 14) {
        ctx.fillStyle = style.stroke; ctx.font = '700 9px Montserrat, Arial';
        ctx.fillText(category.toUpperCase(), x1 + 5, top + 12);
      }
    }
  }

  drawLevels(ctx, width) {
    const lines = this.payload.lines || [];
    for (const line of lines) {
      const category = String(line.category || line.label || line.rotulo || 'Nível');
      if (this.payload.toggles?.[category] === false) continue;
      const y = this.priceY(line.price);
      if (y == null) continue;
      const startTime = line.startTime ?? line.timestamp_inicio ?? this.payload.plan?.timestampReference ?? this.payload.firstTime;
      const endTime = line.endTime ?? line.timestamp_fim ?? this.payload.lastTime;
      const x1Raw = this.timeX(startTime);
      const x2Raw = this.timeX(endTime);
      if (x1Raw == null || x2Raw == null) continue;
      const x1 = clamp(Math.min(x1Raw, x2Raw), 0, width);
      const x2 = clamp(Math.max(x1Raw, x2Raw), 0, width);
      if (x2 <= x1) continue;
      let color = '#a78bfa';
      if (/asia/i.test(category)) color = '#f59e0b';
      else if (/poc/i.test(category)) color = '#f0b90b';
      else if (/buy|eqh|swing high/i.test(category)) color = '#60a5fa';
      else if (/sell|eql|swing low/i.test(category)) color = '#c084fc';
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.setLineDash([]);
      const title = `${category} ${format(line.price)}`;
      ctx.font = '700 9px Montserrat, Arial'; const w = ctx.measureText(title).width + 12;
      const bx = clamp(x2 - w, x1, Math.max(x1, width - w));
      ctx.fillStyle = 'rgba(0,0,0,.78)'; ctx.fillRect(bx, y - 15, w, 14);
      ctx.fillStyle = color; ctx.fillText(title, bx + 5, y - 5);
      ctx.restore();
    }
  }

  drawProjection(ctx, width, height) {
    if (this.payload.toggles?.projection === false) return;
    const points = this.payload.projection || [];
    if (points.length < 2) return;
    const coords = points.map(point => ({ ...point, x: this.timeX(point.time), y: this.priceY(point.price) })).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (coords.length < 2) return;
    ctx.save(); ctx.strokeStyle = '#c084fc'; ctx.fillStyle = '#c084fc'; ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
    ctx.stroke(); ctx.setLineDash([]);
    for (let i = 0; i < coords.length; i++) {
      const point = coords[i];
      ctx.beginPath(); ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2); ctx.fill();
      if (i > 0) {
        const prev = coords[i - 1]; const angle = Math.atan2(point.y - prev.y, point.x - prev.x); const size = 8;
        ctx.beginPath(); ctx.moveTo(point.x, point.y);
        ctx.lineTo(point.x - size * Math.cos(angle - Math.PI / 6), point.y - size * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(point.x - size * Math.cos(angle + Math.PI / 6), point.y - size * Math.sin(angle + Math.PI / 6));
        ctx.closePath(); ctx.fill();
      }
      if (i === 0 || i === coords.length - 1) {
        const text = String(point.label || `P${i + 1}`);
        ctx.font = '700 9px Montserrat, Arial';
        ctx.fillStyle = 'rgba(0,0,0,.78)'; ctx.fillRect(point.x + 6, point.y - 19, ctx.measureText(text).width + 10, 15);
        ctx.fillStyle = '#d8b4fe'; ctx.fillText(text, point.x + 11, point.y - 8);
      }
    }
    ctx.restore();
  }
}
