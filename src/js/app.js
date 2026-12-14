import { collectAnalysisData } from './collector.js';
import { fetchMarketSnapshot, fetchKlinesPaginated, isOnline } from './binance.js';
import { buildIndicatorSnapshot } from './indicators.js';
import { parseTradePlanResponse } from './parser.js';
import { PrimeChart } from './chart.js';
import {
  loadSettings, saveSettings, resetSettings, getHistory, saveAnalysis, removeAnalysis, clearHistory,
  saveChartSnapshot, getChartSnapshot, deleteChartSnapshots, clearChartSnapshots
} from './storage.js';
import { buildAndDownloadPackage } from './exporter.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const PROMPT_URL = new URL('../data/master-prompt.txt', import.meta.url);
const CACHE_KEY = 'prime-ai-pro.last-market.v1';
const PROGRESS_STAGES = ['Atualizando mercado', 'Baixando candles', 'Calculando indicadores', 'Gerando gráficos', 'Capturando imagens', 'Montando arquivos', 'Preparando ZIP', 'Download concluído'];

let settings = loadSettings();
let currentPlan = null;
let currentAnalysisId = null;
let currentAnalysisCreatedAt = null;
let lastImportedText = '';
let lastParsedJson = null;
let cachedMarket = null;
let chartManager = null;
let exportController = null;
let lastCollectedForRetry = null;
let previewUrls = {};
let currentDrawingToggles = {};

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
}
function showToast(message, type = 'info') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `show ${type}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.className = ''; }, 2600);
}
function formatPrice(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return n.toLocaleString('en-US', { minimumFractionDigits: n < 1 ? 4 : 2, maximumFractionDigits: n < 1 ? 6 : 2 });
}
function formatNumber(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('pt-BR', { maximumFractionDigits: digits });
}
function formatPercent(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return `${Number(value) > 0 ? '+' : ''}${Number(value).toFixed(digits)}%`;
}
function formatFunding(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const pct = Number(value) * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(4)}%`;
}
function compactVolume(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  return n.toFixed(2);
}
function setConnection(status, label) {
  const badge = $('#connectionBadge');
  badge.className = `connection-badge ${status}`;
  $('#connectionLabel').textContent = label;
}
function switchPage(pageName) {
  const labels = {
    new: ['Nova Análise', 'Colete candles, derivativos e gráficos para preparar o envio à sua IA.'],
    history: ['Histórico de Análises', 'Reabra planos processados e consulte seus níveis salvos localmente.'],
    settings: ['Configurações', 'Ajuste a coleta histórica, o gráfico e as preferências de ordens.']
  };
  $$('.app-page').forEach(page => { page.hidden = page.id !== `page-${pageName}`; page.classList.toggle('active', page.id === `page-${pageName}`); });
  $$('.nav-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.page === pageName));
  $('#pageHeading').textContent = labels[pageName][0];
  $('#pageSubheading').textContent = labels[pageName][1];
  $('.workspace-scroll').scrollTo({ top: 0, behavior: 'smooth' });
  if (pageName === 'history') renderHistory();
  if (pageName === 'settings') fillSettingsForm();
  if (pageName === 'new' && currentPlan) chartManager?.setAnalysis(currentPlan, currentDrawingToggles);
}

function setProgress(stage, percent, detail, stageIndex = null) {
  $('#exportProgressWrap').hidden = false;
  $('#exportStage').textContent = stage;
  $('#exportPercent').textContent = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
  $('#exportProgressFill').style.width = `${Math.max(0, Math.min(100, percent))}%`;
  $('#exportDetail').textContent = detail || '';
  const index = stageIndex ?? Math.max(0, PROGRESS_STAGES.indexOf(stage));
  $('#exportSteps').innerHTML = PROGRESS_STAGES.map((name, i) => `<span class="progress-step ${i < index ? 'done' : i === index ? 'active' : ''}">${escapeHTML(name)}</span>`).join('');
}
function setTimeframeTile(tf, status, detail) {
  const tile = $(`.timeframe-tile[data-tf="${tf}"]`);
  if (!tile) return;
  tile.classList.remove('active', 'done', 'error');
  if (status === 'Capturando' || status === 'Baixando') tile.classList.add('active');
  if (status === 'Concluído') tile.classList.add('done');
  if (status === 'Erro') tile.classList.add('error');
  const statusNode = tile.querySelector('i');
  if (statusNode) statusNode.textContent = detail || status;
}

function renderKillzone(killzone) {
  const pill = $('#killzone-pill');
  const text = $('#killzone-text');
  if (!killzone) return;
  pill.className = `killzone-pill ${killzone.status}`;
  const suffix = killzone.status === 'active' ? ' · ATIVA' : killzone.status === 'upcoming' ? ` · EM ${killzone.minutesUntil}M` : ` · ${killzone.schedule || ''}`;
  text.textContent = `${killzone.name}${suffix}`;
}

function renderIndicators(indicators, stale = false) {
  if (!indicators) return;
  const price = indicators.price?.value;
  const change = indicators.priceChange24hPct?.value;
  const oi = indicators.openInterest?.value;
  const oiChange = indicators.openInterestChangePct?.value;
  const funding = indicators.fundingRate?.value;
  const ls = indicators.longShort;
  $('#statPrice').textContent = price != null ? `$${formatPrice(price)}` : '—';
  $('#statChange').textContent = `24h ${formatPercent(change)}`;
  $('#statChange').className = `metric-foot ${change > 0 ? 'positive' : change < 0 ? 'negative' : ''}`;
  $('#statOI').textContent = oi != null ? `${compactVolume(oi)} BTC` : '—';
  $('#statOIChange').textContent = oiChange != null ? `${formatPercent(oiChange)} · 5m` : 'Variação indisponível';
  $('#statFunding').textContent = formatFunding(funding);
  $('#statFundingTime').textContent = indicators.fundingRate?.updatedAt ? `Atualizado ${new Date(indicators.fundingRate.updatedAt).toLocaleTimeString('pt-BR')}` : 'Funding indisponível';
  $('#statLongShort').textContent = ls?.value != null ? `${Number(ls.value).toFixed(3)} : 1` : '—';
  $('#statLongShortFoot').textContent = ls ? `Longs ${Number(ls.longsPct).toFixed(1)}% · Shorts ${Number(ls.shortsPct).toFixed(1)}%` : 'Global accounts · 5m';

  const set = (id, value) => { $(id).textContent = value; };
  set('#dataPrice', price != null ? `$${formatPrice(price)}` : 'Indisponível');
  set('#dataChange', formatPercent(change));
  set('#dataOI', oi != null ? `${formatNumber(oi, 4)} BTC` : 'Indisponível');
  set('#dataOIChange', formatPercent(oiChange));
  set('#dataFunding', formatFunding(funding));
  set('#dataLS', ls ? `${Number(ls.longsPct).toFixed(1)}% / ${Number(ls.shortsPct).toFixed(1)}%` : 'Indisponível');
  set('#dataATR', indicators.atr14_1h?.value != null ? `$${formatPrice(indicators.atr14_1h.value)}` : 'Indisponível');
  set('#dataVolatility', indicators.volatilityRegime?.regime || 'Indisponível');
  set('#dataDelta', indicators.last5mFlow?.deltaBase != null ? `${Number(indicators.last5mFlow.deltaBase).toFixed(4)} BTC` : 'Indisponível');
  set('#dataPOC', indicators.volumeProfilePOC?.price != null ? `$${formatPrice(indicators.volumeProfilePOC.price)}` : 'Indisponível');
  set('#dataAsia', indicators.asianSession?.high != null ? `$${formatPrice(indicators.asianSession.high)} / $${formatPrice(indicators.asianSession.low)}` : 'Indisponível');
  set('#dataNY', indicators.newYorkTime?.value?.split(' ').slice(1, 3).join(' ') || 'Indisponível');
  const updated = indicators.collectedAt ? new Date(indicators.collectedAt).toLocaleString('pt-BR') : 'horário não informado';
  $('#derivativesUpdated').textContent = `${stale ? 'DADOS EM CACHE · ' : 'Última coleta · '}${updated}. ATR usa 1H; Delta e POC usam candles Futures 5M.`;
  renderKillzone(indicators.killzone);
}

async function refreshMarket({ quiet = false } = {}) {
  if (!isOnline()) {
    setConnection('offline', 'Offline · dados em cache');
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      try { const saved = JSON.parse(cached); renderIndicators(saved.indicators, true); }
      catch { /* cache inválido não será exibido */ }
    }
    if (!quiet) showToast('Sem conexão. Novos dados exigem internet.', 'error');
    return null;
  }
  if (!quiet) $('#refreshMarketBtn').disabled = true;
  try {
    const [market, oneHour, fiveMin] = await Promise.all([
      fetchMarketSnapshot('BTCUSDT'),
      fetchKlinesPaginated('BTCUSDT', '1h', 30),
      fetchKlinesPaginated('BTCUSDT', '5m', 300)
    ]);
    const indicators = buildIndicatorSnapshot(market, { '1h': oneHour, '5m': fiveMin }, settings);
    const anyDirect = Object.values(market.results).some(item => item.available);
    const missing = Object.values(market.results).filter(item => !item.available).length;
    setConnection(anyDirect && missing === 0 ? 'online' : 'stale', anyDirect ? (missing ? `${missing} endpoint(s) indisponíveis` : 'Online · dados atualizados') : 'Binance indisponível');
    renderIndicators(indicators);
    cachedMarket = { market, indicators, oneHour, fiveMin };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ indicators, savedAt: Date.now() })); } catch { /* cache de exibição é opcional */ }
    return cachedMarket;
  } catch (error) {
    setConnection('stale', 'Falha ao atualizar');
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      try { renderIndicators(JSON.parse(cached).indicators, true); } catch { /* ignore */ }
    }
    if (!quiet) showToast(`Falha ao atualizar mercado: ${error.message}`, 'error');
    return null;
  } finally { if (!quiet) $('#refreshMarketBtn').disabled = false; }
}

