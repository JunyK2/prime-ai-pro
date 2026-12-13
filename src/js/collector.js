import { fetchKlinesPaginated, fetchMarketSnapshot } from './binance.js';
import { buildIndicatorSnapshot, formatCandlesText } from './indicators.js';

const TIMEFRAMES = [
  { id: '1d', label: '1D' },
  { id: '4h', label: '4H' },
  { id: '1h', label: '1H' },
  { id: '15m', label: '15M' },
  { id: '5m', label: '5M' }
];

async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await task(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function collectAnalysisData(settings, callbacks = {}, options = {}) {
  const symbol = 'BTCUSDT';
  callbacks.onStage?.('Atualizando mercado', 4, 'Consultando preço, funding, OI e Long/Short da Binance Futures.');
  const market = await fetchMarketSnapshot(symbol);
  if (options.signal?.aborted) throw new Error('Coleta cancelada.');

  callbacks.onStage?.('Baixando candles', 10, 'Paginação histórica USDⓈ-M Futures.');
  const counts = settings.candleCounts || {};
  const candles = {};
  const timeframeErrors = {};
  let completed = 0;
  const total = TIMEFRAMES.reduce((sum, tf) => sum + Math.max(1, Number(counts[tf.id]) || 1), 0);
  await mapLimit(TIMEFRAMES, 2, async tf => {
    const wanted = Math.max(1, Math.floor(Number(counts[tf.id]) || 1));
    try {
      const rows = await fetchKlinesPaginated(symbol, tf.id, wanted, {
        signal: options.signal,
        pageDelayMs: 130,
        onPage: info => {
          callbacks.onTimeframeProgress?.(tf.id, info);
          const partial = Object.values(candles).reduce((s, value) => s + value.length, 0) + info.downloaded;
          callbacks.onStage?.('Baixando candles', Math.min(58, 10 + (partial / total) * 48), `${tf.label}: ${info.downloaded.toLocaleString('pt-BR')} de ${wanted.toLocaleString('pt-BR')} candles · página ${info.pages}`);
        }
      });
      candles[tf.id] = rows;
      completed += rows.length;
      callbacks.onTimeframeDone?.(tf.id, rows.length, null);
      callbacks.onStage?.('Baixando candles', Math.min(58, 10 + (completed / total) * 48), `${tf.label}: ${rows.length.toLocaleString('pt-BR')} candles carregados.`);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      candles[tf.id] = [];
      timeframeErrors[tf.id] = error.message || 'Falha ao coletar timeframe.';
      callbacks.onTimeframeDone?.(tf.id, 0, timeframeErrors[tf.id]);
      callbacks.onStage?.('Baixando candles', Math.min(58, 10 + (completed / total) * 48), `${tf.label}: indisponível — ${timeframeErrors[tf.id]}`);
    }
  });

  callbacks.onStage?.('Calculando indicadores', 62, 'ATR, Delta líquido, POC estimado, sessão asiática e regime de volatilidade.');
  const indicators = buildIndicatorSnapshot(market, candles, settings);
  const candlesText = formatCandlesText(candles, symbol);
  const countsActual = Object.fromEntries(TIMEFRAMES.map(tf => [tf.id, candles[tf.id]?.length || 0]));
  const missing = [];
  for (const [tf, reason] of Object.entries(timeframeErrors)) missing.push({ field: `candles_${tf}`, reason, source: 'Binance USDⓈ-M Futures /fapi/v1/klines' });
  for (const [key, record] of Object.entries(market.results)) if (!record.available) missing.push({ field: key, reason: record.error || 'Endpoint indisponível', source: record.source });
  for (const tf of TIMEFRAMES) {
    const requested = Math.max(1, Number(counts[tf.id]) || 1);
    if (countsActual[tf.id] < requested && !timeframeErrors[tf.id]) missing.push({ field: `candles_${tf.id}`, reason: `Solicitados ${requested}, recebidos ${countsActual[tf.id]}.` });
  }

  const metadata = {
    application: 'Prime AI Pro',
    applicationVersion: '1.0.0',
    symbol,
    exchange: 'Binance',
    marketType: 'USDⓈ-M Perpetual Futures',
    source: 'REST API pública da Binance USDⓈ-M Futures',
    collectedAt: new Date().toISOString(),
    timeframeOrder: TIMEFRAMES.map(tf => tf.id),
    requestedCandleCounts: counts,
    actualCandleCounts: countsActual,
    candleTimeUnit: 'Unix milliseconds in REST source; ISO-8601 UTC in text export.',
    klineFieldMapping: {
      totalBaseVolume: 'kline[5]', quoteVolume: 'kline[7]', takerBuyBaseVolume: 'kline[9]',
      takerBuyQuoteVolume: 'kline[10]', deltaBase: 'takerBuyBaseVolume - (totalBaseVolume - takerBuyBaseVolume)',
      deltaQuote: 'takerBuyQuoteVolume - (quoteVolume - takerBuyQuoteVolume)'
    },
    indicators,
    indicatorMethods: {
      atr: 'ATR(14) calculated from 1H closed candles using a simple mean of the last 14 True Ranges.',
      delta: 'Computed from Futures kline taker-buy base/quote volume fields; no buyer volume is mislabeled as net delta.',
      poc: indicators.pocCaveat,
      volatility: indicators.volatilityMethod,
      asia: `Asia range calculated from 5m Futures candles between ${settings.asiaStart || '20:00'} and ${settings.asiaEnd || '00:00'} in America/New_York.`
    },
    endpointSources: Object.fromEntries(Object.entries(market.results).map(([key, value]) => [key, { url: value.source, available: value.available, updatedAt: value.updatedAt, error: value.error || null }])),
    warnings: [
      'A última vela recebida pode estar em formação. O horário de fechamento de cada candle está incluído no arquivo textual.',
      'Open Interest e Long/Short Ratio têm períodos de atualização diferentes dos candles; timestamps e fontes são registrados.',
      'POC é uma estimativa por preço típico de candles OHLCV, não um profile tick-by-tick.'
    ],
    missingData: missing
  };

  const requiredScreenshots = ['4h', '1h', '15m', '5m'];
  const screenshotMissing = requiredScreenshots.filter(tf => (candles[tf]?.length || 0) < 10);
  if (screenshotMissing.length) throw new Error(`Não foi possível coletar candles suficientes para os screenshots: ${screenshotMissing.map(tf => tf.toUpperCase()).join(', ')}. Verifique a conexão ou tente novamente.`);
  return { symbol, market, candles, indicators, candlesText, metadata, countsActual };
}
