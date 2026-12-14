import { fetchChartCandles } from './binance.js';
import { InstitutionalOverlayPrimitive } from './chart-overlays.js';

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];
const TF_SECONDS = { '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };

function toSeriesRows(klines) {
  return klines.map(k => ({ time: Math.floor(Number(k[0]) / 1000), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]) }))
    .filter(k => [k.time,k.open,k.high,k.low,k.close].every(Number.isFinite));
}
function toVolumeRows(klines) {
  return klines.map(k => ({ time: Math.floor(Number(k[0]) / 1000), value: Number(k[5]), color: Number(k[4]) >= Number(k[1]) ? 'rgba(16,185,129,.38)' : 'rgba(239,83,80,.38)' }))
    .filter(k => Number.isFinite(k.time) && Number.isFinite(k.value));
}

export class PrimeChart {
  constructor(container, placeholder, statusEl) {
    this.container = container;
    this.placeholder = placeholder;
    this.statusEl = statusEl;
    this.chart = null;
    this.candleSeries = null;
    this.volumeSeries = null;
    this.overlay = null;
    this.timeframe = '5m';
    this.rawCandles = {};
    this.currentPlan = null;
    this.resizeObserver = null;
    this.loading = false;
    this.loadController = null;
    this.loadRequestId = 0;
    this.init();
  }

