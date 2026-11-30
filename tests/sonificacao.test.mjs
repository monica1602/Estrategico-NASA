import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  quantizar, valorParaMidi, midiParaHz, nomeNota, regressao, estatisticas, recordes, classificarTendencia,
  compararPeriodos, formatar, classificarCor, criarTabelaCores, analisarPixels, latitudeDeY, yDeLatitude,
  latLonDePixel, pixelDeLatLon, SEM_DADOS, REGRAS, gerarPergunta, rng, pares,
} from "../js/sonificacao.js";

const carregar = (arq, nome) => JSON.parse(readFileSync(new URL(`../js/${arq}`, import.meta.url), "utf8")
  .replace(/^[\s\S]*?window\.\w+ = /, "").trim().replace(/;$/, ""));
const D = carregar("dados.js");
const Q = carregar("quadros.js");

test("afinação e nomes de notas", () => {
  assert.equal(midiParaHz(69), 440);
  assert.ok(Math.abs(midiParaHz(60) - 261.63) < 0.01);
  assert.equal(nomeNota(60), "Dó4");
  assert.equal(nomeNota(69), "Lá4");
});

test("quantização respeita a escala", () => {
  assert.equal(quantizar(61.4, "cromatica"), 61);
  assert.equal(quantizar(61, "pentatonica") % 12 === 0 || quantizar(61, "pentatonica") % 12 === 2, true);
  assert.equal(quantizar(61.3, "continua"), 61.3);
});

test("mapeamento valor -> nota é monotônico e limitado", () => {
  const r = REGRAS.temperatura;
  for (const esc of ["cromatica", "maior", "pentatonica", "continua"]) {
    let ant = -Infinity;
    for (let v = -1; v <= 2; v += 0.01) {
      const m = valorParaMidi(v, r.faixa, r.notas, esc);
      assert.ok(m >= ant, `${esc} não monotônico em ${v}`);
      ant = m;
    }
  }
  assert.equal(valorParaMidi(-5, r.faixa, r.notas), r.notas[0]);
  assert.equal(valorParaMidi(9, r.faixa, r.notas), r.notas[1]);
});

test("os dados reais cabem nas faixas de sonificação", () => {
  for (const k of ["temperatura", "co2", "gelo"]) {
    const vs = Object.values(D.series[k]);
    assert.ok(vs.length > 40, k);
    const [a, b] = REGRAS[k].faixa;
    const dentro = vs.filter((v) => v >= a && v <= b).length / vs.length;
    assert.ok(dentro > 0.9, `${k}: só ${dentro} dentro da faixa`);
  }
});

test("estatísticas e tendência do GISTEMP", () => {
  const t = D.series.temperatura;
  const e = estatisticas(t, 1880, 2025);
  assert.ok(e.porDecada > 0.05 && e.porDecada < 0.15);
  assert.ok(e.max.ano >= 2023);
  assert.equal(classificarTendencia(t, 1990, 2025, 0.15), "subindo");
  assert.equal(classificarTendencia(D.series.gelo, 1990, 2012, 0.5), "descendo");
  const c = compararPeriodos(t, [1951, 1980], [1996, 2025]);
  assert.ok(Math.abs(c.a.media) < 0.02, "base 1951–1980 deve ter média ≈ 0");
  assert.ok(c.diferenca > 0.5);
  assert.ok(recordes(t).has(2024));
  const r = regressao([1, 2, 3], [2, 4, 6]);
  assert.equal(r.inclinacao, 2);
  assert.ok(Math.abs(r.r2 - 1) < 1e-12);
});

test("formatação pt-BR", () => {
  assert.equal(formatar(1.234, 2, "°C", true), "+1,23 °C");
  assert.equal(formatar(-0.5, 1, "°C"), "−0,5 °C");
  assert.equal(formatar(undefined), "sem dados");
});

test("paleta lida da legenda vai de azul (−4) a vermelho (+4)", () => {
  const p = Q.paleta;
  assert.ok(p.length > 100);
  assert.ok(p[0][0] < -3.8 && p[p.length - 1][0] > 3.8);
  const [, r0, , b0] = p[0];
  const [, r1, , b1] = p[p.length - 1];
  assert.ok(b0 > r0 && r1 > b1);
  for (const [v, r, g, b] of [p[10], p[60], p[120]]) assert.equal(classificarCor(r, g, b, p), v);
  assert.equal(classificarCor(145, 145, 145, p), SEM_DADOS);
  assert.ok(Number.isNaN(classificarCor(0, 0, 0, p)));
});

test("projeção Robinson: ida e volta latitude/pixel", () => {
  const g = Q.geometria;
  for (const lat of [-80, -45, -10, 0, 15, 60, 85]) {
    const { y } = yDeLatitude(lat, g, Q.robinson);
    assert.ok(Math.abs(latitudeDeY(y, g, Q.robinson).lat - lat) < 1e-6);
    const p = pixelDeLatLon(lat, 120, g, Q.robinson);
    const ll = latLonDePixel(p.x, p.y, g, Q.robinson);
    assert.ok(Math.abs(ll.lat - lat) < 1e-6 && Math.abs(ll.lon - 120) < 1e-6);
  }
});

test("analisarPixels: mapa sintético uniforme devolve o valor da cor", () => {
  const w = 960, h = 540, rgba = new Uint8ClampedArray(w * h * 4);
  const alvo = Q.paleta.find((p) => Math.abs(p[0] - 1) < 0.04);
  for (let i = 0; i < w * h; i++) rgba.set([alvo[1], alvo[2], alvo[3], 255], i * 4);
  // metade sul sem dados
  for (let y = 300; y < h; y++) for (let x = 0; x < w; x++) rgba.set([145, 145, 145, 255], (y * w + x) * 4);
  const r = analisarPixels(rgba, w, Q.geometria, Q.robinson, criarTabelaCores(Q.paleta));
  assert.ok(Math.abs(r.global - 1) < 0.1, `global ${r.global}`);
  assert.equal(r.sul, null);
  assert.ok(r.fracSemDados > 0.3 && r.fracSemDados < 0.6);
  assert.ok(r.fracQuente > 0.4);
});

test("quadros: 146 anos, estatística acompanha o GISTEMP", () => {
  const anos = Object.keys(Q.anos);
  assert.equal(anos.length, 146);
  const xs = anos.map((a) => D.series.temperatura[a]);
  const ys = anos.map((a) => Q.anos[a].global);
  const r = regressao(xs, ys);
  assert.ok(Math.sqrt(r.r2) > 0.97, `r=${Math.sqrt(r.r2)}`);
  assert.ok(Q.anos["1880"].fracSemDados > Q.anos["2025"].fracSemDados);
});

test("quiz gera perguntas válidas e reprodutíveis", () => {
  const s = { ...D.series };
  const a = rng(42), b = rng(42);
  for (let i = 0; i < 30; i++) {
    const p = gerarPergunta(s, a);
    assert.deepEqual(p, gerarPergunta(s, b));
    if (p.tipo === "tendencia") {
      assert.ok(["subindo", "descendo", "estavel"].includes(p.resposta));
      assert.equal(pares(s[p.chave], p.inicio, p.fim).length, 15);
    } else assert.ok(["A", "B"].includes(p.resposta));
  }
});
