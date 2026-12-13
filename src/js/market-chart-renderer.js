function formatPrice(price) {
  if (!Number.isFinite(price)) return '—';
  return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: price < 1 ? 5 : 2 });
}
function formatVolume(value) {
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  return value.toFixed(2);
}
function niceStep(range, ticks = 8) {
  const rough = range / ticks;
  const power = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-10))));
  const fraction = rough / power;
  const unit = fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10;
  return unit * power;
}

// Adaptado de drawTradingViewChart() do PWA primetechai-main enviado pelo usuário.
// Preserva a representação OHLC, escala, marcação do último preço e painel de volume.
export function renderMarketChartCanvas(rawKlines, symbol, timeframe, width = 1600, height = 1000, indicators = null) {
  if (!Array.isArray(rawKlines) || rawKlines.length < 10) throw new Error(`Candles insuficientes para gerar screenshot ${timeframe.toUpperCase()}.`);
  const rows = rawKlines.slice(-160).map(k => ({
    time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]), buyVolume: Number(k[9])
  })).filter(k => [k.time,k.open,k.high,k.low,k.close,k.volume].every(Number.isFinite));
  if (rows.length < 10) throw new Error(`Os candles de ${timeframe.toUpperCase()} contêm valores inválidos.`);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D indisponível neste navegador.');

  ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, width, height);
  const left = 80, right = width - 142, top = 108, bottom = height - 205;
  const plotW = right - left, plotH = bottom - top;
  const maxPrice = Math.max(...rows.map(c => c.high));
  const minPrice = Math.min(...rows.map(c => c.low));
  const margin = Math.max((maxPrice - minPrice) * 0.08, maxPrice * 0.0008);
  const yMin = minPrice - margin, yMax = maxPrice + margin;
  const step = niceStep(yMax - yMin, 8);
  const y = price => top + (yMax - price) / (yMax - yMin) * plotH;
  const slots = rows.length + 7;
  const spacing = plotW / slots;
  const candleWidth = Math.max(3, Math.min(12, spacing * 0.67));
  const x = index => left + (index + 0.5) * spacing;
  const last = rows.at(-1), previous = rows.at(-2);
  const change = last.close - previous.close;
  const changePct = previous.close ? (change / previous.close) * 100 : 0;

  // Cabeçalho do gráfico.
  ctx.fillStyle = '#f1f1f3'; ctx.font = '800 28px Montserrat, Arial, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(`${symbol}  ·  ${timeframe.toUpperCase()}  ·  BINANCE USDⓈ-M`, left, 45);
  ctx.fillStyle = change >= 0 ? '#26a69a' : '#ef5350'; ctx.font = '600 22px Montserrat, Arial, sans-serif';
  ctx.fillText(`${change >= 0 ? '+' : ''}${formatPrice(change)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%)`, left, 78);
  ctx.fillStyle = '#85858e'; ctx.font = '15px Montserrat, Arial, sans-serif';
  const lastDate = new Date(last.time);
  ctx.fillText(`O ${formatPrice(last.open)}    H ${formatPrice(last.high)}    L ${formatPrice(last.low)}    C ${formatPrice(last.close)}    V ${formatVolume(last.volume)}`, Math.min(left + 390, right - 360), 46);
  ctx.fillStyle = '#66666f'; ctx.textAlign = 'right'; ctx.fillText(`Coletado ${lastDate.toISOString().replace('T',' ').slice(0,16)} UTC`, width - 30, 45);
  ctx.textAlign = 'left';
  const atrValue = indicators?.atr14_1h?.value;
  const deltaValue = indicators?.last5mFlow?.deltaBase;
  if (atrValue != null || deltaValue != null) {
    ctx.fillStyle = '#a1a1aa'; ctx.font = '13px Montserrat, Arial, sans-serif';
    const info = [atrValue != null ? `ATR(14) 1H ${formatPrice(Number(atrValue))}` : null, deltaValue != null ? `DELTA 5M ${Number(deltaValue).toFixed(4)} BTC` : null].filter(Boolean).join('   ·   ');
    ctx.fillText(info, left, 101);
  }

  // Grade e escala de preço.
  ctx.font = '15px Montserrat, Arial, sans-serif';
  for (let p = Math.ceil(yMin / step) * step; p <= yMax; p += step) {
    const yy = y(p);
    ctx.strokeStyle = '#1b1b20'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke();
    ctx.fillStyle = '#85858d'; ctx.fillText(formatPrice(p), right + 14, yy + 5);
  }
  // Separadores de tempo aproximados, sem alterar a origem temporal dos candles.
  const labelEvery = Math.max(1, Math.floor(rows.length / 9));
  for (let i = 0; i < rows.length; i += labelEvery) {
    const xx = x(i); const d = new Date(rows[i].time);
    ctx.strokeStyle = '#141418'; ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, bottom); ctx.stroke();
    ctx.fillStyle = '#777780'; ctx.font = '13px Montserrat, Arial, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`${String(d.getUTCDate()).padStart(2,'0')}/${String(d.getUTCMonth()+1).padStart(2,'0')} ${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}`, xx, height - 72);
  }
  ctx.textAlign = 'left';

  // Referências institucionais estimadas/calculadas, quando ficam visíveis na faixa de preço.
  const references = [
    { value: indicators?.volumeProfilePOC?.price, label: 'POC (estimado)', color: '#f0b90b', dash: [8, 5] },
    { value: indicators?.asianSession?.high, label: 'ASIA HIGH', color: '#f59e0b', dash: [4, 4] },
    { value: indicators?.asianSession?.low, label: 'ASIA LOW', color: '#f59e0b', dash: [4, 4] }
  ].filter(item => Number.isFinite(Number(item.value)) && Number(item.value) >= yMin && Number(item.value) <= yMax);
  for (const reference of references) {
    const yy = y(Number(reference.value));
    ctx.save(); ctx.strokeStyle = reference.color; ctx.lineWidth = 1.5; ctx.setLineDash(reference.dash);
    ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '700 12px Montserrat, Arial, sans-serif'; ctx.fillStyle = reference.color;
    ctx.fillText(`${reference.label} ${formatPrice(Number(reference.value))}`, left + 7, Math.max(top + 14, yy - 7));
    ctx.restore();
  }

  // Candles OHLC.
  for (let i = 0; i < rows.length; i++) {
    const candle = rows[i], xx = x(i), bullish = candle.close >= candle.open;
    const color = bullish ? '#26a69a' : '#ef5350';
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(xx, y(candle.high)); ctx.lineTo(xx, y(candle.low)); ctx.stroke();
    const bodyTop = y(Math.max(candle.open, candle.close));
    const bodyBottom = y(Math.min(candle.open, candle.close));
    ctx.fillStyle = color; ctx.fillRect(xx - candleWidth/2, bodyTop, candleWidth, Math.max(2, bodyBottom - bodyTop));
  }

  // Preço atual e escala lateral.
  const lastY = y(last.close);
  ctx.strokeStyle = last.close >= last.open ? '#26a69a' : '#ef5350'; ctx.lineWidth = 1.5; ctx.setLineDash([7, 7]);
  ctx.beginPath(); ctx.moveTo(left, lastY); ctx.lineTo(right, lastY); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = last.close >= last.open ? '#26a69a' : '#ef5350'; ctx.fillRect(right + 2, lastY - 17, 120, 34);
  ctx.fillStyle = '#fff'; ctx.font = '700 14px Montserrat, Arial, sans-serif'; ctx.fillText(formatPrice(last.close), right + 10, lastY + 5);

  // Volume e SMA 9 reaproveitados do renderizador original.
  const volumeTop = bottom + 28, volumeHeight = 105;
  const maxVol = Math.max(...rows.map(c => c.volume), 1);
  ctx.fillStyle = '#888891'; ctx.font = '14px Montserrat, Arial, sans-serif';
  ctx.fillText(`VOLUME BASE · SMA 9  ·  ÚLTIMA VELA ${formatVolume(last.volume)}`, left, volumeTop - 7);
  const volumes = rows.map(c => c.volume);
  const sma = volumes.map((_, i) => i < 8 ? null : volumes.slice(i-8, i+1).reduce((a,b)=>a+b,0)/9);
  for (let i = 0; i < rows.length; i++) {
    const bullish = rows[i].close >= rows[i].open;
    const barHeight = (rows[i].volume / maxVol) * volumeHeight;
    ctx.fillStyle = bullish ? 'rgba(38,166,154,.62)' : 'rgba(239,83,80,.62)';
    ctx.fillRect(x(i) - candleWidth/2, volumeTop + volumeHeight - barHeight, candleWidth, barHeight);
  }
  ctx.strokeStyle = '#f0b90b'; ctx.lineWidth = 2; ctx.beginPath();
  let started = false;
  sma.forEach((value, i) => {
    if (value == null) return;
    const xx = x(i), yy = volumeTop + volumeHeight - (value / maxVol) * volumeHeight;
    if (!started) { ctx.moveTo(xx, yy); started = true; } else ctx.lineTo(xx, yy);
  });
  ctx.stroke();
  ctx.fillStyle = '#66666f'; ctx.font = '12px Montserrat, Arial, sans-serif'; ctx.fillText('Fonte: Binance USDⓈ-M Futures · Candles OHLCV', left, height - 24);
  ctx.textAlign = 'right'; ctx.fillText('Prime AI Pro', width - 30, height - 24);
  return canvas;
}