async function loadPromptText() {
  const response = await fetch(PROMPT_URL, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status} ao ler master-prompt.txt.`);
  return await response.text();
}
async function copyMasterPrompt() {
  const status = $('#promptStatus');
  try {
    const prompt = await loadPromptText();
    if (!prompt.trim()) {
      status.textContent = 'O arquivo master-prompt.txt está vazio. Adicione o Prompt Mestre no GitHub e publique uma nova versão.';
      status.className = 'small-status';
      showToast('O Prompt Mestre ainda está vazio.', 'error');
      return;
    }
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API indisponível neste navegador.');
    await navigator.clipboard.writeText(prompt);
    status.textContent = `Prompt copiado integralmente · ${prompt.length.toLocaleString('pt-BR')} caracteres.`;
    status.className = 'small-status success';
    showToast('Prompt Mestre copiado!', 'success');
  } catch (error) {
    status.textContent = error.message;
    status.className = 'small-status error';
    showToast(`Não foi possível copiar o prompt: ${error.message}`, 'error');
  }
}

function buildScreenshotPreviews(urls) {
  Object.values(previewUrls).forEach(url => URL.revokeObjectURL(url));
  previewUrls = urls;
  const tfs = ['4h', '1h', '15m', '5m'];
  $('#screenshotGrid').innerHTML = tfs.map(tf => urls[tf]
    ? `<div class="screenshot-card"><img src="${urls[tf]}" alt="BTCUSDT ${tf.toUpperCase()} screenshot"><span class="screenshot-label">${tf.toUpperCase()}</span></div>`
    : '').join('');
}

async function runExport() {
  if (!isOnline()) { showToast('Conecte-se à internet para coletar novos candles.', 'error'); return; }
  if (exportController) return;
  exportController = new AbortController();
  lastCollectedForRetry = null;
  $('#retryPackageBtn').hidden = true;
  $('#exportBtn').disabled = true;
  $('#exportBtn').innerHTML = '<span class="button-glyph">◌</span><span>GERANDO PACOTE...</span>';
  $('#exportProgressWrap').hidden = false;
  $('#exportSteps').innerHTML = PROGRESS_STAGES.map((name, i) => `<span class="progress-step ${i === 0 ? 'active' : ''}">${escapeHTML(name)}</span>`).join('');
  $$('.timeframe-tile').forEach(tile => { tile.classList.remove('done','error','active'); tile.querySelector('i').textContent = 'Aguardando'; });
  let collected;
  try {
    collected = await collectAnalysisData(settings, {
      onStage: (stage, percent, detail) => setProgress(stage, percent, detail, Math.max(0, PROGRESS_STAGES.indexOf(stage))),
      onTimeframeProgress: (tf, info) => {
        setTimeframeTile(tf, 'Baixando', `${info.downloaded.toLocaleString('pt-BR')} / ${info.desired.toLocaleString('pt-BR')}`);
      },
      onTimeframeDone: (tf, count, error) => setTimeframeTile(tf, error ? 'Erro' : 'Concluído', error ? `${tf.toUpperCase()} · ${error}` : `${count.toLocaleString('pt-BR')} candles`)
    }, { signal: exportController.signal });
    renderIndicators(collected.indicators);
    cachedMarket = collected;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ indicators: collected.indicators, savedAt: Date.now() })); } catch { /* optional cache */ }
    const result = await buildAndDownloadPackage(collected, {
      onProgress: (stage, percent, detail, index) => setProgress(stage, percent, detail, index),
      onZipProgress: percent => setProgress('Preparando ZIP', 88 + percent * .1, `Compactando ${percent.toFixed(0)}%`, 6),
      onTimeframeCapture: (tf, state) => setTimeframeTile(tf, state === 'Concluído' ? 'Concluído' : state === 'Erro' ? 'Erro' : 'Capturando', `${tf.toUpperCase()} · ${state}`)
    });
    buildScreenshotPreviews(result.previewUrls);
    lastCollectedForRetry = null;
    $('#retryPackageBtn').hidden = true;
    setConnection('online', 'Online · pacote gerado');
    showToast(`Pacote pronto: ${(result.size / (1024 * 1024)).toFixed(2)} MB`, 'success');
  } catch (error) {
    const text = error.message || 'Erro desconhecido na exportação.';
    setProgress('Erro na exportação', 0, text, 0);
    if (collected) { lastCollectedForRetry = collected; $('#retryPackageBtn').hidden = false; }
    showToast(`Exportação não concluída: ${text}`, 'error');
    console.error(error);
  } finally {
    exportController = null;
    $('#exportBtn').disabled = false;
    $('#exportBtn').innerHTML = '<span class="button-glyph">⇩</span><span>BAIXAR PACOTE DE ANÁLISE</span>';
  }
}

async function retryPackageBuild() {
  if (!lastCollectedForRetry || exportController) return;
  exportController = new AbortController();
  $('#retryPackageBtn').disabled = true;
  $('#exportBtn').disabled = true;
  try {
    const result = await buildAndDownloadPackage(lastCollectedForRetry, {
      onProgress: (stage, percent, detail, index) => setProgress(stage, percent, detail, index),
      onZipProgress: percent => setProgress('Preparando ZIP', 88 + percent * .1, `Compactando ${percent.toFixed(0)}%`, 6),
      onTimeframeCapture: (tf, state) => setTimeframeTile(tf, state === 'Concluído' ? 'Concluído' : state === 'Erro' ? 'Erro' : 'Capturando', `${tf.toUpperCase()} · ${state}`)
    });
    buildScreenshotPreviews(result.previewUrls);
    lastCollectedForRetry = null;
    $('#retryPackageBtn').hidden = true;
    setConnection(isOnline() ? 'online' : 'offline', isOnline() ? 'Online · pacote gerado' : 'Offline · pacote gerado com dados coletados');
    showToast(`Pacote pronto: ${(result.size / (1024 * 1024)).toFixed(2)} MB`, 'success');
  } catch (error) {
    setProgress('Erro na geração dos arquivos', 0, error.message || 'Falha ao gerar ZIP.', 0);
    showToast(`Não foi possível concluir a geração: ${error.message}`, 'error');
  } finally {
    exportController = null;
    $('#retryPackageBtn').disabled = false;
    $('#exportBtn').disabled = false;
  }
}

async function pasteAnalysis() {
  try {
    if (!navigator.clipboard?.readText) throw new Error('Clipboard API indisponível.');
    const text = await navigator.clipboard.readText();
    if (!text) { showToast('Área de transferência vazia.', 'error'); $('#analysisInput').focus(); return; }
    $('#analysisInput').value = text;
    lastImportedText = text;
    $('#importStatus').textContent = 'Resposta lida da área de transferência. Confira o conteúdo e processe.';
    $('#importStatus').className = 'small-status success';
    showToast('Análise colada.', 'success');
  } catch (error) {
    $('#analysisInput').focus();
    $('#importStatus').textContent = 'O navegador bloqueou a leitura automática. Cole manualmente na caixa acima e toque em Validar e Processar.';
    $('#importStatus').className = 'small-status';
    showToast('Acesso à área de transferência bloqueado. Cole manualmente.', 'error');
  }
}

function getCancellationRows(cancellation) {
  if (Array.isArray(cancellation)) return cancellation.map((value, index) => ({ title: `Condição ${index + 1}`, text: typeof value === 'object' ? JSON.stringify(value) : String(value) }));
  if (typeof cancellation === 'string') return [{ title: 'Motivo / regra', text: cancellation }];
  if (!cancellation || typeof cancellation !== 'object') return [];
  const rows = [];
  const map = [
    ['price_target_without_entry', 'Preço-alvo atingido sem entrada'], ['target_without_entry', 'Preço-alvo atingido sem entrada'],
    ['structural_break_price', 'Preço de quebra estrutural'], ['structural_break', 'Quebra estrutural'],
    ['expiry_minutes', 'Expiração em minutos'], ['expiration_minutes', 'Expiração em minutos'],
    ['reason', 'Motivo'], ['motivo', 'Motivo'], ['condition', 'Condição'], ['conditions', 'Condições']
  ];
  for (const [key, title] of map) {
    const value = cancellation[key];
    if (value == null || value === '') continue;
    if (Array.isArray(value)) value.forEach((item, i) => rows.push({ title: `${title} ${i + 1}`, text: typeof item === 'object' ? JSON.stringify(item) : String(item) }));
    else rows.push({ title, text: typeof value === 'object' ? JSON.stringify(value) : String(value) });
  }
  for (const [key, value] of Object.entries(cancellation)) {
    if (map.some(([candidate]) => candidate === key) || value == null) continue;
    rows.push({ title: key.replace(/[_-]/g, ' '), text: typeof value === 'object' ? JSON.stringify(value) : String(value) });
  }
  return rows;
}

function renderDrawingToggles(plan) {
  const categories = [...new Set((plan.drawings?.zones || []).map(item => String(item.category || 'Zona')).concat((plan.drawings?.lines || []).map(item => String(item.category || 'Nível'))))];
  const toggles = [{ key: 'position', label: 'LONG / SHORT' }, { key: 'projection', label: 'Trajetória projetada' }, ...categories.map(category => ({ key: category, label: category }))];
  $('#drawingToggles').innerHTML = toggles.map(item => {
    const checked = currentDrawingToggles[item.key] !== false;
    return `<label class="drawing-toggle"><input type="checkbox" data-drawing-toggle="${escapeHTML(item.key)}" ${checked ? 'checked' : ''}><span>${escapeHTML(item.label)}</span></label>`;
  }).join('');
}

function slLimitValue(plan) {
  if (plan.slLimit != null && Number.isFinite(Number(plan.slLimit))) return Number(plan.slLimit);
  const offset = Number(settings.slOffsetPct) || 0;
  if (offset <= 0 || plan.slTrigger == null) return null;
  return plan.direction === 'LONG'
    ? Number(plan.slTrigger) * (1 - offset / 100)
    : Number(plan.slTrigger) * (1 + offset / 100);
}
function orderValues(plan) {
  return {
    entry: plan.entry,
    tpLimit: plan.tpLimit,
    slTrigger: plan.slTrigger,
    slLimit: slLimitValue(plan)
  };
}

function renderResult(plan, { savedAt = new Date().toISOString() } = {}) {
  currentPlan = plan;
  currentAnalysisCreatedAt = savedAt;
  currentDrawingToggles = { ...plan.drawingToggles };
  $('#analysisResult').hidden = false;
  const direction = $('#resultDirection');
  direction.textContent = plan.direction === 'LONG' ? 'COMPRA' : 'VENDA';
  direction.className = `result-direction ${plan.direction.toLowerCase()}`;
  $('#resultScore').textContent = plan.score == null ? '—' : `${formatNumber(plan.score, 1)}/10`;
  $('#resultConfidence').textContent = plan.confidence != null ? `${formatNumber(plan.confidence, 1)}%` : (plan.confidenceLabel || '—').replaceAll('_', ' ');
  $('#resultAMD').textContent = plan.amdPhase;
  $('#resultVolatility').textContent = plan.volatilityRegime;
  $('#resultTrigger').textContent = plan.triggerStatus;
  $('#resultEntryType').textContent = plan.entryType;
  $('#priceEntry').textContent = `$${formatPrice(plan.entry)}`;
  $('#priceStop').textContent = `$${formatPrice(plan.stop)}`;
  $('#priceTP1').textContent = `$${formatPrice(plan.tp1)}`;
  $('#priceTP2').textContent = plan.tp2 == null ? '—' : `$${formatPrice(plan.tp2)}`;
  $('#rrTP1').textContent = `RR ${plan.rr1.toFixed(2)}`;
  $('#rrTP2').textContent = plan.rr2 == null ? 'RR —' : `RR ${plan.rr2.toFixed(2)}`;
  $('#stepsList').innerHTML = plan.steps.length ? plan.steps.map(step => `<li>${escapeHTML(step)}</li>`).join('') : '<li>O JSON não forneceu resumo_passos.</li>';
  const cancelRows = getCancellationRows(plan.cancellation);
  $('#cancelList').innerHTML = cancelRows.length ? cancelRows.map(row => `<div class="cancel-item"><b>${escapeHTML(row.title)}:</b> ${escapeHTML(row.text)}</div>`).join('') : '<div class="cancel-item">O JSON não forneceu regras de cancelamento.</div>';
  renderDrawingToggles(plan);
  const values = orderValues(plan);
  $('#copyEntryValue').textContent = values.entry != null ? formatPrice(values.entry) : 'Não definido';
  $('#copyTPLimitValue').textContent = values.tpLimit != null ? formatPrice(values.tpLimit) : 'Não definido';
  $('#copySLTriggerValue').textContent = values.slTrigger != null ? formatPrice(values.slTrigger) : 'Não definido';
  $('#copySLLimitValue').textContent = values.slLimit != null ? formatPrice(values.slLimit) : 'Não definido';
  $$('[data-copy-order="slLimit"]').forEach(button => { button.disabled = values.slLimit == null; });
  $('#orderPriceNote').textContent = plan.slLimit != null
    ? 'SL LIMIT veio explicitamente no JSON. O stop original continua preservado.'
    : Number(settings.slOffsetPct) > 0
      ? `SL LIMIT calculado a partir do SL TRIGGER com offset configurado de ${Number(settings.slOffsetPct).toFixed(2)}%. O stop original não foi alterado.`
      : 'SL LIMIT não foi informado no JSON e o offset está em 0%. Nenhum valor fictício será copiado.';
  $('#resultSavedAt').textContent = `Importado em ${new Date(savedAt).toLocaleString('pt-BR')}`;
  $('#deleteCurrentAnalysisBtn').hidden = !currentAnalysisId;
  chartManager?.setAnalysis(plan, currentDrawingToggles);
  if (plan.warnings?.length) {
    $('#importStatus').textContent = `Análise validada com avisos: ${plan.warnings.join(' ')}`;
    $('#importStatus').className = 'small-status';
  } else {
    $('#importStatus').textContent = 'JSON validado e análise processada.';
    $('#importStatus').className = 'small-status success';
  }
}

function savePlanToHistory(plan, rawText, parsed) {
  const now = new Date().toISOString();
  const id = `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const record = {
    id, createdAt: now, symbol: plan.symbol, direction: plan.direction, score: plan.score,
    entry: plan.entry, stop: plan.stop, tp1: plan.tp1, tp2: plan.tp2,
    rawText, json: parsed, plan
  };
  try {
    saveAnalysis(record, settings.historyLimit || 40);
  } catch (error) {
    if (error?.name !== 'QuotaExceededError') throw error;
    const reduced = getHistory().slice(0, 15);
    localStorage.setItem('prime-ai-pro.history.v1', JSON.stringify([record, ...reduced]));
  }
  currentAnalysisId = id;
  currentAnalysisCreatedAt = now;
  $('#historyCount').textContent = String(getHistory().length);
  if (chartManager?.getCurrentSnapshot()) saveChartSnapshot(id, chartManager.timeframe, chartManager.getCurrentSnapshot());
  return { id, createdAt: now };
}