  init() {
    const lib = window.LightweightCharts;
    if (!lib?.createChart || !lib.CandlestickSeries || !lib.HistogramSeries) {
      this.setStatus('Biblioteca do gráfico indisponível', 'error');
      this.placeholder.textContent = 'A biblioteca Lightweight Charts 5.4.0 não foi carregada. Conecte-se à internet na primeira abertura e recarregue.';
      return;
    }
    this.placeholder.hidden = true;
    this.chart = lib.createChart(this.container, {
      width: this.container.clientWidth || 800,
      height: this.container.clientHeight || 390,
      layout: { background: { type: 'solid', color: '#07070a' }, textColor: '#92929a', fontFamily: 'Montserrat, Arial, sans-serif', fontSize: 10, attributionLogo: true },
      grid: { vertLines: { color: '#17171b' }, horzLines: { color: '#17171b' } },
      crosshair: { mode: lib.CrosshairMode?.Normal ?? 0, vertLine: { color: '#777780', width: 1, style: lib.LineStyle?.Dashed ?? 2, labelBackgroundColor: '#24242a' }, horzLine: { color: '#777780', width: 1, style: lib.LineStyle?.Dashed ?? 2, labelBackgroundColor: '#24242a' } },
      rightPriceScale: { borderColor: '#25252b', scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor: '#25252b', timeVisible: true, secondsVisible: false, rightOffset: 8, barSpacing: 8, minBarSpacing: 2, fixLeftEdge: false },
      localization: { locale: 'pt-BR', timeFormatter: time => new Date(Number(time) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true, axisDoubleClickReset: true }
    });
    this.candleSeries = this.chart.addSeries(lib.CandlestickSeries, {
      upColor: '#10b981', downColor: '#ef5350', borderUpColor: '#10b981', borderDownColor: '#ef5350', wickUpColor: '#10b981', wickDownColor: '#ef5350',
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, lastValueVisible: true, priceLineVisible: true
    });
    this.volumeSeries = this.chart.addSeries(lib.HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    this.volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    this.overlay = new InstitutionalOverlayPrimitive();
    this.candleSeries.attachPrimitive(this.overlay);
    this.resizeObserver = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (rect?.width && rect?.height) this.chart?.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    this.resizeObserver.observe(this.container);
    this.setStatus('Gráfico pronto', 'ready');
  }

  setStatus(message, type = 'ready') {
    if (!this.statusEl) return;
    this.statusEl.textContent = message;
    this.statusEl.className = `live-pill ${type}`;
  }

  async loadTimeframe(tf, { signal, force = false } = {}) {
    if (!TIMEFRAMES.includes(tf)) throw new Error('Timeframe inválido.');
    if (!this.chart) throw new Error('Biblioteca do gráfico não está disponível.');
    this.timeframe = tf;
    document.querySelectorAll('#chartTimeframes .chart-tf-btn').forEach(button => button.classList.toggle('active', button.dataset.tf === tf));
    if (this.rawCandles[tf] && !force) {
      this.loadController?.abort();
      this.loadController = null;
      this.renderCandles(tf, this.rawCandles[tf]);
      return this.rawCandles[tf];
    }
    this.loadController?.abort();
    const requestId = ++this.loadRequestId;
    const controller = new AbortController();
    this.loadController = controller;
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
    }
    this.loading = true;
    this.setStatus(`Carregando ${tf.toUpperCase()}...`, 'loading');
    try {
      const rows = await fetchChartCandles('BTCUSDT', tf, 700, { signal: controller.signal });
      if (requestId !== this.loadRequestId) return null;
      if (!rows.length) throw new Error(`Binance não retornou candles para ${tf.toUpperCase()}.`);
      this.rawCandles[tf] = rows;
      this.renderCandles(tf, rows);
      this.setStatus(`${tf.toUpperCase()} · ${rows.length} candles`, 'ready');
      return rows;
    } catch (error) {
      if (requestId !== this.loadRequestId || controller.signal.aborted) return null;
      this.setStatus(`Erro ${tf.toUpperCase()}`, 'error');
      this.placeholder.hidden = false;
      this.placeholder.textContent = `Não foi possível carregar ${tf.toUpperCase()}: ${error.message}`;
      throw error;
    } finally {
      if (requestId === this.loadRequestId) {
        this.loading = false;
        this.loadController = null;
      }
    }
  }

  renderCandles(tf, raw) {
    const candleRows = toSeriesRows(raw);
    const volumeRows = toVolumeRows(raw);
    if (!candleRows.length) throw new Error('Resposta de candles vazia ou inválida.');
    const futurePoints = this.currentPlan?.drawings?.projection || [];
    const lastTime = candleRows.at(-1).time;
    const extraTimes = [...futurePoints.map(point => Number(point.time)),
      Number(this.currentPlan?.timestampReference)].filter(time => Number.isFinite(time) && time > lastTime);
    const whitespace = extraTimes
      .map(time => ({ time }))
      .filter((point, index, arr) => arr.findIndex(x => x.time === point.time) === index)
      .sort((a, b) => a.time - b.time);
    this.candleSeries.setData([...candleRows, ...whitespace]);
    this.volumeSeries.setData(volumeRows);
    this.chart.timeScale().fitContent();
    this.overlay?.setPayload({ firstTime: candleRows[0].time, lastTime, lastLogicalIndex: candleRows.length - 1, timePoints: candleRows.map(row => row.time) });
    this.updateOverlay();
    this.placeholder.hidden = true;
    this.timeframe = tf;
    document.querySelectorAll('#chartTimeframes .chart-tf-btn').forEach(button => button.classList.toggle('active', button.dataset.tf === tf));
  }

  updateOverlay(toggles = null) {
    if (!this.overlay || !this.currentPlan) {
      this.overlay?.setPayload({ plan: null, zones: [], lines: [], projection: [] });
      return;
    }
    const drawing = this.currentPlan.drawings || {};
    this.overlay.setPayload({
      plan: this.currentPlan,
      zones: drawing.zones || [],
      lines: drawing.lines || [],
      projection: drawing.projection || [],
      toggles: toggles || this.currentPlan.drawingToggles || {}
    });
  }

  restoreSnapshot(tf, raw) {
    if (!TIMEFRAMES.includes(tf) || !Array.isArray(raw) || !raw.length || !this.chart) return false;
    this.rawCandles[tf] = raw;
    this.renderCandles(tf, raw);
    this.setStatus(`${tf.toUpperCase()} · snapshot local`, 'stale');
    return true;
  }

  setAnalysis(plan, toggles = {}) {
    this.currentPlan = plan;
    if (plan) plan.drawingToggles = { ...toggles };
    if (this.rawCandles[this.timeframe]) this.renderCandles(this.timeframe, this.rawCandles[this.timeframe]);
    else this.updateOverlay(toggles);
  }

  setDrawingToggles(toggles) {
    if (this.currentPlan) this.currentPlan.drawingToggles = { ...toggles };
    this.updateOverlay(toggles);
  }

  fit() { this.chart?.timeScale().fitContent(); }
  getCurrentSnapshot() { return this.rawCandles[this.timeframe] || null; }
  destroy() { this.loadController?.abort(); this.resizeObserver?.disconnect(); this.chart?.remove(); this.chart = null; }
}
