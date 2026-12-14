function decimalParts(value) {
  const str = String(value ?? '0').trim();
  const [whole = '0', fraction = ''] = str.split('.');
  const safeFraction = fraction.replace(/[^0-9]/g, '');
  return { sign: whole.startsWith('-') ? -1n : 1n, whole: whole.replace('-', '').replace(/[^0-9]/g, '') || '0', fraction: safeFraction };
}

function toScaledBigInt(value, scale) {
  const parts = decimalParts(value);
  const frac = (parts.fraction + '0'.repeat(scale)).slice(0, scale);
  return parts.sign * (BigInt(parts.whole) * (10n ** BigInt(scale)) + BigInt(frac || '0'));
}

function fromScaledBigInt(value, scale) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  if (scale === 0) return `${negative ? '-' : ''}${absolute}`;
  const unit = 10n ** BigInt(scale);
  const whole = absolute / unit;
  const fraction = String(absolute % unit).padStart(scale, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function decimalSubtract(a, b) {
  const scale = Math.max(decimalParts(a).fraction.length, decimalParts(b).fraction.length);
  return fromScaledBigInt(toScaledBigInt(a, scale) - toScaledBigInt(b, scale), scale);
}

export function calculateKlineFlow(kline) {
  if (!Array.isArray(kline) || kline.length < 11) return null;
  const totalBase = String(kline[5]);
  const buyBase = String(kline[9]);
  const totalQuote = String(kline[7]);
  const buyQuote = String(kline[10]);
  const sellBase = decimalSubtract(totalBase, buyBase);
  const sellQuote = decimalSubtract(totalQuote, buyQuote);
  const deltaBase = decimalSubtract(buyBase, sellBase);
  const deltaQuote = decimalSubtract(buyQuote, sellQuote);
  return { totalBase, buyBase, sellBase, deltaBase, totalQuote, buyQuote, sellQuote, deltaQuote };
}

export function calculateATR(klines, period = 14) {
  if (!Array.isArray(klines) || klines.length < period + 1) return null;
  const completed = klines.filter(row => Number(row[6]) < Date.now());
  if (completed.length < period + 1) return null;
  const ranges = [];
  for (let i = 1; i < completed.length; i++) {
    const high = Number(completed[i][2]);
    const low = Number(completed[i][3]);
    const previousClose = Number(completed[i - 1][4]);
    if (![high, low, previousClose].every(Number.isFinite)) continue;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  const recent = ranges.slice(-period);
  if (recent.length !== period) return null;
  return recent.reduce((sum, item) => sum + item, 0) / period;
}

export function calculateVolumeProfilePOC(klines, bins = 80, lookback = 288) {
  if (!Array.isArray(klines) || !klines.length) return null;
  const sample = klines.slice(-lookback);
  const min = Math.min(...sample.map(k => Number(k[3])).filter(Number.isFinite));
  const max = Math.max(...sample.map(k => Number(k[2])).filter(Number.isFinite));
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  const step = (max - min) / bins;
  const volumes = new Array(bins).fill(0);
  for (const k of sample) {
    const typical = (Number(k[2]) + Number(k[3]) + Number(k[4])) / 3;
    const index = Math.min(bins - 1, Math.max(0, Math.floor((typical - min) / step)));
    const volume = Number(k[5]);
    if (Number.isFinite(volume)) volumes[index] += volume;
  }
  let best = 0;
  for (let i = 1; i < volumes.length; i++) if (volumes[i] > volumes[best]) best = i;
  return { price: min + (best + 0.5) * step, binLow: min + best * step, binHigh: min + (best + 1) * step, volume: volumes[best], method: 'Aproximação: volume total de cada candle atribuído ao preço típico (H+L+C)/3', lookbackCandles: sample.length, bins };
}

function zonedParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.map(item => [item.type, item.value]));
}

