import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTradePlanJSON, parseTradePlanResponse } from '../src/js/parser.js';

const validLong = {
  symbol: 'BTCUSDT', direction: 'LONG', score: 87, confidence: 78,
  entry: 90000, stop_loss: 89500, tp1: 91000, tp2: 92000,
  resumo_passos: ['Aguardar reteste', 'Confirmar deslocamento'],
  order_blocks: [{ high: 90500, low: 90200, start_time: 1760000000, end_time: 1760001800 }],
  pontos_projecao: [{ timestamp: 1760000000, price: 90000 }, { timestamp: 1760003600, price: 91000 }]
};

test('extrai JSON delimitado mesmo com texto e bloco Markdown', () => {
  const response = `Análise institucional.\n[TRADE_PLAN_JSON]\n\`\`\`json\n${JSON.stringify(validLong, null, 2)}\n\`\`\`\n[/TRADE_PLAN_JSON]\nObservação final.`;
  const { plan, parsed } = parseTradePlanResponse(response);
  assert.equal(parsed.direction, 'LONG');
  assert.equal(plan.direction, 'LONG');
  assert.equal(plan.entry, 90000);
  assert.equal(plan.tp2, 92000);
  assert.equal(plan.drawings.zones.length, 1);
  assert.equal(plan.drawings.projection.length, 2);
  assert.equal(plan.steps.length, 2);
});

test('falha com delimitadores ausentes sem aceitar JSON fora do bloco', () => {
  assert.throws(() => extractTradePlanJSON(JSON.stringify(validLong)), /delimitadores completos/);
});

test('falha com JSON inválido delimitado', () => {
  assert.throws(() => parseTradePlanResponse('[TRADE_PLAN_JSON]{oops}[/TRADE_PLAN_JSON]'), /JSON inválido/);
});

test('valida coerência de preços LONG e SHORT', () => {
  const long = parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(validLong)}[/TRADE_PLAN_JSON]`).plan;
  assert.equal(long.direction, 'LONG');
  const invalidLong = { ...validLong, stop_loss: 90500 };
  assert.throws(() => parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(invalidLong)}[/TRADE_PLAN_JSON]`), /Incoerência de preços para LONG/);
  const short = { direction: 'VENDA', entry: 90000, stop: 90500, tp1: 89000 };
  assert.equal(parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(short)}[/TRADE_PLAN_JSON]`).plan.direction, 'SHORT');
});

test('score fora da escala e timestamp inválido são rejeitados', () => {
  assert.throws(() => parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify({ ...validLong, score: 120 })}[/TRADE_PLAN_JSON]`), /Score precisa estar entre/);
  assert.throws(() => parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify({ ...validLong, entry_time: 'not-a-date' })}[/TRADE_PLAN_JSON]`), /Timestamp inválido/);
});

test('aceita TP2 ausente e preserva campos null não obrigatórios', () => {
  const partial = { direction: 'LONG', entry: 100, stop: 98, tp1: 104, tp2: null, confidence: null };
  const plan = parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(partial)}[/TRADE_PLAN_JSON]`).plan;
  assert.equal(plan.tp2, null);
  assert.equal(plan.slLimit, null);
  assert.equal(plan.confidence, null);
});


test('valida posição relativa dos preços de ordens condicionais', () => {
  const badTpLimit = { direction: 'LONG', entry: 100, stop: 98, tp1: 105, tp_limit: 99 };
  assert.throws(() => parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(badTpLimit)}[/TRADE_PLAN_JSON]`), /TP LIMIT de LONG/);
  const badSlLimit = { direction: 'SHORT', entry: 100, stop: 102, tp1: 95, sl_trigger: 102, sl_limit: 101 };
  assert.throws(() => parseTradePlanResponse(`[TRADE_PLAN_JSON]${JSON.stringify(badSlLimit)}[/TRADE_PLAN_JSON]`), /SL LIMIT de SHORT/);
});

test('aceita o JSON real do Gemini com metadados e desenhos aninhados', async () => {
  const fs = await import('node:fs/promises');
  const sample = await fs.readFile(new URL('./fixtures/analise-gemini.json', import.meta.url), 'utf8');
  const plan = parseTradePlanResponse(`Texto antes\n[TRADE_PLAN_JSON]\n\`\`\`json\n${sample}\n\`\`\`\n[/TRADE_PLAN_JSON]\nTexto depois`).plan;
  assert.equal(plan.direction, 'LONG');
  assert.equal(plan.score, 5.5);
  assert.equal(plan.confidenceLabel, 'BAIXA_CONFIANCA');
  assert.equal(plan.entry, 47692.1);
  assert.equal(plan.timestampReference, 1797196489);
  assert.equal(plan.drawings.zones.length, 3);
  assert.equal(plan.drawings.lines.length, 6);
  assert.equal(plan.drawings.projection.length, 5);
  assert.equal(plan.drawings.projection[0].time, 1797196489);
  assert.equal(plan.drawings.projection[4].price, 48723);
  assert.equal(plan.cancellation.expirar_em_minutos, 60);
});

test('aceita delimitadores escapados por Markdown no texto copiado', () => {
  const escaped = `Resposta\n\\[TRADE_PLAN_JSON\\]\n${JSON.stringify(validLong)}\n\\[/TRADE_PLAN_JSON\\]`;
  const plan = parseTradePlanResponse(escaped).plan;
  assert.equal(plan.direction, 'LONG');
  assert.equal(plan.entry, 90000);
});
