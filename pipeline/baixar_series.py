"""Baixa as séries ambientais reais e gera js/dados.js.

Fontes (acessadas via HTTPS, sem chave):
- NASA GISS GISTEMP v4: anomalia anual (J-D) da temperatura global, base 1951-1980.
- NOAA GML Mauna Loa: média anual de CO2 (ppm).
- NSIDC Sea Ice Index v4 (G02135): extensão do gelo marinho do Ártico em setembro (milhões de km2).

Uso: python3 pipeline/baixar_series.py
"""
import csv
import io
import json
import os
import urllib.request
from datetime import datetime, timezone

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRUTOS = os.path.join(RAIZ, "data", "brutos")

FONTES = {
    "temperatura": {
        "url": "https://data.giss.nasa.gov/gistemp/tabledata_v4/GLB.Ts+dSST.csv",
        "arquivo": "gistemp_GLB.Ts+dSST.csv",
    },
    "co2": {
        "url": "https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_annmean_mlo.csv",
        "arquivo": "co2_annmean_mlo.csv",
    },
    "gelo": {
        "url": "https://noaadata.apps.nsidc.org/NOAA/G02135/north/monthly/data/N_09_extent_v4.0.csv",
        "arquivo": "N_09_extent_v4.0.csv",
    },
}


def baixar(nome):
    fonte = FONTES[nome]
    destino = os.path.join(BRUTOS, fonte["arquivo"])
    try:
        req = urllib.request.Request(fonte["url"], headers={"User-Agent": "earth-jukebox/1.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            texto = r.read().decode("utf-8")
        with open(destino, "w", encoding="utf-8") as f:
            f.write(texto)
    except Exception as erro:  # plano de contingência: usa a cópia local versionada
        print(f"[aviso] falha ao baixar {nome} ({erro}); usando cópia local")
        with open(destino, encoding="utf-8") as f:
            texto = f.read()
    return texto


def ler_gistemp(texto):
    linhas = texto.splitlines()
    inicio = next(i for i, l in enumerate(linhas) if l.startswith("Year,"))
    serie = {}
    for linha in csv.DictReader(io.StringIO("\n".join(linhas[inicio:]))):
        valor = linha["J-D"].strip()
        if valor and "*" not in valor:
            serie[int(linha["Year"])] = round(float(valor), 2)
    return serie


def ler_co2(texto):
    linhas = [l for l in texto.splitlines() if l and not l.startswith("#")]
    serie = {}
    for linha in csv.DictReader(io.StringIO("\n".join(linhas))):
        serie[int(linha["year"])] = round(float(linha["mean"]), 2)
    return serie


def ler_gelo(texto):
    serie = {}
    for linha in csv.DictReader(io.StringIO(texto), skipinitialspace=True):
        valor = float(linha["extent"])
        if valor > 0:  # -9999 indica ausência
            serie[int(linha["year"])] = round(valor, 2)
    return serie


def main():
    os.makedirs(BRUTOS, exist_ok=True)
    series = {
        "temperatura": ler_gistemp(baixar("temperatura")),
        "co2": ler_co2(baixar("co2")),
        "gelo": ler_gelo(baixar("gelo")),
    }
    meta = {
        "temperatura": {
            "nome": "Anomalia da temperatura global",
            "unidade": "°C",
            "base": "relativa à média 1951–1980",
            "fonte": "NASA GISS — GISTEMP v4 (média anual J-D, terra + oceano)",
            "url": FONTES["temperatura"]["url"],
        },
        "co2": {
            "nome": "Dióxido de carbono (CO₂) atmosférico",
            "unidade": "ppm",
            "base": "média anual, Observatório de Mauna Loa (Havaí)",
            "fonte": "NOAA Global Monitoring Laboratory",
            "url": FONTES["co2"]["url"],
        },
        "gelo": {
            "nome": "Extensão do gelo marinho do Ártico em setembro",
            "unidade": "milhões de km²",
            "base": "mínimo sazonal medido por satélite (micro-ondas passivas)",
            "fonte": "NSIDC Sea Ice Index v4 (G02135), dados de satélites NASA/DMSP",
            "url": FONTES["gelo"]["url"],
        },
    }
    saida = {
        "geradoEm": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "meta": meta,
        "series": {k: {str(a): v for a, v in sorted(s.items())} for k, s in series.items()},
    }
    caminho = os.path.join(RAIZ, "js", "dados.js")
    with open(caminho, "w", encoding="utf-8") as f:
        f.write("// Gerado por pipeline/baixar_series.py — não editar à mão.\n")
        f.write("window.DADOS = " + json.dumps(saida, ensure_ascii=False, indent=1) + ";\n")
    for k, s in series.items():
        print(f"{k}: {min(s)}–{max(s)} ({len(s)} anos)")


if __name__ == "__main__":
    main()