function processAnalysis() {
  const text = $('#analysisInput').value;
  if (!text.trim()) { showToast('Cole a resposta da IA antes de processar.', 'error'); return; }
  lastImportedText = text;
  try {
    const result = parseTradePlanResponse(text);
    lastParsedJson = result.parsed;
    const saved = savePlanToHistory(result.plan, text, result.parsed);
    renderResult(result.plan, { savedAt: saved.createdAt });
    renderHistoryCount();
    showToast('Análise validada e salva no histórico.', 'success');
  } catch (error) {
    $('#importStatus').textContent = error.message;
    $('#importStatus').className = 'small-status error';
    showToast('A importação falhou. A análise anterior foi preservada.', 'error');
  }
}

async function copyText(text, success = 'Copiado!') {
  if (!text) { showToast('Não há valor disponível para copiar.', 'error'); return false; }
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API indisponível.');
    await navigator.clipboard.writeText(String(text));
    showToast(success, 'success');
    return true;
  } catch (error) {
    showToast(`Não foi possível copiar: ${error.message}`, 'error');
    return false;
  }
}
function copyOrderPrice(key) {
  if (!currentPlan) return showToast('Nenhuma análise carregada.', 'error');
  const values = orderValues(currentPlan);
  if (values[key] == null) return showToast('Este preço não existe no plano e não será inventado.', 'error');
  return copyText(formatPrice(values[key]), `${key === 'slLimit' ? 'SL LIMIT' : key.toUpperCase()} copiado.`);
}
function copyAllPrices() {
  if (!currentPlan) return;
  const values = orderValues(currentPlan);
  const names = { entry: 'ENTRADA (USDT)', tpLimit: 'TP LIMIT (USDT)', slTrigger: 'SL TRIGGER (USDT)', slLimit: 'SL LIMIT (USDT)' };
  const text = Object.entries(values).filter(([, value]) => value != null).map(([key, value]) => `${names[key]}: ${formatPrice(value)}`).join('\n');
  copyText(text, 'Níveis disponíveis copiados.');
}

