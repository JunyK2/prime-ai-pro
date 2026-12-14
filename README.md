# Prime AI Pro — BTCUSDT Institutional Analysis PWA

Aplicação web/PWA estática, sem backend próprio e sem chaves de API. A coleta é feita no navegador usando endpoints públicos da Binance USDⓈ-M Futures. As análises importadas, preferências e histórico ficam no dispositivo.

## Conteúdo do projeto

```text
PrimeAIPro/
├── index.html
├── manifest.webmanifest
├── sw.js
├── assets/
│   ├── reference.css          # estilos extraídos do HTML visual fornecido
│   └── app.css                # componentes funcionais e responsividade
├── icons/
│   ├── icon-192.png           # ícone original fornecido
│   └── icon-512.png           # ícone original fornecido
├── src/
│   ├── data/
│   │   └── master-prompt.txt  # vazio de propósito; inserir o Prompt Mestre aqui
│   └── js/
│       ├── app.js             # inicialização e interface
│       ├── binance.js         # REST Futures, retry e paginação
│       ├── collector.js       # coleta multi-timeframe e metadados
│       ├── indicators.js      # Delta, ATR, POC estimado, sessão e texto
│       ├── market-chart-renderer.js # adaptação do renderer Canvas do ZIP enviado
│       ├── exporter.js        # screenshots e ZIP
│       ├── parser.js          # extração/normalização/validação do trade plan
│       ├── chart.js           # integração Lightweight Charts
│       ├── chart-overlays.js  # primitive de desenho ancorado a tempo/preço
│       └── storage.js         # LocalStorage + IndexedDB
├── vendor/jszip.min.js        # JSZip 3.10.1 local
└── tests/                     # testes automatizados executados com Node
```

## Publicar no GitHub Pages

1. Descompacte `PRIME_AI_PRO.zip`.
2. Crie um repositório no GitHub, por exemplo `prime-ai-pro`.
3. Envie **todo o conteúdo de dentro da pasta `PrimeAIPro/`** para a raiz do repositório. O arquivo `index.html` deve ficar na raiz, não dentro de uma subpasta extra.
4. No repositório, abra **Settings → Pages**.
5. Em **Build and deployment**, selecione **Deploy from a branch**, escolha `main` e `/ (root)`, depois salve.
6. Aguarde o GitHub Pages publicar. A URL geralmente será `https://SEU-USUARIO.github.io/prime-ai-pro/`.
7. Abra a URL uma vez com internet. Isso permite instalar a versão inicial, armazenar os arquivos do app no cache e baixar/cachear a biblioteca de gráficos externa.

Não é necessário GitHub Actions, backend, Supabase ou VPS para o funcionamento do app.

## Inserir o Prompt Mestre

1. No GitHub, abra `src/data/master-prompt.txt`.
2. Clique no lápis para editar.
3. Cole o conteúdo integral do Prompt Mestre, sem colocá-lo no HTML ou nos arquivos JavaScript.
4. Faça **Commit changes**.
5. Abra o aplicativo novamente com internet ou atualize a página. O Service Worker busca esse arquivo pela rede antes de usar a cópia em cache.
6. Na tela inicial/Nova Análise, toque em **Copiar Prompt Mestre**. O app confirma a cópia ou avisa quando o arquivo ainda estiver vazio.

O arquivo está intencionalmente vazio neste pacote, conforme solicitado.

## Instalar no Android

1. Abra a URL do GitHub Pages no Chrome Android, com conexão.
2. Aguarde o carregamento completo e atualize uma vez, se solicitado.
3. Abra o menu de três pontos do Chrome e selecione **Instalar app** ou **Adicionar à tela inicial** (o texto pode variar conforme a versão do Android/Chrome).
4. Confirme. O Prime AI Pro abrirá em modo independente, sem a barra normal do navegador.

No computador, use o ícone de instalação mostrado pelo Chrome/Edge na barra de endereço, quando disponível.

## Fluxo de uso

### Gerar pacote de análise

1. Abra **Nova Análise**.
2. Revise as quantidades de candles em **Configurações**. Os padrões são 1.000 (1D), 2.000 (4H), 5.000 (1H), 10.000 (15M) e 20.000 (5M).
3. Toque em **Baixar pacote de análise**.
4. O aplicativo consulta os endpoints públicos de Futures, pagina os candles, calcula os indicadores locais, gera quatro imagens (4H/1H/15M/5M) e monta o ZIP.
5. O arquivo `PRIME_AI_PRO_BTCUSDT_DATA.zip` é baixado pelo navegador. Em celulares, confira a pasta Downloads.

A coleta histórica padrão soma 38.000 candles. A API é consultada em páginas de até 1.500 candles, com deduplicação e ordenação por horário de abertura. Reduza as quantidades em Configurações caso a conexão ou o navegador do celular não suporte uma coleta tão extensa de uma vez.

### Enviar para uma IA e importar

1. Envie o ZIP e o Prompt Mestre para ChatGPT, Claude ou Gemini.
2. Peça para a IA devolver o plano com o bloco `[TRADE_PLAN_JSON]` e `[/TRADE_PLAN_JSON]`.
3. Copie a resposta completa.
4. No Prime AI Pro, pressione **Colar análise**. Se a permissão de clipboard for negada, cole manualmente na caixa de texto.
5. Pressione **Validar e processar análise**.
6. Se o JSON for aceito, a tela exibe direção, score, confiança, entrada, stop, alvos, RR, passos, cancelamentos e desenhos.
7. A análise é salva no histórico local. O gráfico interativo carrega candles atuais da Binance quando há conexão.

