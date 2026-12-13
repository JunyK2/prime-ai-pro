const FUTURES_BASE = 'https://fapi.binance.com';
const DEFAULT_SYMBOL = 'BTCUSDT';

export const FUTURES_ENDPOINTS = Object.freeze({
  klines: '/fapi/v1/klines',
  tickerPrice: '/fapi/v1/ticker/price',
  ticker24h: '/fapi/v1/ticker/24hr',
  openInterest: '/fapi/v1/openInterest',
  openInterestHistory: '/futures/data/openInterestHist',
  premiumIndex: '/fapi/v1/premiumIndex',
  fundingRate: '/fapi/v1/fundingRate',
  globalLongShort: '/futures/data/globalLongShortAccountRatio'
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchJSON(path, params = {}, options = {}) {
  const url = new URL(`${FUTURES_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const timeout = options.timeoutMs ?? 18000;
  let attempt = 0;
  while (attempt < 3) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Tempo limite da Binance excedido.')), timeout);
    const abortParent = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', abortParent, { once: true });
    try {
      const response = await fetch(url, { method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error(`Binance ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`);
        error.status = response.status;
        if ((response.status === 429 || response.status === 418 || response.status >= 500) && attempt < 2) {
          attempt += 1;
          await wait(response.status === 429 ? 1200 * attempt : 500 * attempt);
          continue;
        }
        throw error;
      }
      return await response.json();
    } catch (error) {
      if (options.signal?.aborted) throw new Error('Operação cancelada pelo usuário.');
      if (error.name === 'AbortError' && attempt < 2) {
        attempt += 1;
        continue;
      }
      if (attempt < 2 && (!error.status || error.status >= 500)) {
        attempt += 1;
        await wait(350 * attempt);
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abortParent);
    }
  }
  throw new Error('Não foi possível consultar a Binance após novas tentativas.');
}

export async function fetchKlinesPaginated(symbol, interval, desiredCount, options = {}) {
  const count = Math.max(1, Math.floor(Number(desiredCount) || 1));
  const output = new Map();
  let endTime = null;
  let pages = 0;
  const maxPages = Math.ceil(count / 1500) + 3;

  while (output.size < count && pages < maxPages) {
    if (options.signal?.aborted) throw new Error('Operação cancelada pelo usuário.');
    const pageLimit = Math.min(1500, count - output.size);
    const params = { symbol, interval, limit: pageLimit };
    if (endTime !== null) params.endTime = endTime;
    const batch = await fetchJSON(FUTURES_ENDPOINTS.klines, params, options);
    if (!Array.isArray(batch) || batch.length === 0) break;

    const normalized = batch
      .filter(row => Array.isArray(row) && row.length >= 12 && Number.isFinite(Number(row[0])))
      .sort((a, b) => Number(a[0]) - Number(b[0]));
    if (!normalized.length) break;

    for (const row of normalized) output.set(Number(row[0]), row);
    const firstOpenTime = Number(normalized[0][0]);
    if (!Number.isFinite(firstOpenTime) || (endTime !== null && firstOpenTime >= endTime)) break;
    endTime = firstOpenTime - 1;
    pages += 1;
    options.onPage?.({ pages, downloaded: output.size, desired: count, interval });
    if (batch.length < pageLimit) break;
    if (output.size < count) await wait(options.pageDelayMs ?? 110);
  }

  return [...output.values()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .slice(-count);
}

export async function fetchChartCandles(symbol = DEFAULT_SYMBOL, interval = '5m', limit = 650, options = {}) {
  return fetchKlinesPaginated(symbol, interval, limit, options);
}

async function capture(name, path, params, results) {
  const updatedAt = new Date().toISOString();
  try {
    const value = await fetchJSON(path, params, { timeoutMs: 14000 });
    results[name] = { available: true, value, source: `${FUTURES_BASE}${path}`, updatedAt };
  } catch (error) {
    results[name] = { available: false, value: null, source: `${FUTURES_BASE}${path}`, updatedAt, error: error.message };
  }
}

export async function fetchMarketSnapshot(symbol = DEFAULT_SYMBOL) {
  const results = {};
  await Promise.all([
    capture('price', FUTURES_ENDPOINTS.tickerPrice, { symbol }, results),
    capture('ticker24h', FUTURES_ENDPOINTS.ticker24h, { symbol }, results),
    capture('openInterest', FUTURES_ENDPOINTS.openInterest, { symbol }, results),
    capture('oiHistory', FUTURES_ENDPOINTS.openInterestHistory, { symbol, period: '5m', limit: 3 }, results),
    capture('premiumIndex', FUTURES_ENDPOINTS.premiumIndex, { symbol }, results),
    capture('fundingHistory', FUTURES_ENDPOINTS.fundingRate, { symbol, limit: 1 }, results),
    capture('globalLongShort', FUTURES_ENDPOINTS.globalLongShort, { symbol, period: '5m', limit: 3 }, results)
  ]);
  return { symbol, exchange: 'Binance', marketType: 'USDⓈ-M Perpetual Futures', collectedAt: new Date().toISOString(), results };
}

export function isOnline() {
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}