function renderHistoryCount() {
  const history = getHistory();
  $('#historyCount').textContent = String(history.length);
  $('#historySummary').textContent = `${history.length} análise(s) salva(s) neste navegador.`;
}
function renderHistory() {
  const history = getHistory();
  renderHistoryCount();
  const container = $('#historyList');
  if (!history.length) { container.innerHTML = '<div class="empty-state">Suas análises importadas aparecerão aqui.</div>'; return; }
  container.innerHTML = history.map(record => {
    const plan = record.plan || {};
    const direction = record.direction || plan.direction || '—';
    const created = record.createdAt ? new Date(record.createdAt).toLocaleString('pt-BR') : 'Data não disponível';
    return `<article class="history-card" data-history-id="${escapeHTML(record.id)}"><div class="history-main"><div class="history-title"><span class="${direction === 'LONG' ? 'long' : 'short'}">${direction === 'LONG' ? 'COMPRA' : direction === 'SHORT' ? 'VENDA' : escapeHTML(direction)}</span><span>${escapeHTML(record.symbol || 'BTCUSDT')}</span><span>${record.score == null ? 'Score —' : `Score ${escapeHTML(record.score)}`}</span></div><div class="history-details">${escapeHTML(created)} · Entrada $${escapeHTML(formatPrice(record.entry ?? plan.entry))} · Stop $${escapeHTML(formatPrice(record.stop ?? plan.stop))} · TP1 $${escapeHTML(formatPrice(record.tp1 ?? plan.tp1))}</div></div><div class="history-actions"><button type="button" data-action="open">Abrir</button><button type="button" data-action="delete">Excluir</button></div></article>`;
  }).join('');
}

