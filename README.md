# Jukebox da Terra — The Earth Information Jukebox (NASA Space Apps Challenge 2026)

Site que transforma **dados ambientais reais da NASA** e **quadros de uma visualização do NASA SVS / Earth Information Center** em som que pode ser explorado, interpretado e comparado — inclusive por pessoas cegas ou com baixa visão.

É uma solução híbrida de três conceitos:

| Módulo | Conceito de origem | O que faz |
|---|---|---|
| **Sonificador EIC** | EIC Live Sonifier | Lê os pixels de cada quadro da visualização [SVS 5603 “Global Temperature Anomalies from 1880 to 2025”](https://svs.gsfc.nasa.gov/5603), converte as cores em °C pela própria legenda e gera áudio sincronizado com o quadro. O mapa também pode ser explorado ponto a ponto (setas ou mouse). |
| **Sinfonia da Terra** | Earth Symphony | Temperatura (melodia), CO₂ (zumbido grave) e gelo do Ártico (dedilhado) tocam juntos; recordes de calor tocam um sino. Explica em texto o que mudou na música e por quê. |
| **Terra pelo Som** | Earth Through Sound | Explorador 100% por teclado e leitor de tela: setas percorrem os anos, voz em pt-BR, tendência, máximo/mínimo, tom de referência e comparação de dois períodos. |

Também há as abas **Aprender** (explicações + desafio de escuta com gabarito calculado + experimento com regras de sonificação), **Método e validação** e **Projeto** (pitch, roteiro de demonstração, plano de 48 h, riscos e métricas).

## Problema

As visualizações climáticas da NASA são essencialmente visuais. A sonificação científica — som gerado por regras fixas e explícitas a partir dos dados — permite que mais pessoas percebam tendências, anomalias e comparações. Aqui o som **é o dado**, não uma trilha sonora.

## Fontes científicas

| Dado | Fonte | Arquivo |
|---|---|---|
| Anomalia anual da temperatura global (°C, base 1951–1980) | NASA GISS — GISTEMP v4 | `data/brutos/gistemp_GLB.Ts+dSST.csv` |
| CO₂ atmosférico, média anual (ppm) | NOAA GML — Mauna Loa | `data/brutos/co2_annmean_mlo.csv` |
| Extensão do gelo marinho do Ártico em setembro (milhões de km²) | NSIDC Sea Ice Index v4 (G02135) | `data/brutos/N_09_extent_v4.0.csv` |
| Mapa de anomalias 1880–2025 (vídeo HD sem suavização) | NASA Scientific Visualization Studio, visualização 5603 | `quadros/1880.jpg … 2025.jpg` |

## Arquitetura

Site estático (HTML + CSS + JavaScript, sem build e sem bibliotecas externas) + pipeline Python reprodutível.

```
index.html            interface (7 abas, ARIA)
css/estilo.css        estilos, alto contraste, responsivo
js/sonificacao.js     regras científicas puras: mapeamentos, estatística, Robinson, análise de pixels
js/audio.js           motor Web Audio (notas, sino FM, chiado, drones, limitador, voz) + sequenciador
js/graficos.js        gráficos em canvas
js/app.js             lógica das abas
js/dados.js           GERADO por pipeline/baixar_series.py
js/quadros.js         GERADO por pipeline/extrair_quadros.py (paleta, geometria, estatísticas por ano)
quadros/AAAA.jpg      GERADOS: 146 quadros-chave (960×540)
pipeline/             scripts Python
data/brutos/          cópias versionadas dos dados (plano de contingência)
tests/                testes automáticos (node --test)
```

## Instalação e execução

```bash
# servir o site (é preciso HTTP para o navegador ler os pixels dos quadros)
python3 -m http.server 8000      # abra http://localhost:8000

# testes
npm test

# regenerar os dados (opcional)
pip install -r pipeline/requirements.txt   # numpy, Pillow; requer ffmpeg
python3 pipeline/baixar_series.py          # séries -> js/dados.js
python3 pipeline/extrair_quadros.py        # vídeo SVS (~90 MB em data/cache/) -> quadros/ e js/quadros.js
```

Publicação no GitHub Pages: *Settings → Pages → Branch `main`, pasta `/ (root)`*.

## Metodologia de sonificação

```
nota_midi = nota_min + clamp((valor − v_min)/(v_max − v_min), 0, 1) × (nota_max − nota_min)
nota_midi = arredondar para a escala (cromática, maior, pentatônica ou contínua)
frequência = 440 × 2^((nota_midi − 69)/12)
```

| Dado | Som | Faixa |
|---|---|---|
| Anomalia global (série ou mapa) | altura da melodia | −0,6 °C → Ré3 … +1,6 °C → Ré6 |
| Área do mapa ≥ +0,5 °C | brilho (filtro passa-baixa) | 400 → 7400 Hz |
| Área sem dados no mapa | volume do chiado | min(1, 4 × fração) |
| Norte / Trópicos / Sul | três vozes em estéreo | direita / centro / esquerda |
| Ponto sob o cursor | tom local | −4 °C → Mi2 … +4 °C → Dó7 |
| CO₂ | altura, volume e brilho do zumbido | 310 → 430 ppm |
| Gelo do Ártico | altura do dedilhado | 3,5 → 8,0 milhões de km² |
| Recorde de calor | sino FM + vibração | — |

O mapeamento é monotônico (testado): a ordem dos valores nunca se perde, qualquer que seja a escala.

### Leitura dos quadros (Sonificador EIC)

1. O vídeo tem 1800 quadros a 30 fps; o ano *A* está no quadro 12 × (*A* − 1880). O pipeline confere o ano pela barra de progresso desenhada no quadro.
2. A paleta (135 cores, −4 °C a +4 °C) é lida da **legenda do próprio mapa**.
3. Cada pixel recebe o valor da cor mais próxima (distância RGB ≤ 45); cinza neutro = sem dados; contornos e textos são ignorados.
4. Cada linha do mapa (projeção Robinson) vira uma latitude; peso de área = cos(lat) × Δlat ÷ pixels da linha.
5. O navegador repete o cálculo ao vivo (`analisarPixels`) e mostra o valor do pipeline ao lado.

### Validação

Média lida no mapa × tabela GISTEMP (146 anos): **r = 0,994**, inclinação **1,32** — o mapa acompanha a tendência mas exagera o aquecimento em ~32 % (diferença média 0,13 °C). Por isso o valor oficial é sempre exibido ao lado. As causas ainda precisam ser verificadas (compressão do vídeo, paleta limitada a ±4 °C, diferença entre o campo do mapa e a média oficial).

## Acessibilidade (WCAG 2.2 como referência)

Implementado: navegação completa por teclado (abas com setas, explorador `role="slider"`, mapa explorável), rótulos e regiões `aria-live`, foco visível, alto contraste, descrições textuais e tabelas, volume, velocidade, modo de conforto auditivo, botão/tecla **Esc** para parar tudo, sem reprodução automática, voz sintetizada em pt-BR, estéreo por latitude e vibração em celulares.

Ainda não verificado: testes com NVDA/JAWS/VoiceOver/TalkBack e com usuários cegos; comandos de voz.

## Limitações

- O mapa é uma representação: compressão e legenda saturada em ±4 °C introduzem erro.
- CO₂ vem de uma única estação (Mauna Loa).
- Escalas “musicais” (pentatônica) soam melhor, mas a cromática/contínua é mais fiel.
- O benefício educacional e para pessoas cegas é uma **hipótese** que exige testes com usuários.

## Próximos passos

Teste com usuários cegos e com leitores de tela; novas visualizações do EIC (gelo, CO₂, oceano); áudio espacial 3D; exportar o áudio em WAV.

## Créditos e licenças

Dados e imagens: NASA GISS, NASA Scientific Visualization Studio, NOAA GML e NSIDC (dados públicos; ver condições de uso de cada fonte). Projeto educacional para o NASA Space Apps Challenge 2026; não é um produto oficial da NASA.
