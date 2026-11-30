"""Extrai um quadro por ano da visualização NASA SVS #5603 e analisa suas cores.

Visualização: "Global Temperature Anomalies from 1880 to 2025" (NASA Scientific
Visualization Studio, https://svs.gsfc.nasa.gov/5603), mapa Robinson do GISTEMP v4.

Etapas reproduzíveis:
1. Baixa o vídeo HD sem suavização (1920x1080, 30 fps, 1800 quadros) para data/cache/.
2. Para cada ano, extrai o quadro-chave (12 quadros por ano; o ano Y está no
   quadro 12*(Y-1880)) e confere o ano
   pela barra de progresso da linha do tempo desenhada no próprio quadro.
3. Lê a barra de cores da legenda (de -4 °C a +4 °C) e monta a paleta cor -> °C.
4. Converte cada pixel do mapa em anomalia (cor mais próxima da paleta), separa
   "sem dados" (cinza) e calcula médias ponderadas pela área real (projeção Robinson).
5. Salva quadros/AAAA.jpg (960x540) e js/quadros.js (paleta + estatísticas).

Uso: python3 pipeline/extrair_quadros.py   (requer ffmpeg, numpy e Pillow)
"""
import json
import math
import os
import subprocess
import urllib.request

import numpy as np
from PIL import Image

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(RAIZ, "data", "cache")
VIDEO_URL = "https://svs.gsfc.nasa.gov/vis/a000000/a005600/a005603/GISTEMP_Map2025_HD_nosmoothing.mp4"
VIDEO = os.path.join(CACHE, "GISTEMP_Map2025_HD_nosmoothing.mp4")
ANO_INICIAL, ANO_FINAL, QUADROS_POR_ANO = 1880, 2025, 12

# Geometria medida no quadro 1920x1080 (ver README, seção Metodologia).
BARRA_X = (1810, 1825)          # colunas da barra de cores
BARRA_Y_MAIS4, BARRA_Y_MENOS4 = 266.5, 811.5  # marcas +4 °C e -4 °C
LINHA_TEMPO_Y = 1014            # linha da barra de progresso (ano)
LINHA_TEMPO_X = (433, 1350)
ESCALA = 0.5                    # quadros salvos em 960x540
GEOMETRIA = {"topo": 113 * ESCALA, "base": 946 * ESCALA, "cx": 880 * ESCALA, "meiaLargura": 821 * ESCALA}

# Tabela da projeção Robinson (latitude a cada 5°: X, Y).
ROBINSON = [
    (0, 1.0000, 0.0000), (5, 0.9986, 0.0620), (10, 0.9954, 0.1240), (15, 0.9900, 0.1860),
    (20, 0.9822, 0.2480), (25, 0.9730, 0.3100), (30, 0.9600, 0.3720), (35, 0.9427, 0.4340),
    (40, 0.9216, 0.4958), (45, 0.8962, 0.5571), (50, 0.8679, 0.6176), (55, 0.8350, 0.6769),
    (60, 0.7986, 0.7346), (65, 0.7597, 0.7903), (70, 0.7186, 0.8435), (75, 0.6732, 0.8936),
    (80, 0.6213, 0.9394), (85, 0.5722, 0.9761), (90, 0.5322, 1.0000),
]


def baixar_video():
    os.makedirs(CACHE, exist_ok=True)
    if not os.path.exists(VIDEO):
        print("baixando vídeo da NASA SVS (~90 MB)...")
        urllib.request.urlretrieve(VIDEO_URL, VIDEO)


def quadros_centrais():
    """Decodifica só o quadro-chave de cada ano (n = 12 * (ano - 1880))."""
    filtro = f"select=not(mod(n\\,{QUADROS_POR_ANO}))"
    bruto = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", VIDEO, "-vf", filtro, "-vsync", "0",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(bruto, dtype=np.uint8).reshape(-1, 1080, 1920, 3)


def paleta(img):
    """Lê a legenda: retorna lista [valor °C, r, g, b] de -4 a +4."""
    faixa = img[:, BARRA_X[0]:BARRA_X[1]].astype(float).mean(axis=1)
    entradas = []
    for y in range(int(BARRA_Y_MAIS4) + 3, int(BARRA_Y_MENOS4) - 2, 4):
        valor = 4 - 8 * (y - BARRA_Y_MAIS4) / (BARRA_Y_MENOS4 - BARRA_Y_MAIS4)
        r, g, b = faixa[y]
        entradas.append([round(valor, 3), int(round(r)), int(round(g)), int(round(b))])
    return entradas[::-1]


def ano_pela_linha_do_tempo(img):
    """Fim do trecho preenchido (ciano) da barra de progresso -> ano estimado."""
    linha = img[LINHA_TEMPO_Y - 2:LINHA_TEMPO_Y + 3, LINHA_TEMPO_X[0]:LINHA_TEMPO_X[1]].astype(int).mean(axis=0)
    ciano = (linha[:, 1] - linha[:, 0] > 25) & (linha[:, 2] - linha[:, 0] > 25)
    if not ciano.any():
        return ANO_INICIAL
    fim = LINHA_TEMPO_X[0] + np.nonzero(ciano)[0].max()
    # a barra cresce linearmente de x=437 (1880, quadro 0) a x=1349 (2025, quadro 1740)
    return ANO_INICIAL + (fim - 437) * (ANO_FINAL - ANO_INICIAL) / (1349 - 437)


# ---- Análise de cor (mesmo algoritmo de js/sonificacao.js: analisarPixels) ----