async function openHistoryRecord(id) {
  const record = getHistory().find(item => item.id === id);
  if (!record) return showToast('Análise não encontrada.', 'error');
  currentAnalysisId = record.id;
  currentAnalysisCreatedAt = record.createdAt || null;
  currentPlan = record.plan;
  currentDrawingToggles = { ...(record.plan?.drawingToggles || {}) };
  switchPage('new');
  renderResult(record.plan, { savedAt: record.createdAt });
  const tf = settings.defaultChartTf || '5m';
  const snapshot = await getChartSnapshot(id, tf);
  if (snapshot && chartManager) chartManager.restoreSnapshot(tf, snapshot);
  else if (chartManager) {
    try { await chartManager.loadTimeframe(tf, { force: true }); }
    catch { showToast('Análise carregada. O gráfico depende de conexão ou de snapshot local.', 'info'); }
  }
  showToast('Análise restaurada do histórico.', 'success');
}

function fillSettingsForm() {
  $('#count1d').value = settings.candleCounts['1d'];
  $('#count4h').value = settings.candleCounts['4h'];
  $('#count1h').value = settings.candleCounts['1h'];
  $('#count15m').value = settings.candleCounts['15m'];
  $('#count5m').value = settings.candleCounts['5m'];
  $('#defaultChartTf').value = settings.defaultChartTf;
  $('#slOffset').value = settings.slOffsetPct;
  $('#sessionStart').value = settings.asiaStart;
  $('#sessionEnd').value = settings.asiaEnd;
  $('#autoRefresh').checked = Boolean(settings.autoRefresh);
}
function saveSettingsForm() {
  const parseCount = (selector, fallback, max) => {
    const n = Math.floor(Number($(selector).value));
    return Number.isFinite(n) ? Math.min(max, Math.max(50, n)) : fallback;
  };
  settings = saveSettings({
    ...settings,
    candleCounts: {
      '1d': parseCount('#count1d', 1000, 10000),
      '4h': parseCount('#count4h', 2000, 20000),
      '1h': parseCount('#count1h', 5000, 30000),
      '15m': parseCount('#count15m', 10000, 30000),
      '5m': parseCount('#count5m', 20000, 30000)
    },
    defaultChartTf: $('#defaultChartTf').value,
    slOffsetPct: Math.min(2, Math.max(0, Number($('#slOffset').value) || 0)),
    asiaStart: $('#sessionStart').value || '20:00',
    asiaEnd: $('#sessionEnd').value || '00:00',
    autoRefresh: $('#autoRefresh').checked
  });
  updateConfiguredCounts();
  renderResultIfPresent();
  showToast('Configurações salvas neste dispositivo.', 'success');
}
function renderResultIfPresent() {
  if (currentPlan) renderResult(currentPlan, { savedAt: currentAnalysisCreatedAt || new Date().toISOString() });
}
function updateConfiguredCounts() {
  for (const tf of ['1d','4h','1h','15m','5m']) {
    const target = $(`#tfStatus${tf}`);
    if (target) target.textContent = `${Number(settings.candleCounts[tf]).toLocaleString('pt-BR')} candles`;
  }
}

