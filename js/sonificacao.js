// Regras científicas de sonificação: funções puras, testadas em tests/.

export const ESCALAS = {
  continua: null,
  cromatica: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  maior: [0, 2, 4, 5, 7, 9, 11],
  pentatonica: [0, 2, 4, 7, 9],
};

const NOMES_NOTAS = ["Dó", "Dó♯", "Ré", "Ré♯", "Mi", "Fá", "Fá♯", "Sol", "Sol♯", "Lá", "Lá♯", "Si"];

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const interpolar = (v, a, b, c, d) => c + ((v - a) * (d - c)) / (b - a);
export const midiParaHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

export function nomeNota(midi) {
  const m = Math.round(midi);
  return `${NOMES_NOTAS[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

// Quantiza uma nota MIDI contínua na escala escolhida (preserva a ordem dos valores).
export function quantizar(midi, escala = "cromatica") {
  const graus = ESCALAS[escala];
  if (!graus) return midi;
  const oitava = Math.floor(midi / 12);
  let melhor = null;
  for (const o of [oitava - 1, oitava, oitava + 1]) {
    for (const g of graus) {
      const c = o * 12 + g;
      if (melhor === null || Math.abs(c - midi) < Math.abs(melhor - midi)) melhor = c;
    }
  }
  return melhor;
}

// Mapeamento linear valor -> altura. Valores fora da faixa são limitados (e sinalizados).
export function valorParaMidi(v, faixa, notas, escala = "cromatica") {
  const t = clamp((v - faixa[0]) / (faixa[1] - faixa[0]), 0, 1);
  return quantizar(notas[0] + t * (notas[1] - notas[0]), escala);
}

export function valorParaFracao(v, faixa) {
  return clamp((v - faixa[0]) / (faixa[1] - faixa[0]), 0, 1);
}

// ---------- Séries ----------

export function pares(serie, inicio = -Infinity, fim = Infinity) {
  return Object.entries(serie)
    .map(([a, v]) => [Number(a), v])
    .filter(([a, v]) => a >= inicio && a <= fim && v !== null && Number.isFinite(v))
    .sort((p, q) => p[0] - q[0]);
}

export function regressao(xs, ys) {
  const n = xs.length;
  if (n < 2) return { inclinacao: 0, intercepto: ys[0] ?? 0, r2: 0, n };
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const inclinacao = sxx ? sxy / sxx : 0;
  return { inclinacao, intercepto: my - inclinacao * mx, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 0, n };
}

export function correlacao(xs, ys) {
  const r = regressao(xs, ys);
  return Math.sign(r.inclinacao) * Math.sqrt(r.r2);
}

export function media(vs) {
  return vs.length ? vs.reduce((s, v) => s + v, 0) / vs.length : NaN;
}

export function estatisticas(serie, inicio, fim) {
  const p = pares(serie, inicio, fim);
  if (!p.length) return null;
  const vs = p.map((x) => x[1]);
  const reg = regressao(p.map((x) => x[0]), vs);
  let iMax = 0, iMin = 0;
  vs.forEach((v, i) => { if (v > vs[iMax]) iMax = i; if (v < vs[iMin]) iMin = i; });
  return {
    inicio: p[0][0], fim: p[p.length - 1][0], n: p.length, media: media(vs),
    max: { ano: p[iMax][0], valor: vs[iMax] }, min: { ano: p[iMin][0], valor: vs[iMin] },
    porDecada: reg.inclinacao * 10, r2: reg.r2,
  };
}

// Anos em que a série bateu um novo recorde (máximo ou mínimo desde o início).
export function recordes(serie, sentido = "max") {
  const out = new Set();
  let ref = null;
  for (const [a, v] of pares(serie)) {
    if (ref === null) { ref = v; continue; }
    if ((sentido === "max" && v > ref) || (sentido === "min" && v < ref)) { out.add(a); ref = v; }
  }
  return out;
}

// Classifica a tendência de um trecho: compara a mudança ajustada com o limiar da variável.
export function classificarTendencia(serie, inicio, fim, limiar) {
  const p = pares(serie, inicio, fim);
  const reg = regressao(p.map((x) => x[0]), p.map((x) => x[1]));
  const mudanca = reg.inclinacao * (p[p.length - 1][0] - p[0][0]);
  if (mudanca > limiar) return "subindo";
  if (mudanca < -limiar) return "descendo";
  return "estavel";
}

export function compararPeriodos(serie, a, b) {
  const ea = estatisticas(serie, a[0], a[1]);
  const eb = estatisticas(serie, b[0], b[1]);
  if (!ea || !eb) return null;
  return { a: ea, b: eb, diferenca: eb.media - ea.media };
}

// ---------- Texto acessível (pt-BR) ----------

export function formatar(v, casas = 2, unidade = "", sinal = false) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "sem dados";
  const s = Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
  const prefixo = v < 0 ? "−" : sinal && v > 0 ? "+" : "";
  return `${prefixo}${s}${unidade ? " " + unidade : ""}`;
}

export const minuscula = (t) => t.charAt(0).toLowerCase() + t.slice(1);

export function descreverTendencia(est, meta, casas = 2) {
  if (!est) return "Sem dados no período.";
  const sentido = est.porDecada > 0 ? "aumento" : "redução";
  return `De ${est.inicio} a ${est.fim}, ${minuscula(meta.nome)} teve ${sentido} médio de ` +
    `${formatar(Math.abs(est.porDecada), casas, meta.unidade)} por década. ` +
    `Média do período: ${formatar(est.media, casas, meta.unidade, meta.unidade === "°C")}. ` +
    `Maior valor: ${formatar(est.max.valor, casas, meta.unidade, meta.unidade === "°C")} em ${est.max.ano}; ` +
    `menor valor: ${formatar(est.min.valor, casas, meta.unidade, meta.unidade === "°C")} em ${est.min.ano}.`;
}

// ---------- Análise de quadros (mesmo algoritmo de pipeline/extrair_quadros.py) ----------

export const SEM_DADOS = -999;

export function classificarCor(r, g, b, paleta) {
  if (Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r >= 110 && r <= 175) return SEM_DADOS;
  let melhor = 0, dist = Infinity;
  for (const [v, pr, pg, pb] of paleta) {
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < dist) { dist = d; melhor = v; }
  }
  return dist <= 45 * 45 ? melhor : NaN;
}

export function criarTabelaCores(paleta) {
  const lut = new Float32Array(32 * 32 * 32);
  for (let i = 0; i < 32; i++)
    for (let j = 0; j < 32; j++)
      for (let k = 0; k < 32; k++)
        lut[(i << 10) | (j << 5) | k] = classificarCor(i * 8 + 4, j * 8 + 4, k * 8 + 4, paleta);
  return lut;
}

export function latitudeDeY(y, geo, robinson) {
  const meia = (geo.base - geo.topo) / 2;
  const cy = geo.topo + meia;
  const t = Math.min(1, Math.abs(cy - y) / meia);
  for (let i = 0; i < robinson.length - 1; i++) {
    const [l0, x0, y0] = robinson[i];
    const [l1, x1, y1] = robinson[i + 1];
    if (t <= y1) {
      const f = (t - y0) / (y1 - y0);
      const lat = l0 + f * (l1 - l0);
      return { lat: y < cy ? lat : -lat, largura: x0 + f * (x1 - x0) };
    }
  }
  return { lat: y < cy ? 90 : -90, largura: robinson[robinson.length - 1][1] };
}

export function yDeLatitude(lat, geo, robinson) {
  const a = Math.abs(lat);
  for (let i = 0; i < robinson.length - 1; i++) {
    const [l0, x0, y0] = robinson[i];
    const [l1, x1, y1] = robinson[i + 1];
    if (a <= l1) {
      const f = (a - l0) / (l1 - l0);
      const meia = (geo.base - geo.topo) / 2;
      const yy = (y0 + f * (y1 - y0)) * meia;
      return { y: geo.topo + meia - Math.sign(lat) * yy, largura: x0 + f * (x1 - x0) };
    }
  }
  return { y: lat > 0 ? geo.topo : geo.base, largura: robinson[robinson.length - 1][1] };
}

export function pixelDeLatLon(lat, lon, geo, robinson) {
  const { y, largura } = yDeLatitude(lat, geo, robinson);
  return { x: geo.cx + (lon / 180) * geo.meiaLargura * largura, y };
}

export function latLonDePixel(x, y, geo, robinson) {
  const { lat, largura } = latitudeDeY(y, geo, robinson);
  const lon = ((x - geo.cx) / (geo.meiaLargura * largura)) * 180;
  return Math.abs(lon) <= 180 && y >= geo.topo && y <= geo.base ? { lat, lon } : null;
}

// Valor médio (°C) num quadrado de (2r+1)² pixels; ignora contornos.
export function valorLocal(rgba, largura, x, y, lut, r = 2) {
  let soma = 0, n = 0, sem = 0;
  for (let j = Math.round(y) - r; j <= Math.round(y) + r; j++)
    for (let i = Math.round(x) - r; i <= Math.round(x) + r; i++) {
      const p = (j * largura + i) * 4;
      if (p < 0 || p >= rgba.length) continue;
      const v = lut[((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3)];
      if (v === SEM_DADOS) sem++;
      else if (!Number.isNaN(v)) { soma += v; n++; }
    }
  if (n) return soma / n;
  return sem ? SEM_DADOS : NaN;
}

export function analisarPixels(rgba, largura, geo, robinson, lut) {
  const soma = { global: 0, norte: 0, tropicos: 0, sul: 0 };
  const peso = { global: 0, norte: 0, tropicos: 0, sul: 0 };
  let areaTotal = 0, areaSem = 0, areaQuente = 0, areaFria = 0;
  for (let y = Math.ceil(geo.topo); y < Math.floor(geo.base); y++) {
    const { lat, largura: larg } = latitudeDeY(y + 0.5, geo, robinson);
    const meia = geo.meiaLargura * larg * 0.985;
    const x0 = Math.ceil(geo.cx - meia), x1 = Math.floor(geo.cx + meia);
    let s = 0, nv = 0, sem = 0, quente = 0, fria = 0;
    for (let x = x0; x < x1; x++) {
      const p = (y * largura + x) * 4;
      const v = lut[((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3)];
      if (v === SEM_DADOS) sem++;
      else if (!Number.isNaN(v)) {
        s += v; nv++;
        if (v >= 0.5) quente++;
        if (v <= -0.5) fria++;
      }
    }
    const n = nv + sem;
    if (!n) continue;
    const lat2 = latitudeDeY(y + 1.5, geo, robinson).lat;
    const wLinha = Math.cos((lat * Math.PI) / 180) * Math.abs(lat - lat2);
    areaTotal += wLinha;
    areaSem += (wLinha * sem) / n;
    if (!nv) continue;
    const wp = wLinha / n;
    areaQuente += wp * quente;
    areaFria += wp * fria;
    const faixa = lat >= 30 ? "norte" : lat <= -30 ? "sul" : "tropicos";
    for (const k of ["global", faixa]) { soma[k] += s * wp; peso[k] += wp * nv; }
  }
  const r = {};
  for (const k in soma) r[k] = peso[k] ? soma[k] / peso[k] : null;
  r.fracQuente = areaQuente / areaTotal;
  r.fracFria = areaFria / areaTotal;
  r.fracSemDados = areaSem / areaTotal;
  return r;
}

// ---------- Regras de sonificação (documentadas na aba Método) ----------

export const REGRAS = {
  temperatura: { faixa: [-0.6, 1.6], notas: [50, 86], limiarTendencia: 0.15, casas: 2 },
  co2: { faixa: [310, 430], notas: [36, 60], limiarTendencia: 3, casas: 1 },
  gelo: { faixa: [3.5, 8.0], notas: [55, 84], limiarTendencia: 0.5, casas: 2 },
  quadro: { faixa: [-0.6, 1.6], notas: [50, 86] },
  local: { faixa: [-4, 4], notas: [40, 96] },
};

// Nota da linha de referência (anomalia zero = média 1951–1980).
export const NOTA_REFERENCIA = (escala = "cromatica") =>
  valorParaMidi(0, REGRAS.temperatura.faixa, REGRAS.temperatura.notas, escala);

// Gerador pseudoaleatório determinístico (para o quiz e testes).
export function rng(semente = 1) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gerarPergunta(series, aleatorio) {
  const tipo = aleatorio() < 0.6 ? "tendencia" : "comparacao";
  if (tipo === "tendencia") {
    const chave = aleatorio() < 0.65 ? "temperatura" : "gelo";
    const p = pares(series[chave]);
    const dur = 15;
    const ini = p[0][0] + Math.floor(aleatorio() * (p.length - dur));
    const fim = ini + dur - 1;
    return { tipo, chave, inicio: ini, fim, resposta: classificarTendencia(series[chave], ini, fim, REGRAS[chave].limiarTendencia) };
  }
  const p = pares(series.temperatura);
  const dur = 10;
  const escolher = () => p[0][0] + Math.floor(aleatorio() * (p.length - dur));
  let a = escolher(), b = escolher();
  for (let i = 0; i < 20 && Math.abs(a - b) < 25; i++) b = escolher();
  const c = compararPeriodos(series.temperatura, [a, a + dur - 1], [b, b + dur - 1]);
  return { tipo, chave: "temperatura", a: [a, a + dur - 1], b: [b, b + dur - 1], resposta: c.diferenca > 0 ? "B" : "A" };
}