def latitude_de_y(y, g):
    meia_altura = (g["base"] - g["topo"]) / 2
    cy = g["topo"] + meia_altura
    t = min(1.0, abs(cy - y) / meia_altura)
    for (l0, x0, y0), (l1, x1, y1) in zip(ROBINSON, ROBINSON[1:]):
        if t <= y1:
            f = (t - y0) / (y1 - y0)
            lat = l0 + f * (l1 - l0)
            larg = x0 + f * (x1 - x0)
            return (lat if y < cy else -lat), larg
    return (90 if y < cy else -90), ROBINSON[-1][1]


def classificar(r, g, b, pal):
    """Retorna valor °C, None (sem dados) ou nan (contorno/rótulo)."""
    if abs(r - g) < 14 and abs(g - b) < 14 and 110 <= r <= 175:
        return None
    melhor, dist = 0.0, 1e9
    for v, pr, pg, pb in pal:
        d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2
        if d < dist:
            melhor, dist = v, d
    return melhor if dist <= 45 ** 2 else float("nan")


def tabela_cores(pal):
    """Tabela 32x32x32 (cores quantizadas em passos de 8) para acelerar a classificação."""
    lut = np.empty((32, 32, 32), dtype=float)
    for i in range(32):
        for j in range(32):
            for k in range(32):
                v = classificar(i * 8 + 4, j * 8 + 4, k * 8 + 4, pal)
                lut[i, j, k] = -999 if v is None else v
    return lut


def analisar(img, lut, g):
    h, w, _ = img.shape
    soma = {"global": 0.0, "norte": 0.0, "tropicos": 0.0, "sul": 0.0}
    peso = dict.fromkeys(soma, 0.0)
    area_total = area_sem = area_quente = area_fria = 0.0
    q = (img // 8).astype(int)
    vals = lut[q[..., 0], q[..., 1], q[..., 2]]
    for y in range(int(math.ceil(g["topo"])), int(g["base"])):
        lat, larg = latitude_de_y(y + 0.5, g)
        meia = g["meiaLargura"] * larg * 0.985
        x0, x1 = int(math.ceil(g["cx"] - meia)), int(g["cx"] + meia)
        linha = vals[y, x0:x1]
        validos = linha[(linha > -900) & ~np.isnan(linha)]
        sem = np.count_nonzero(linha == -999)
        n = len(validos) + sem
        if n == 0:
            continue
        # peso de área de um pixel da linha: cos(lat) * dlat/dy, dividido pelos pixels da linha
        lat2, _ = latitude_de_y(y + 1.5, g)
        w_linha = math.cos(math.radians(lat)) * abs(lat - lat2)
        area_total += w_linha
        area_sem += w_linha * sem / n
        if len(validos) == 0:
            continue
        wp = w_linha / n
        area_quente += wp * np.count_nonzero(validos >= 0.5)
        area_fria += wp * np.count_nonzero(validos <= -0.5)
        s = float(validos.sum()) * wp
        faixa = "norte" if lat >= 30 else ("sul" if lat <= -30 else "tropicos")
        for k in ("global", faixa):
            soma[k] += s
            peso[k] += wp * len(validos)
    r = {k: (round(soma[k] / peso[k], 3) if peso[k] else None) for k in soma}
    r["fracQuente"] = round(area_quente / area_total, 3)
    r["fracFria"] = round(area_fria / area_total, 3)
    r["fracSemDados"] = round(area_sem / area_total, 3)
    return r


def main():
    baixar_video()
    print("decodificando vídeo...")
    video = quadros_centrais()
    print(f"{len(video)} quadros centrais")
    pal = paleta(video[75])
    lut = tabela_cores(pal)
    os.makedirs(os.path.join(RAIZ, "quadros"), exist_ok=True)
    anos = {}
    for ano in range(ANO_INICIAL, ANO_FINAL + 1):
        indice = (ano - ANO_INICIAL) * QUADROS_POR_ANO
        img = video[ano - ANO_INICIAL]
        estimado = ano_pela_linha_do_tempo(img)
        if abs(estimado - ano) > 0.6:
            raise SystemExit(f"quadro {indice}: linha do tempo indica {estimado:.1f}, esperado {ano}")
        pequeno = Image.fromarray(img).resize((960, 540), Image.LANCZOS)
        pequeno.save(os.path.join(RAIZ, "quadros", f"{ano}.jpg"), quality=88, optimize=True)
        anos[str(ano)] = {"quadro": indice, **analisar(np.asarray(pequeno), lut, GEOMETRIA)}
        print(ano, f"linha do tempo={estimado:.1f}", anos[str(ano)])
    saida = {
        "visualizacao": {
            "titulo": "Global Temperature Anomalies from 1880 to 2025",
            "estudio": "NASA Scientific Visualization Studio (SVS)",
            "id": 5603,
            "url": "https://svs.gsfc.nasa.gov/5603",
            "video": VIDEO_URL,
            "quadrosPorAno": QUADROS_POR_ANO,
        },
        "geometria": GEOMETRIA,
        "robinson": ROBINSON,
        "paleta": pal,
        "anos": anos,
    }
    with open(os.path.join(RAIZ, "js", "quadros.js"), "w", encoding="utf-8") as f:
        f.write("// Gerado por pipeline/extrair_quadros.py — não editar à mão.\n")
        f.write("window.QUADROS = " + json.dumps(saida, ensure_ascii=False) + ";\n")


if __name__ == "__main__":
    main()
