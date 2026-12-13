import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchKlinesPaginated } from '../src/js/binance.js';

function row(t) {
  return [String(t), '100', '102', '99', '101', '10', String(t + 299999), '1000', '10', '6', '600', '0'];
}

test('pagina Futures em blocos <=1500, ordena e elimina duplicados', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async urlLike => {
    const url = new URL(urlLike);
    const limit = Number(url.searchParams.get('limit'));
    const endTime = url.searchParams.has('endTime') ? Number(url.searchParams.get('endTime')) : Infinity;
    calls.push({ limit, endTime });
    let rows;
    if (calls.length === 1) rows = Array.from({ length: 1500 }, (_, i) => row(50 + i));
    else rows = [row(0), ...Array.from({ length: 50 }, (_, i) => row(i + 1))];
    if (calls.length === 1) rows = rows.filter(r => Number(r[0]) <= endTime).slice(-limit);
    return { ok: true, json: async () => rows };
  };
  try {
    const result = await fetchKlinesPaginated('BTCUSDT', '5m', 1550, { pageDelayMs: 0 });
    assert.equal(result.length, 1550);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.limit <= 1500));
    assert.equal(Number(result[0][0]), 0);
    assert.equal(Number(result.at(-1)[0]), 1549);
    const openTimes = result.map(r => Number(r[0]));
    assert.equal(new Set(openTimes).size, result.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('não tenta continuar quando a Binance retorna página vazia', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, json: async () => [] }; };
  try {
    const result = await fetchKlinesPaginated('BTCUSDT', '1h', 2000, { pageDelayMs: 0 });
    assert.deepEqual(result, []);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});