function previousDate(dateString) {
  const d = new Date(`${dateString}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function calculateAsianRange(klines, start = '20:00', end = '00:00', now = new Date()) {
  if (!Array.isArray(klines) || !klines.length) return null;
  const nyNow = zonedParts(now, 'America/New_York');
  const today = `${nyNow.year}-${nyNow.month}-${nyNow.day}`;
  const targetDate = nyNow.hour >= Number(start.slice(0, 2)) ? today : previousDate(today);
  const startMinutes = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
  const endMinutes = Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5));
  const inRange = [];
  for (const row of klines) {
    const p = zonedParts(new Date(Number(row[0])), 'America/New_York');
    const date = `${p.year}-${p.month}-${p.day}`;
    const minute = Number(p.hour) * 60 + Number(p.minute);
    const matchTime = endMinutes <= startMinutes ? minute >= startMinutes : minute >= startMinutes && minute < endMinutes;
    if (date === targetDate && matchTime) inRange.push(row);
  }
  if (!inRange.length) return null;
  return {
    dateNY: targetDate,
    startNY: start,
    endNY: end,
    high: Math.max(...inRange.map(k => Number(k[2]))),
    low: Math.min(...inRange.map(k => Number(k[3]))),
    candles: inRange.length,
    status: 'calculado a partir de candles Futures 5m'
  };
}

export function calculateVolatilityRegime(atr, price) {
  if (!Number.isFinite(atr) || !Number.isFinite(price) || price <= 0) return null;
  const atrPct = (atr / price) * 100;
  const regime = atrPct < 0.5 ? 'BAIXA' : atrPct <= 1.2 ? 'MODERADA' : 'ALTA';
  return { regime, atrPct, thresholds: { lowBelowPct: 0.5, moderateThroughPct: 1.2 }, basis: 'ATR(14) de candles 1H / último preço × 100' };
}

export function buildIndicatorSnapshot(marketSnapshot, klinesByTf, settings) {
  const results = marketSnapshot?.results || {};
  const getValue = key => results[key]?.available ? results[key].value : null;
  const priceObj = getValue('price');
  const ticker = getValue('ticker24h');
  const oiNow = getValue('openInterest');
  const oiHistory = getValue('oiHistory');
  const premium = getValue('premiumIndex');
  const fundingHistory = getValue('fundingHistory');
  const lsHistory = getValue('globalLongShort');

  const price = priceObj?.price ? Number(priceObj.price) : (ticker?.lastPrice ? Number(ticker.lastPrice) : null);
  const priceChangePct = ticker?.priceChangePercent != null ? Number(ticker.priceChangePercent) : null;
  const oiRecords = Array.isArray(oiHistory) ? oiHistory : [];
  const oiLast = oiRecords.at(-1);
  const oiPrev = oiRecords.at(-2);
  const oiCurrent = oiNow?.openInterest ?? oiLast?.sumOpenInterest ?? null;
  const oiChangePct = oiLast && oiPrev && Number(oiPrev.sumOpenInterest) !== 0
    ? ((Number(oiLast.sumOpenInterest) - Number(oiPrev.sumOpenInterest)) / Number(oiPrev.sumOpenInterest)) * 100
    : null;
  const fundingRate = premium?.lastFundingRate ?? fundingHistory?.at?.(-1)?.fundingRate ?? null;
  const longShort = Array.isArray(lsHistory) ? lsHistory.at(-1) : null;
  const atr = calculateATR(klinesByTf?.['1h'], 14);
  const vol = calculateVolatilityRegime(atr, price);
  const last5m = klinesByTf?.['5m']?.at(-1);
  const flow = last5m ? calculateKlineFlow(last5m) : null;
  const poc = calculateVolumeProfilePOC(klinesByTf?.['5m'], 80, 288);
  const asia = calculateAsianRange(klinesByTf?.['5m'], settings?.asiaStart || '20:00', settings?.asiaEnd || '00:00');
  const ny = zonedParts(new Date(), 'America/New_York');
  const nyTime = `${ny.year}-${ny.month}-${ny.day} ${ny.hour}:${ny.minute} America/New_York`;

  return {
    symbol: marketSnapshot?.symbol || 'BTCUSDT',
    exchange: 'Binance', marketType: 'USDⓈ-M Perpetual Futures', collectedAt: marketSnapshot?.collectedAt || new Date().toISOString(),
    price: price != null && Number.isFinite(price) ? { value: price, source: results.price?.available ? results.price.source : results.ticker24h?.source, updatedAt: results.price?.updatedAt || results.ticker24h?.updatedAt, status: 'direct' } : unavailable('Preço atual indisponível'),
    priceChange24hPct: priceChangePct != null && Number.isFinite(priceChangePct) ? direct(priceChangePct, results.ticker24h) : unavailable('Variação 24h indisponível'),
    openInterest: oiCurrent != null ? direct(oiCurrent, results.openInterest?.available ? results.openInterest : results.oiHistory) : unavailable('Open Interest indisponível'),
    openInterestChangePct: oiChangePct != null ? calculated(oiChangePct, 'Calculado com os dois últimos pontos de openInterestHist (5m)', results.oiHistory?.updatedAt) : unavailable('Histórico de OI insuficiente'),
    fundingRate: fundingRate != null ? direct(fundingRate, results.premiumIndex?.available ? results.premiumIndex : results.fundingHistory) : unavailable('Funding Rate indisponível'),
    longShort: longShort ? { value: Number(longShort.longShortRatio), longsPct: Number(longShort.longAccount) * 100, shortsPct: Number(longShort.shortAccount) * 100, period: '5m', timestamp: longShort.timestamp, source: results.globalLongShort.source, updatedAt: results.globalLongShort.updatedAt, status: 'direct' } : unavailable('Global Long/Short Ratio indisponível'),
    atr14_1h: atr != null ? calculated(atr, 'ATR(14), média simples dos últimos 14 True Ranges de candles 1H fechados', null) : unavailable('Não há candles 1H fechados suficientes para ATR(14)'),
    volatilityRegime: vol ? { ...vol, status: 'calculated' } : unavailable('Regime não calculável sem preço e ATR'),
    last5mFlow: flow ? { ...flow, timestamp: Number(last5m[0]), status: 'calculated from futures kline taker-buy fields' } : unavailable('Fluxo indisponível'),
    volumeProfilePOC: poc ? { ...poc, status: 'estimated' } : unavailable('POC indisponível'),
    asianSession: asia ? { ...asia, status: 'calculated' } : unavailable('Candles suficientes para a sessão asiática não disponíveis'),
    newYorkTime: { value: nyTime, timeZone: 'America/New_York', status: 'calculated locally', updatedAt: new Date().toISOString() },
    killzone: getKillzone(ny),
    sources: Object.fromEntries(Object.entries(results).map(([key, value]) => [key, { source: value.source, available: value.available, updatedAt: value.updatedAt, error: value.error || null }])),
    volatilityMethod: 'ATR(14) de 1H ÷ preço atual. Baixa < 0,5%; moderada de 0,5% a 1,2%; alta > 1,2%.',
    pocCaveat: 'Estimativa por preço típico do candle. Não equivale a Volume Profile tick-by-tick nem a volume real distribuído por preço.'
  };
}

function direct(value, record) {
  const src = Array.isArray(record) ? null : record;
  return { value: Number(value), status: 'direct', source: src?.source || null, updatedAt: src?.updatedAt || null };
}
function calculated(value, method, updatedAt) { return { value, status: 'calculated', method, updatedAt: updatedAt || new Date().toISOString() }; }
function unavailable(reason) { return { value: null, status: 'unavailable', reason }; }

export function getKillzone(nyParts) {
  const weekday = String(nyParts.weekday || '').toLowerCase();
  const mins = Number(nyParts.hour) * 60 + Number(nyParts.minute);
  if (weekday.startsWith('sat') || weekday.startsWith('sun') || (weekday.startsWith('fri') && mins >= 17 * 60)) {
    return { name: 'Mercado em fim de semana', status: 'weekend', timeZone: 'America/New_York', schedule: 'Pausa a partir de sexta 17:00 NY' };
  }
  // Horários ICT convencionais expressos no relógio de Nova York.
  // Intl.DateTimeFormat aplica automaticamente EST/EDT conforme o calendário.
  const sessions = [
    { name: 'Asia Killzone', start: 20 * 60, end: 24 * 60 },
    { name: 'London Killzone', start: 2 * 60, end: 5 * 60 },
    { name: 'New York Killzone', start: 7 * 60, end: 10 * 60 }
  ];
  const active = sessions.find(session => mins >= session.start && mins < session.end);
  if (active) return { name: active.name, status: 'active', timeZone: 'America/New_York', schedule: `${minutesText(active.start)}–${minutesText(active.end)} NY` };
  const upcoming = sessions.map(session => ({ ...session, delta: session.start > mins ? session.start - mins : 1440 - mins + session.start }))
    .sort((a, b) => a.delta - b.delta)[0];
  return {
    name: upcoming.delta <= 30 ? upcoming.name : 'Fora das Killzones',
    status: upcoming.delta <= 30 ? 'upcoming' : 'inactive',
    minutesUntil: upcoming.delta,
    timeZone: 'America/New_York',
    schedule: upcoming.delta <= 30 ? `${minutesText(upcoming.start)}–${minutesText(upcoming.end)} NY` : 'Ásia 20:00–00:00 · Londres 02:00–05:00 · NY 07:00–10:00'
  };
}
function minutesText(total) { return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`; }

export function formatCandlesText(klinesByTf, symbol = 'BTCUSDT') {
  const order = ['1d', '4h', '1h', '15m', '5m'];
  const labels = { '1d': '1D', '4h': '4H', '1h': '1H', '15m': '15M', '5m': '5M' };
  const out = [
    `PRIME AI PRO — HISTÓRICO DE CANDLES ${symbol}`,
    'Mercado: Binance USDⓈ-M Perpetual Futures',
    'Fonte: GET /fapi/v1/klines; volume comprador = taker buy base asset volume (campo [9]); Delta = comprador - vendedor.',
    'Campos numéricos são mantidos como strings originais da Binance sempre que possível.',
    ''
  ];
  for (const tf of order) {
    const rows = klinesByTf?.[tf] || [];
    out.push(`===== TIMEFRAME ${labels[tf]} | CANDLES: ${rows.length} =====`);
    out.push('N\tOPEN_TIME_UTC\tOPEN\tHIGH\tLOW\tCLOSE\tVOLUME_BASE\tVOLUME_QUOTE\tTAKER_BUY_BASE\tTAKER_SELL_BASE\tDELTA_BASE\tTAKER_BUY_QUOTE\tTAKER_SELL_QUOTE\tDELTA_QUOTE\tTRADES\tCLOSE_TIME_UTC');
    rows.forEach((k, index) => {
      const flow = calculateKlineFlow(k);
      const openISO = new Date(Number(k[0])).toISOString();
      const closeISO = new Date(Number(k[6])).toISOString();
      out.push([
        index + 1, openISO, k[1], k[2], k[3], k[4], k[5], k[7],
        flow?.buyBase ?? '', flow?.sellBase ?? '', flow?.deltaBase ?? '',
        flow?.buyQuote ?? '', flow?.sellQuote ?? '', flow?.deltaQuote ?? '', k[8], closeISO
      ].join('\t'));
    });
    out.push('');
  }
  return out.join('\n');
}