async function registerPWA() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    // Pré-aquece a cópia offline do Lightweight Charts após a primeira abertura online.
    if (isOnline() && window.caches) {
      const cdn = 'https://cdn.jsdelivr.net/npm/lightweight-charts@5.4.0/dist/lightweight-charts.standalone.production.js';
      try {
        const response = await fetch(cdn, { mode: 'cors', cache: 'force-cache' });
        if (response.ok) {
          const cache = await caches.open('prime-ai-pro-v1.0.0-runtime');
          await cache.put(cdn, response.clone());
        }
      } catch { /* a primeira carga continua funcional se o cache CDN falhar */ }
    }
  } catch (error) { console.warn('Service Worker não foi registrado:', error); }
}

function bindEvents() {
  $$('.nav-tab').forEach(button => button.addEventListener('click', () => switchPage(button.dataset.page)));
  $('#settingsTopBtn').addEventListener('click', () => switchPage('settings'));
  $('#exportBtn').addEventListener('click', runExport);
  $('#retryPackageBtn').addEventListener('click', retryPackageBuild);
  $('#copyPromptBtn').addEventListener('click', copyMasterPrompt);
  $('#pasteAnalysisBtn').addEventListener('click', pasteAnalysis);
  $('#processAnalysisBtn').addEventListener('click', processAnalysis);
  $('#clearImportBtn').addEventListener('click', () => { $('#analysisInput').value = ''; $('#importStatus').textContent = 'Campo limpo. A análise salva anteriormente não foi alterada.'; $('#importStatus').className = 'small-status'; });
  $('#refreshMarketBtn').addEventListener('click', () => refreshMarket());
  $('#saveSettingsBtn').addEventListener('click', saveSettingsForm);
  $('#resetSettingsBtn').addEventListener('click', () => {
    if (!window.confirm('Restaurar todas as configurações padrão?')) return;
    settings = resetSettings(); fillSettingsForm(); updateConfiguredCounts(); showToast('Configurações padrão restauradas.', 'success');
  });
  $('#clearHistoryBtn').addEventListener('click', () => {
    if (!window.confirm('Excluir permanentemente todas as análises salvas neste navegador?')) return;
    clearHistory(); clearChartSnapshots(); renderHistory(); currentAnalysisId = null; currentAnalysisCreatedAt = null; $('#analysisResult').hidden = true; currentPlan = null; chartManager?.setAnalysis(null); showToast('Histórico limpo.', 'success');
  });
  $('#historyList').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const card = button.closest('[data-history-id]');
    if (!card) return;
    const id = card.dataset.historyId;
    if (button.dataset.action === 'open') openHistoryRecord(id);
    if (button.dataset.action === 'delete') {
      if (!window.confirm('Excluir esta análise do histórico?')) return;
      removeAnalysis(id); deleteChartSnapshots(id); renderHistory();
      if (currentAnalysisId === id) { currentAnalysisId = null; currentAnalysisCreatedAt = null; currentPlan = null; $('#analysisResult').hidden = true; chartManager?.setAnalysis(null); }
      showToast('Análise excluída.', 'success');
    }
  });
  $('#chartTimeframes').addEventListener('click', event => {
    const button = event.target.closest('button[data-tf]');
    if (!button || !chartManager) return;
    chartManager.loadTimeframe(button.dataset.tf).then(rows => {
      if (currentAnalysisId && rows?.length) saveChartSnapshot(currentAnalysisId, button.dataset.tf, rows);
    }).catch(error => showToast(error.message, 'error'));
  });
  $('#fitChartBtn').addEventListener('click', () => chartManager?.fit());
  $('#fullscreenChartBtn').addEventListener('click', async () => {
    const panel = $('.chart-panel');
    const button = $('#fullscreenChartBtn');
    try {
      if (panel.classList.contains('chart-fullscreen-fallback')) {
        panel.classList.remove('chart-fullscreen-fallback');
      } else if (document.fullscreenElement === panel) {
        await document.exitFullscreen();
      } else if (document.fullscreenEnabled && panel.requestFullscreen) {
        await panel.requestFullscreen();
      } else {
        panel.classList.add('chart-fullscreen-fallback');
      }
      const active = document.fullscreenElement === panel || panel.classList.contains('chart-fullscreen-fallback');
      button.textContent = active ? '✕ Sair da tela cheia' : '⛶ Tela cheia';
      requestAnimationFrame(() => chartManager?.fit());
    } catch (error) {
      panel.classList.toggle('chart-fullscreen-fallback');
      const active = panel.classList.contains('chart-fullscreen-fallback');
      button.textContent = active ? '✕ Sair da tela cheia' : '⛶ Tela cheia';
      requestAnimationFrame(() => chartManager?.fit());
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const panel = $('.chart-panel');
    const active = document.fullscreenElement === panel || panel.classList.contains('chart-fullscreen-fallback');
    $('#fullscreenChartBtn').textContent = active ? '✕ Sair da tela cheia' : '⛶ Tela cheia';
    requestAnimationFrame(() => chartManager?.fit());
  });
  $('#drawingToggles').addEventListener('change', event => {
    const input = event.target.closest('input[data-drawing-toggle]');
    if (!input) return;
    currentDrawingToggles[input.dataset.drawingToggle] = input.checked;
    chartManager?.setDrawingToggles(currentDrawingToggles);
    if (currentPlan) {
      currentPlan.drawingToggles = { ...currentDrawingToggles };
      const existing = getHistory().find(item => item.id === currentAnalysisId);
      if (existing) saveAnalysis({ ...existing, plan: currentPlan }, settings.historyLimit || 40);
    }
  });
  $('#analysisResult').addEventListener('click', event => {
    const copyButton = event.target.closest('[data-copy-price]');
    if (copyButton) {
      const key = copyButton.dataset.copyPrice;
      const value = key === 'entry' ? currentPlan?.entry : key === 'stop' ? currentPlan?.stop : key === 'tp1' ? currentPlan?.tp1 : currentPlan?.tp2;
      if (value != null) copyText(formatPrice(value), `${key.toUpperCase()} copiado.`);
      else showToast('Nível indisponível.', 'error');
    }
    const orderButton = event.target.closest('[data-copy-order]');
    if (orderButton) copyOrderPrice(orderButton.dataset.copyOrder);
  });
  $('#copyAllPricesBtn').addEventListener('click', copyAllPrices);
  $('#deleteCurrentAnalysisBtn').addEventListener('click', () => {
    if (!currentAnalysisId || !confirm('Excluir esta análise do histórico?')) return;
    deleteChartSnapshots(currentAnalysisId); removeAnalysis(currentAnalysisId); currentAnalysisId = null; currentAnalysisCreatedAt = null; currentPlan = null; $('#analysisResult').hidden = true; chartManager?.setAnalysis(null); renderHistoryCount(); showToast('Análise excluída.', 'success');
  });
  window.addEventListener('online', () => { setConnection('online', 'Online · atualizando'); refreshMarket({ quiet: true }); });
  window.addEventListener('offline', () => setConnection('offline', 'Offline · dados em cache'));
}

