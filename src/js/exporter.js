import { renderMarketChartCanvas } from './market-chart-renderer.js';

const SCREENSHOT_TFS = ['4h', '1h', '15m', '5m'];
const STAGES = ['Atualizando mercado', 'Baixando candles', 'Calculando indicadores', 'Gerando gráficos', 'Capturando imagens', 'Montando arquivos', 'Preparando ZIP', 'Download concluído'];

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('O navegador não conseguiu codificar uma imagem PNG.')), 'image/png');
  });
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.style.display = 'none';
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function buildAndDownloadPackage(data, callbacks = {}) {
  if (!window.JSZip) throw new Error('JSZip não foi carregado. Recarregue o aplicativo com internet e tente novamente.');
  const zip = new window.JSZip();
  const screenshots = {};
  const previewUrls = {};
  const totalSteps = STAGES.length;
  const update = (index, detail) => callbacks.onProgress?.(STAGES[index], Math.round((index / totalSteps) * 100), detail, index);

  update(3, 'Preparando as quatro imagens em resolução 1600 × 1000.');
  if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
  try {
    for (const [index, tf] of SCREENSHOT_TFS.entries()) {
      const rows = data.candles[tf];
      if (!Array.isArray(rows) || rows.length < 10) throw new Error(`Não há candles suficientes para screenshot ${tf.toUpperCase()}.`);
      callbacks.onTimeframeCapture?.(tf, 'Capturando');
      try {
        const canvas = renderMarketChartCanvas(rows, data.symbol, tf, 1600, 1000, data.indicators);
        const blob = await canvasToBlob(canvas);
        screenshots[tf] = blob;
        previewUrls[tf] = URL.createObjectURL(blob);
        callbacks.onTimeframeCapture?.(tf, 'Concluído');
        update(4, `Screenshot ${tf.toUpperCase()} gerado (${index + 1}/4).`);
      } catch (error) {
        callbacks.onTimeframeCapture?.(tf, 'Erro');
        throw new Error(`Falha no screenshot ${tf.toUpperCase()}: ${error.message}`);
      }
    }
  } catch (error) {
    Object.values(previewUrls).forEach(url => URL.revokeObjectURL(url));
    throw error;
  }

  update(5, 'Adicionando imagens, histórico textual e dados complementares ao ZIP.');
  const graphicsFolder = zip.folder('01_GRAFICOS');
  for (const tf of SCREENSHOT_TFS) graphicsFolder.file(`BTCUSDT_${tf.toUpperCase()}.png`, screenshots[tf]);
  zip.folder('02_CANDLES_TEXTO').file('BTCUSDT_CANDLES.txt', data.candlesText);
  const marketJSON = {
    symbol: data.symbol,
    exchange: 'Binance',
    marketType: 'USDⓈ-M Perpetual Futures',
    collectedAt: data.market.collectedAt,
    indicators: data.indicators,
    rawEndpointResponses: data.market.results
  };
  zip.folder('03_DADOS_MERCADO').file('DERIVATIVOS_E_INDICADORES.json', JSON.stringify(marketJSON, null, 2));
  zip.folder('03_DADOS_MERCADO').file('METADADOS_COLETA.json', JSON.stringify(data.metadata, null, 2));

  update(6, 'Compactando os arquivos e calculando o tamanho final.');
  const blob = await zip.generateAsync({
    type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 },
    mimeType: 'application/zip'
  }, metadata => callbacks.onZipProgress?.(metadata.percent));
  const filename = 'PRIME_AI_PRO_BTCUSDT_DATA.zip';
  downloadBlob(blob, filename);
  callbacks.onProgress?.(STAGES[7], 100, `${filename} · ${(blob.size / (1024 * 1024)).toFixed(2)} MB`, 7);
  return { filename, size: blob.size, screenshots, previewUrls, blob };
}