O parser exige direção, entrada, stop e TP1 e rejeita preços incoerentes. TP2 pode ser omitido. O campo SL LIMIT só é copiado se vier explicitamente no JSON ou se for derivado do offset configurado; sem isso, permanece indisponível. Nenhuma ordem é enviada à Binance.

## Dados, cálculos e interpretações

- **Candles, preço, 24h, Open Interest atual, funding e Long/Short:** endpoints públicos USDⓈ-M Futures, quando disponíveis.
- **Volume comprador taker:** campo de volume comprador dos klines Futures. Venda é total menos compra.
- **Delta líquido:** compra taker menos venda, calculado separadamente em volume base e quote. Portanto, não é simplesmente o volume comprador.
- **ATR(14):** calculado localmente sobre candles 1H fechados, com média simples dos últimos 14 True Ranges.
- **Regime de volatilidade:** ATR(14) 1H dividido pelo preço. Limiares heurísticos documentados no JSON exportado (baixa abaixo de 0,5%, moderada até 1,2%, alta acima disso); não são classificação oficial da Binance.
- **POC:** aproximação por bins, atribuindo o volume total de cada candle ao preço típico (H+L+C)/3. Não equivale a Volume Profile tick-by-tick.
- **Asia High/Low:** calculada localmente com candles 5M entre 20:00 e 00:00 no horário de Nova York por padrão. Altere o horário em configurações conforme sua convenção de sessão.
- **Killzone e horário de Nova York:** calculados localmente com fuso `America/New_York`; as janelas são referências configuradas no código, não sinal oficial da bolsa.

Os dados são de USDⓈ-M Perpetual Futures. Os endpoints de histórico de OI e Long/Short têm granularidade, limites e janelas de retenção diferentes dos klines. O arquivo de metadados registra origem, horário de atualização e indisponibilidades. O app não substitui um feed de execução/ordens.

## Offline e limitações conhecidas

- A interface, os arquivos principais, configurações e histórico permanecem disponíveis offline depois da primeira abertura online.
- Dados novos de mercado, screenshots novos e candles novos exigem internet.
- TradingView Lightweight Charts 5.4.0 é carregada do CDN jsDelivr e armazenada no cache do Service Worker após uma primeira resposta bem-sucedida. Portanto, abra o app online pelo menos uma vez para obter essa biblioteca. Se esse primeiro acesso falhar, o gráfico interativo fica indisponível até conseguir carregar a biblioteca; o restante do app informa a limitação.
- Os quatro screenshots do ZIP são renderizados localmente em Canvas, a partir dos candles Futures, usando a lógica de escala, OHLC, último preço e painel de volume adaptada do gerador do ZIP enviado. Não são capturas de uma página externa TradingView.
- A tela de gráfico interativo usa a biblioteca Lightweight Charts, mas a imagem PNG de exportação é desenhada pelo renderer Canvas reaproveitado/adaptado.
- Os primitives de desenhos usam as coordenadas públicas de tempo e preço do Lightweight Charts. A aparência final pode depender das versões futuras da biblioteca; a versão está fixada em 5.4.0.
- GitHub Pages é estático e serve apenas os arquivos. LocalStorage/IndexedDB pertencem ao navegador/dispositivo; limpar dados do site ou trocar de navegador pode apagar o histórico.
- CORS, limites por IP, manutenção ou indisponibilidade da Binance podem impedir parte da coleta. Os dados que falharem são marcados como indisponíveis; o app não deve interpretá-los como zero.
- A coleta histórica máxima pode demorar e consumir memória, sobretudo no Android. Diminua os limites caso o navegador encerre a aba ou a memória fique pressionada.

## Testes locais

Requer Node.js 18 ou superior:

```bash
npm test
npm run check
```

Os testes verificam extração e validação do bloco JSON, coerência LONG/SHORT, timestamps, cálculo de fluxo/Delta, ATR, POC aproximado, formatação textual e paginação/deduplicação das respostas de klines simuladas. Não são um teste de carga da Binance, nem substituem a validação em Android e no domínio publicado.

## Fontes oficiais técnicas

- Binance USDⓈ-M Futures REST API: https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Kline-Candlestick-Data
- Binance Futures market data endpoints: https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api
- TradingView Lightweight Charts: https://tradingview.github.io/lightweight-charts/docs
- Lightweight Charts series primitives: https://tradingview.github.io/lightweight-charts/docs/plugins/series-primitives
- JSZip: https://stuk.github.io/jszip/


## Correções v1.1.0 — importação JSON, desenhos e Killzones

- Parser compatível com o formato real do Prompt Mestre: `metadados`, `desenhos_grafico` e `regras_cancelamento`.
- Trajetória aceita pares `[timestamp_unix_seconds, preço]` e exige dois pontos válidos.
- Zonas aceitam `timestamp_inicio` / `timestamp_fim`.
- Score normalizado para escala 0–10; rótulo textual de confiança preservado.
- Caixa LONG/SHORT começa em `metadados.timestamp_referencia`, e não no primeiro candle histórico.
- Linhas de liquidez são limitadas aos seus timestamps de início e fim.
- Killzones com horários NY locais e ajuste automático EST/EDT: Ásia 20:00–00:00, Londres 02:00–05:00, Nova York 07:00–10:00. Pausadas de sexta 17:00 NY até o fim de domingo.
- Botão de tela cheia do gráfico com fallback CSS para navegadores sem Fullscreen API.
- Prompt atualizado em `PROMPT_MESTRE_CORRIGIDO.txt`. O arquivo `src/data/master-prompt.txt` continua vazio para você colar o prompt no GitHub conforme o fluxo original.
