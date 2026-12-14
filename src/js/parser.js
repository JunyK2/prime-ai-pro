const OPEN_TAG = '[TRADE_PLAN_JSON]';
const CLOSE_TAG = '[/TRADE_PLAN_JSON]';

function asText(value) { return value == null ? '' : String(value).trim(); }
function firstDefined(...values) { return values.find(value => value !== undefined && value !== null && value !== ''); }
function firstText(...values) { return asText(firstDefined(...values)); }
function getPrice(value) {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'string') {
    const n = Number(String(value).replace(/,/g, '').replace(/\s/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (typeof value === 'object') {
    return getPrice(firstDefined(value.price, value.value, value.preco, value.level, value.mid, value.entry, value.valor));
  }
  return null;
}

export function extractTradePlanJSON(fullText) {
  // Algumas respostas serializadas em Markdown escapam os colchetes como \\[TAG\\].
  const text = String(fullText || '').replaceAll('\\[TRADE_PLAN_JSON\\]', OPEN_TAG).replaceAll('\\[/TRADE_PLAN_JSON\\]', CLOSE_TAG);
  const start = text.indexOf(OPEN_TAG);
  const end = text.indexOf(CLOSE_TAG, start + OPEN_TAG.length);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(`Não encontrei os delimitadores completos ${OPEN_TAG} e ${CLOSE_TAG}. A resposta original foi preservada.`);
  }
  let jsonText = text.slice(start + OPEN_TAG.length, end).trim();
  jsonText = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!jsonText) throw new Error('O bloco TRADE_PLAN_JSON está vazio.');
  return jsonText;
}

function getRootObject(data) {
  const candidate = firstDefined(data.trade_plan, data.tradePlan, data.operational_plan, data.plano_operacional, data.trade, data.operacao, data.setup);
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : data;
}

function normalizeDirection(raw) {
  const value = asText(raw).toUpperCase();
  if (['LONG', 'BUY', 'COMPRA', 'BUY/LONG', 'LONG/BUY'].includes(value)) return 'LONG';
  if (['SHORT', 'SELL', 'VENDA', 'SELL/SHORT', 'SHORT/SELL'].includes(value)) return 'SHORT';
  return null;
}

function toUnixSeconds(value, label) {
  if (value == null || value === '') return null;
  let n;
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value))) {
    n = Number(value);
    if (n > 1e12) n /= 1000;
  } else {
    n = Date.parse(value) / 1000;
  }
  if (!Number.isFinite(n) || n < 0) throw new Error(`Timestamp inválido em ${label}. Use Unix seconds/milliseconds ou data ISO-8601.`);
  return Math.floor(n);
}

function validateTimestampFields(obj, path = 'JSON') {
  if (!obj || typeof obj !== 'object') return;
  for (const [key, value] of Object.entries(obj)) {
    if (value == null) continue;
    if (/(timestamp|(^|_)(?:time|date|at)$|horario|^data$)/i.test(key) && (typeof value === 'string' || typeof value === 'number')) {
      toUnixSeconds(value, `${path}.${key}`);
    } else if (typeof value === 'object') {
      validateTimestampFields(value, `${path}.${key}`);
    }
  }
}

function collectCategoryItems(root, keys, category) {
  for (const key of keys) {
    const value = root[key];
    if (Array.isArray(value)) return value.map(item => ({ ...item, category: item.category || item.type || category }));
    if (value && typeof value === 'object') return Object.entries(value).map(([name, item]) => ({ ...(typeof item === 'object' ? item : { price: item }), category: category || name }));
  }
  return [];
}

const CATEGORY_KEYS = [
  ['order_blocks', 'orderBlocks', 'obs', 'ob'], 'Order Block',
  ['fvgs', 'fvg', 'fair_value_gaps', 'fairValueGaps'], 'FVG',
  ['ifvgs', 'ifvg', 'inversion_fvgs'], 'IFVG',
  ['breaker_blocks', 'breakerBlocks', 'breakers'], 'Breaker Block',
  ['supply_zones', 'supply', 'supplyZones'], 'Supply',
  ['demand_zones', 'demand', 'demandZones'], 'Demand',
  ['ote', 'ote_zone', 'oteZone'], 'OTE'
];