async function initialize() {
  bindEvents();
  fillSettingsForm();
  updateConfiguredCounts();
  renderHistoryCount();
  renderHistory();
  setConnection(isOnline() ? 'online' : 'offline', isOnline() ? 'Online · aguardando dados' : 'Offline');
  chartManager = new PrimeChart($('#chartContainer'), $('#chartPlaceholder'), $('#chartLiveStatus'));
  await registerPWA();
  if (settings.autoRefresh && isOnline()) {
    await Promise.allSettled([refreshMarket({ quiet: true }), chartManager.loadTimeframe(settings.defaultChartTf || '5m')]);
  } else if (!isOnline()) {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) { try { renderIndicators(JSON.parse(cached).indicators, true); } catch { /* ignore */ } }
  }
  try {
    const prompt = await loadPromptText();
    $('#promptStatus').textContent = prompt.trim() ? `Arquivo carregado · ${prompt.length.toLocaleString('pt-BR')} caracteres.` : 'Arquivo localizado, mas vazio. Cole o Prompt Mestre em src/data/master-prompt.txt no GitHub.';
  } catch (error) { $('#promptStatus').textContent = `Não foi possível ler o arquivo: ${error.message}`; }
}

initialize().catch(error => {
  console.error(error);
  showToast(`Falha ao iniciar o Prime AI Pro: ${error.message}`, 'error');
});
