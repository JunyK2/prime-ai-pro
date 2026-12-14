import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decimalSubtract, calculateKlineFlow, calculateATR, calculateVolumeProfilePOC,
  calculateVolatilityRegime, formatCandlesText, getKillzone
} from '../src/js/indicators.js';

function candle(openTime, { open='100', high='102', low='99', close='101', volume='10', quote='1005', buy='6', buyQuote='603' } = {}) {
  return [String(openTime), open, high, low, close, volume, String(openTime + 299999), quote, '120', buy, buyQuote, '0'];
}

test('delta usa volume comprador taker menos volume vendedor', () => {
  const flow = calculateKlineFlow(candle(1700000000000));
  assert.equal(flow.buyBase, '6');
  assert.equal(flow.sellBase, '4');
  assert.equal(flow.deltaBase, '2');
  assert.equal(flow.buyQuote, '603');
  assert.equal(flow.sellQuote, '402');
  assert.equal(flow.deltaQuote, '201');
  assert.equal(decimalSubtract('0.300', '0.125'), '0.175');
});

test('ATR(14) exige candles fechados suficientes e retorna média de TR', () => {
  const rows = Array.from({ length: 15 }, (_, i) => candle(1700000000000 + i * 3600000, { open: '100', high: '102', low: '99', close: '101' }));
  assert.equal(calculateATR(rows, 14), 3);
  assert.equal(calculateATR(rows.slice(0, 14), 14), null);
});

test('POC informa que é aproximação por preço típico', () => {
  const rows = [
    candle(1700000000000, { high: '105', low: '95', close: '100', volume: '20' }),
    candle(1700000300000, { high: '106', low: '95', close: '101', volume: '30' })
  ];
  const poc = calculateVolumeProfilePOC(rows, 10, 10);
  assert.ok(poc && poc.price > 95 && poc.price < 106);
  assert.match(poc.method, /Aproximação/);
});

test('regime de volatilidade e exportação textual têm campos esperados', () => {
  assert.equal(calculateVolatilityRegime(20, 10000).regime, 'BAIXA');
  assert.equal(calculateVolatilityRegime(80, 10000).regime, 'MODERADA');
  const text = formatCandlesText({ '5m': [candle(1700000000000)] });
  assert.match(text, /TIMEFRAME 5M/);
  assert.match(text, /TAKER_BUY_BASE/);
  assert.match(text, /DELTA_QUOTE/);
});

test('Killzones usam horário de Nova York e ficam pausadas no fim de semana', () => {
  assert.equal(getKillzone({ weekday: 'Mon', hour: '08', minute: '30' }).name, 'New York Killzone');
  assert.equal(getKillzone({ weekday: 'Tue', hour: '03', minute: '00' }).name, 'London Killzone');
  assert.equal(getKillzone({ weekday: 'Wed', hour: '21', minute: '00' }).name, 'Asia Killzone');
  const weekend = getKillzone({ weekday: 'Sat', hour: '09', minute: '00' });
  assert.equal(weekend.status, 'weekend');
  assert.equal(weekend.name, 'Mercado em fim de semana');
  assert.equal(getKillzone({ weekday: 'Fri', hour: '20', minute: '00' }).status, 'weekend');
  assert.equal(getKillzone({ weekday: 'Thu', hour: '12', minute: '00' }).status, 'inactive');
});