function normalizeDrawings(data, root) {
  const drawingRoot = firstDefined(root.desenhos_grafico, root.drawings_chart, root.chart_drawings, root.drawings, root.desenhos, root.institutional_drawings, root.institutionalDrawings, root.zones, root.zonas) || {};
  const source = drawingRoot && typeof drawingRoot === 'object' ? drawingRoot : {};
  const arrays = [];
  for (let i = 0; i < CATEGORY_KEYS.length; i += 2) {
    arrays.push(...collectCategoryItems(source, CATEGORY_KEYS[i], CATEGORY_KEYS[i + 1]));
    arrays.push(...collectCategoryItems(root, CATEGORY_KEYS[i], CATEGORY_KEYS[i + 1]));
  }
  const direct = firstDefined(source.zonas, source.zones, source.drawings, source.desenhos,
    root.drawings, root.desenhos, root.institutional_drawings, root.institutionalDrawings, root.zones, root.zonas);
  if (Array.isArray(direct)) arrays.push(...direct);
  else if (direct && typeof direct === 'object') {
    for (const [key, value] of Object.entries(direct)) {
      if (Array.isArray(value)) arrays.push(...value.map(item => ({ ...item, category: item.category || key })));
      else if (value && typeof value === 'object') arrays.push({ ...value, category: value.category || key });
    }
  }

  const lineKeys = [
    [['buyside_liquidity', 'buysideLiquidity', 'buy_side_liquidity'], 'Buyside Liquidity'],
    [['sellside_liquidity', 'sellsideLiquidity', 'sell_side_liquidity'], 'Sellside Liquidity'],
    [['eqh', 'equal_highs'], 'EQH'], [['eql', 'equal_lows'], 'EQL'],
    [['asia_high', 'asiaHigh'], 'Asia High'], [['asia_low', 'asiaLow'], 'Asia Low'],
    [['poc', 'volume_poc'], 'POC'], [['swing_high', 'swingHigh'], 'Swing High'],
    [['swing_low', 'swingLow'], 'Swing Low']
  ];
  const lines = [];
  for (const [keys, label] of lineKeys) {
    for (const container of [source, root]) {
      for (const entry of collectCategoryItems(container, keys, label)) {
        const price = getPrice(firstDefined(entry.price, entry.level, entry.value, entry.y, entry.preco));
        if (price != null) lines.push({ ...entry, price, category: entry.category || label });
      }
    }
  }
  if (Array.isArray(source.linhas_liquidez)) {
    for (const entry of source.linhas_liquidez) {
      const price = getPrice(firstDefined(entry.price, entry.level, entry.value, entry.preco, entry.preco_superior));
      if (price != null) lines.push({ ...entry, price, category: firstText(entry.category, entry.tipo, entry.rotulo, 'Liquidez') });
    }
  }

  const zones = [];
  const looseLines = [];
  const seen = new Set();
  for (const item of arrays) {
    if (!item || typeof item !== 'object') continue;
    const category = firstText(item.category, item.type, item.kind, item.tipo, item.rotulo, item.nome, item.name, 'Zona');
    const high = getPrice(firstDefined(item.high, item.top, item.price_high, item.high_price, item.upper, item.max, item.preco_superior));
    const low = getPrice(firstDefined(item.low, item.bottom, item.price_low, item.low_price, item.lower, item.min, item.preco_inferior));
    const price = getPrice(firstDefined(item.price, item.level, item.value, item.y, item.preco));
    const normalized = {
      ...item, category,
      startTime: toUnixSeconds(firstDefined(item.startTime, item.start_time, item.from_time, item.timestamp_inicio, item.timestamp, item.time, item.inicio), `drawing.${category}.startTime`),
      endTime: toUnixSeconds(firstDefined(item.endTime, item.end_time, item.to_time, item.timestamp_fim, item.fim), `drawing.${category}.endTime`)
    };
    if (high != null && low != null) {
      const zone = { ...normalized, high: Math.max(high, low), low: Math.min(high, low) };
      const key = `${zone.category}|${zone.startTime}|${zone.endTime}|${zone.high}|${zone.low}`;
      if (!seen.has(key)) { zones.push(zone); seen.add(key); }
    } else if (price != null) looseLines.push({ ...normalized, price });
  }

  const projectionSource = firstDefined(source.pontos_projecao, source.projection_points, source.projection, source.projected_path,
    root.pontos_projecao, root.projection_points, root.projection, root.projected_path, data.pontos_projecao);
  const projection = Array.isArray(projectionSource) ? projectionSource.map((point, index) => {
    const tuple = Array.isArray(point);
    const timeRaw = tuple ? point[0] : firstDefined(point.timestamp, point.time, point.date, point.datetime, point.horario);
    const priceRaw = tuple ? point[1] : firstDefined(point.price, point.value, point.preco, point.y);
    const time = toUnixSeconds(timeRaw, `pontos_projecao[${index}].timestamp`);
    const price = getPrice(priceRaw);
    if (time == null || price == null) throw new Error(`Ponto de projeção ${index + 1} precisa de timestamp e preço válidos.`);
    return { time, price, label: tuple ? `P${index + 1}` : firstText(point.label, point.name, point.evento, `Ponto ${index + 1}`) };
  }) : [];
  if (projection.length === 1) throw new Error('A trajetória projetada precisa de pelo menos dois pontos válidos.');
  return { zones, lines: [...lines, ...looseLines], projection, raw: drawingRoot };
}

function getTargetFromArray(targets, index) {
  if (!Array.isArray(targets)) return null;
  return getPrice(targets[index]);
}

function findList(root, keys) {
  return firstDefined(...keys.map(key => root[key]));
}

export function normalizeAndValidateTradePlan(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('O JSON principal precisa ser um objeto.');
  validateTimestampFields(data);
  const baseRoot = getRootObject(data);
  // O formato oficial do Prompt Mestre agrupa o plano operacional em "metadados".
  const root = firstDefined(baseRoot.metadados, baseRoot.metadata, baseRoot.operational_metadata, baseRoot) || baseRoot;
  const direction = normalizeDirection(firstDefined(root.direction, root.direcao, root.side, root.trade_direction, root.tipo_operacao));
  if (!direction) throw new Error('Direção ausente ou inválida. Informe LONG/COMPRA ou SHORT/VENDA.');

  const targets = firstDefined(root.targets, root.take_profits, root.alvos);
  const entryRaw = firstDefined(root.entry, root.entrada, root.entry_price, root.preco_entrada, root.entryPrice, root.entry_zone?.mid, root.zona_entrada?.mid);
  const stopRaw = firstDefined(root.stop_loss, root.stopLoss, root.stop, root.sl, root.stop_price, root.preco_stop, root.stop_loss_price);
  const tp1Raw = firstDefined(root.tp1, root.take_profit_1, root.takeProfit1, root.target1, root.alvo1, root.target, root.take_profit, getTargetFromArray(targets, 0));
  const tp2Raw = firstDefined(root.tp2, root.take_profit_2, root.takeProfit2, root.target2, root.alvo2, getTargetFromArray(targets, 1));
  const entry = getPrice(entryRaw);
  const stop = getPrice(stopRaw);
  const tp1 = getPrice(tp1Raw);
  const tp2 = getPrice(tp2Raw);
  if (entry == null) throw new Error('Preço de entrada ausente ou inválido.');
  if (stop == null) throw new Error('Stop Loss ausente ou inválido.');
  if (tp1 == null) throw new Error('TP1 / primeiro alvo ausente ou inválido.');
  if (direction === 'LONG' && !(stop < entry && entry < tp1)) throw new Error('Incoerência de preços para LONG: esperado Stop < Entrada < TP1.');
  if (direction === 'SHORT' && !(stop > entry && entry > tp1)) throw new Error('Incoerência de preços para SHORT: esperado Stop > Entrada > TP1.');
  if (tp2 != null && direction === 'LONG' && tp2 <= tp1) throw new Error('Incoerência de preços para LONG: TP2 precisa ser maior que TP1.');
  if (tp2 != null && direction === 'SHORT' && tp2 >= tp1) throw new Error('Incoerência de preços para SHORT: TP2 precisa ser menor que TP1.');

  const scoreRaw = firstDefined(root.score, root.score_total, root.pontuacao, root.score_geral);
  const confidenceRaw = firstDefined(root.confidence, root.confianca, root.confiança, root.confidence_pct);
  const scoreInput = scoreRaw == null ? null : Number(scoreRaw);
  const score = scoreInput != null && Number.isFinite(scoreInput) && scoreInput > 10 && scoreInput <= 100 ? scoreInput / 10 : scoreInput;
  const confidenceNumeric = confidenceRaw == null || (typeof confidenceRaw === 'string' && !/^\d+(\.\d+)?$/.test(confidenceRaw.trim())) ? null : Number(confidenceRaw);
  const confidenceLabel = confidenceRaw != null && confidenceNumeric == null ? String(confidenceRaw) : null;
  const confidence = confidenceNumeric;
  if (score != null && (!Number.isFinite(score) || score < 0 || score > 10)) throw new Error('Score precisa estar entre 0 e 10 (ou 0 a 100 em formato legado).');
  if (confidence != null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 100)) throw new Error('Confiança numérica precisa estar entre 0 e 100.');

  const rr1 = Math.abs(tp1 - entry) / Math.abs(entry - stop);
  const rr2 = tp2 == null ? null : Math.abs(tp2 - entry) / Math.abs(entry - stop);
  const inputRR1 = firstDefined(root.rr_tp1, root.rr1, root.risk_reward_tp1);
  const inputRR2 = firstDefined(root.rr_tp2, root.rr2, root.risk_reward_tp2);
  const warnings = [];
  if (inputRR1 != null && Number.isFinite(Number(inputRR1)) && Math.abs(Number(inputRR1) - rr1) > 0.15) warnings.push('RR TP1 informado difere do cálculo baseado nos preços; valor calculado exibido.');
  if (inputRR2 != null && rr2 != null && Number.isFinite(Number(inputRR2)) && Math.abs(Number(inputRR2) - rr2) > 0.15) warnings.push('RR TP2 informado difere do cálculo baseado nos preços; valor calculado exibido.');
  if (score == null) warnings.push('Score não informado no JSON.');
  if (scoreInput != null && scoreInput > 10 && scoreInput <= 100) warnings.push('Score legado em escala 0–100 convertido para escala 0–10.');
  if (confidence == null && !confidenceLabel) warnings.push('Confiança não informada no JSON.');

  const rawSteps = findList(root, ['resumo_passos', 'summary_steps', 'steps', 'passos']) || [];
  const steps = Array.isArray(rawSteps) ? rawSteps.map(step => typeof step === 'object' ? firstText(step.text, step.description, step.step, step.passos, JSON.stringify(step)) : asText(step)).filter(Boolean) : [asText(rawSteps)].filter(Boolean);
  const cancellation = firstDefined(baseRoot.cancellation_rules, baseRoot.regras_cancelamento, baseRoot.cancel_rules, baseRoot.cancelamento,
    root.cancellation_rules, root.regras_cancelamento, root.cancel_rules, root.cancelamento, root.invalidations) || {};
  const drawings = normalizeDrawings(data, baseRoot);

  const tpLimitExplicit = getPrice(firstDefined(root.tp_limit, root.tp_limit_price, root.take_profit_limit, root.tpLimit));
  const slTriggerExplicit = getPrice(firstDefined(root.sl_trigger, root.sl_trigger_price, root.stop_trigger, root.stopTrigger));
  const slLimitExplicit = getPrice(firstDefined(root.sl_limit, root.sl_limit_price, root.stop_limit, root.stopLimit));
  const tpLimit = tpLimitExplicit ?? tp1;
  const slTrigger = slTriggerExplicit ?? stop;
  if (direction === 'LONG' && tpLimit <= entry) throw new Error('TP LIMIT de LONG precisa ficar acima da entrada.');
  if (direction === 'SHORT' && tpLimit >= entry) throw new Error('TP LIMIT de SHORT precisa ficar abaixo da entrada.');
  if (direction === 'LONG' && slTrigger >= entry) throw new Error('SL TRIGGER de LONG precisa ficar abaixo da entrada.');
  if (direction === 'SHORT' && slTrigger <= entry) throw new Error('SL TRIGGER de SHORT precisa ficar acima da entrada.');
  if (slLimitExplicit != null && direction === 'LONG' && slLimitExplicit > slTrigger) throw new Error('SL LIMIT de LONG deve ser igual ou inferior ao SL TRIGGER.');
  if (slLimitExplicit != null && direction === 'SHORT' && slLimitExplicit < slTrigger) throw new Error('SL LIMIT de SHORT deve ser igual ou superior ao SL TRIGGER.');
  const timestampReference = toUnixSeconds(firstDefined(root.timestamp_referencia, root.reference_timestamp, root.analysis_timestamp, baseRoot.timestamp_referencia), 'timestamp_referencia');
  const entryTime = toUnixSeconds(firstDefined(root.entry_timestamp, root.entry_time, root.timestamp_entrada), 'entry_timestamp');

  return {
    id: null,
    symbol: firstText(root.symbol, root.ativo, data.symbol, 'BTCUSDT').toUpperCase(),
    direction,
    score,
    confidence, confidenceLabel,
    amdPhase: firstText(root.amd_phase, root.fase_amd, root.amd, root.fase, 'Não informado'),
    volatilityRegime: firstText(root.volatility_regime, root.regime_volatilidade, root.volatility, root.regime, 'Não informado'),
    entryType: firstText(root.entry_type, root.tipo_entrada, root.entry_mode, 'Não informado'),
    triggerStatus: firstText(root.trigger_status, root.status_gatilho, root.trigger, root.gatilho_status, root.gatilho_entrada ? 'AGUARDAR_GATILHO' : '', 'Não informado'),
    entry, stop, tp1, tp2, rr1, rr2,
    tpLimit,
    tpLimitSource: tpLimitExplicit != null ? 'explicit' : 'tp1',
    slTrigger,
    slLimit: slLimitExplicit,
    entryTime, timestampReference,
    steps,
    cancellation,
    drawings,
    warnings,
    raw: data
  };
}

export function parseTradePlanResponse(fullText) {
  const jsonText = extractTradePlanJSON(fullText);
  let parsed;
  try { parsed = JSON.parse(jsonText); }
  catch (error) { throw new Error(`JSON inválido no bloco TRADE_PLAN_JSON: ${error.message}`); }
  const plan = normalizeAndValidateTradePlan(parsed);
  return { plan, parsed, jsonText };
}
