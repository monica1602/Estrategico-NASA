import {
  REGRAS, valorParaMidi, valorParaFracao, nomeNota, pares, estatisticas, recordes, compararPeriodos,
  descreverTendencia, formatar, criarTabelaCores, analisarPixels, valorLocal, latLonDePixel, pixelDeLatLon,
  SEM_DADOS, minuscula, regressao, correlacao, gerarPergunta, rng, NOTA_REFERENCIA, clamp,
} from "./sonificacao.js";
import { MotorSom, Sequenciador } from "./audio.js";
import { linhas, dispersao } from "./graficos.js";

const D = window.DADOS;
const Q = window.QUADROS;
const $ = (id) => document.getElementById(id);
const motor = new MotorSom();

const SERIES = {
  temperatura: D.series.temperatura,
  co2: D.series.co2,
  gelo: D.series.gelo,
  quadro: Object.fromEntries(Object.entries(Q.anos).map(([a, v]) => [a, v.global])),
};
const META = {
  ...D.meta,
  quadro: { nome: "Anomalia média lida nos quadros do mapa NASA SVS", unidade: "°C", fonte: Q.visualizacao.estudio, base: "relativa a 1951–1980" },
};
const CASAS = { temperatura: 2, co2: 1, gelo: 2, quadro: 2 };
const CORES = { temperatura: "#ff8a4c", co2: "#c39bff", gelo: "#5ec8ff", quadro: "#6ee7b7" };
const RECORDES = recordes(SERIES.temperatura, "max");
const RECORDES_QUADRO = recordes(SERIES.quadro, "max");

const fmt = (chave, v) => formatar(v, CASAS[chave], META[chave].unidade, META[chave].unidade === "°C");
const regra = (chave) => REGRAS[chave] ?? REGRAS.temperatura;
const escala = () => $("escala").value;
const intervalo = () => Number($("velocidade").value);
const midiDe = (chave, v, esc = escala()) => valorParaMidi(v, regra(chave).faixa, regra(chave).notas, esc);

function anunciar(texto, urgente = false) {
  const el = $(urgente ? "alerta" : "anuncio");
  el.textContent = "";
  setTimeout(() => { el.textContent = texto; }, 30);
}

function latLonTexto(lat, lon) {
  const la = `${Math.abs(Math.round(lat))}° ${lat >= 0 ? "Norte" : "Sul"}`;
  const lo = `${Math.abs(Math.round(lon))}° ${lon >= 0 ? "Leste" : "Oeste"}`;
  return `${la}, ${lo}`;
}

// ================= Preferências globais =================
$("volume").addEventListener("input", (e) => motor.definirVolume(e.target.value / 100));
$("voz").addEventListener("change", (e) => { motor.falaAtiva = e.target.checked; if (!e.target.checked) motor.calar(); });
$("contraste").addEventListener("change", (e) => { document.body.classList.toggle("contraste", e.target.checked); redesenharTudo(); });
$("conforto").addEventListener("change", (e) => {
  const suave = e.target.value === "suave";
  motor.transposicao = suave ? -7 : 0;
  motor.limiteAgudo = suave ? 79 : 96;
  motor.definirVolume(Math.min(motor.volume, suave ? 0.45 : 1));
});

let geracao = 0; // cancela reproduções assíncronas
function pararTudo(silencioso = false) {
  geracao++;
  sonificador.seq.pausar();
  sinfonia.seq.pausar();
  atualizarBotoes();
  motor.pararTudo();
  if (!silencioso) anunciar("Som interrompido.", true);
}
$("parar").addEventListener("click", () => pararTudo());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") pararTudo(); });

// ================= Abas =================
const abas = [...document.querySelectorAll('[role="tab"]')];
function abrirAba(id, focar = false) {
  for (const t of abas) {
    const ativo = t.getAttribute("aria-controls") === id;
    t.setAttribute("aria-selected", String(ativo));
    t.tabIndex = ativo ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !ativo;
    if (ativo && focar) t.focus();
  }
  history.replaceState(null, "", "#" + id);
  requestAnimationFrame(redesenharTudo);
}
abas.forEach((t, i) => {
  t.addEventListener("click", () => abrirAba(t.getAttribute("aria-controls")));
  t.addEventListener("keydown", (e) => {
    const n = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (n) abrirAba(abas[(i + n + abas.length) % abas.length].getAttribute("aria-controls"), true);
    if (e.key === "Home") abrirAba(abas[0].getAttribute("aria-controls"), true);
    if (e.key === "End") abrirAba(abas[abas.length - 1].getAttribute("aria-controls"), true);
  });
});
document.querySelectorAll("[data-ir]").forEach((b) => b.addEventListener("click", () => {
  abrirAba(b.dataset.ir);
  $(b.dataset.ir).querySelector("h2").setAttribute("tabindex", "-1");
  $(b.dataset.ir).querySelector("h2").focus();
}));

// Toca um trecho de uma série (usado pelo explorador, comparação, quiz e demo).
async function tocarTrecho(chave, ini, fim, { passo = intervalo(), aoPasso, notaDe, timbre = "triangle" } = {}) {
  const minha = ++geracao;
  motor.iniciar();
  for (const [a, v] of pares(SERIES[chave], ini, fim)) {
    if (minha !== geracao) return false;
    const midi = notaDe ? notaDe(v) : midiDe(chave, v);
    motor.nota({ midi, dur: Math.max(0.12, (passo / 1000) * 0.95), timbre, ganho: 0.22, brilho: 0.6 });
    aoPasso?.(a, v, midi);
    await new Promise((r) => setTimeout(r, passo));
  }
  return minha === geracao;
}

// ================= Sonificador EIC =================
const sonificador = (() => {
  const canvas = $("s-mapa");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const lut = criarTabelaCores(Q.paleta);
  const geo = Q.geometria;
  const anos = Object.keys(Q.anos).map(Number);
  const cache = new Map();
  let ano = anos[0];
  let rgba = null;
  let leituraAoVivo = true;
  let cursor = { lat: 0, lon: -50 };
  let mostrarCursor = false;

  const carregar = (a) => {
    if (!cache.has(a)) {
      cache.set(a, new Promise((ok, erro) => {
        const img = new Image();
        img.onload = () => ok(img);
        img.onerror = erro;
        img.src = `quadros/${a}.jpg`;
      }));
    }
    return cache.get(a);
  };

  function desenharCursor() {
    if (!mostrarCursor) return;
    const p = pixelDeLatLon(cursor.lat, cursor.lon, geo, Q.robinson);
    ctx.strokeStyle = "#00ff9d"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p.x - 20, p.y); ctx.lineTo(p.x + 20, p.y); ctx.moveTo(p.x, p.y - 20); ctx.lineTo(p.x, p.y + 20); ctx.stroke();
  }

  async function mostrar(a, { tocar = false, dur = 0.6 } = {}) {
    ano = a;
    const img = await carregar(a);
    for (const prox of [a + 1, a + 2]) if (Q.anos[prox]) carregar(prox).catch(() => {});
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pre = Q.anos[a];
    let est = pre;
    try {
      rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      est = analisarPixels(rgba, canvas.width, geo, Q.robinson, lut);
      leituraAoVivo = true;
    } catch {
      rgba = null;
      leituraAoVivo = false; // ex.: aberto via file:// — usa o pré-cálculo do pipeline
    }
    desenharCursor();
    atualizarPainel(a, est, pre);
    if (tocar) sonificar(a, est, dur);
    return est;
  }

  function atualizarPainel(a, est, pre) {
    $("s-ano").value = a;
    $("s-ano-txt").textContent = a;
    $("s-ano-grande").textContent = a;
    $("s-v-global").textContent = formatar(est.global, 2, "°C", true);
    $("s-v-oficial").textContent = formatar(SERIES.temperatura[a], 2, "°C", true);
    $("s-v-norte").textContent = formatar(est.norte, 2, "°C", true);
    $("s-v-tropicos").textContent = formatar(est.tropicos, 2, "°C", true);
    $("s-v-sul").textContent = formatar(est.sul, 2, "°C", true);
    $("s-v-quente").textContent = formatar(est.fracQuente * 100, 0, "%");
    $("s-v-sem").textContent = formatar(est.fracSemDados * 100, 1, "%");
    $("s-v-nota").textContent = nomeNota(midiDe("quadro", est.global));
    $("s-v-modo").textContent = leituraAoVivo
      ? `ao vivo no navegador (pipeline: ${formatar(pre.global, 2, "°C", true)})`
      : "pré-calculada (navegador bloqueou leitura de pixels)";
    linhas($("s-grafico"), {
      anos: [1880, 2025], cursor: a, zero: 0, destaques: [...RECORDES_QUADRO],
      camadas: [
        { pontos: pares(SERIES.quadro), cor: CORES.quadro, faixa: [-0.8, 1.7], eixo: "esq", fmt: (v) => formatar(v, 1, "°C", true), marcarDestaques: true },
        { pontos: pares(SERIES.temperatura), cor: CORES.temperatura, faixa: [-0.8, 1.7] },
      ],
    });
    $("s-descricao").textContent = descreverQuadro(a, est);
  }

  function descreverQuadro(a, est) {
    const quente = Math.round(est.fracQuente * 100);
    const fria = Math.round(est.fracFria * 100);
    const sem = Math.round(est.fracSemDados * 100);
    const maior = ["norte", "tropicos", "sul"].reduce((m, k) => (est[k] > est[m] ? k : m), "norte");
    const nomes = { norte: "no Hemisfério Norte (acima de 30°N)", tropicos: "nos trópicos", sul: "no extremo sul (abaixo de 30°S)" };
    return `Em ${a}, o mapa da NASA mostra ${quente}% da superfície pelo menos 0,5 °C acima da média de 1951–1980 e ${fria}% pelo menos 0,5 °C abaixo. ` +
      `A média ponderada pela área é ${formatar(est.global, 2, "°C", true)} (tabela oficial GISTEMP: ${formatar(SERIES.temperatura[a], 2, "°C", true)}). ` +
      `O maior aquecimento está ${nomes[maior]}. ${sem >= 1 ? `${sem}% da área não tinha medições.` : "Praticamente todo o planeta tem medições."}` +
      (RECORDES_QUADRO.has(a) ? " Este ano é um novo recorde de calor no mapa." : "");
  }

  function sonificar(a, est, dur) {
    const t = motor.agora();
    const esc = escala();
    if ($("s-c-global").checked)
      motor.nota({ midi: midiDe("quadro", est.global, esc), dur: dur * 0.95, timbre: "triangle", ganho: 0.24, brilho: est.fracQuente, quando: t });
    if ($("s-c-faixas").checked) {
      [["sul", -0.85, -12], ["tropicos", 0, -12], ["norte", 0.85, -12]].forEach(([k, pan, desloc], i) => {
        if (est[k] === null) return;
        motor.nota({ midi: midiDe("quadro", est[k], esc) + desloc, dur: dur * 0.8, timbre: "sine", ganho: 0.1, pan, quando: t + i * dur * 0.08 });
      });
    }
    if ($("s-c-ruido").checked) motor.ruido({ nivel: clamp(est.fracSemDados * 4, 0, 1), dur: dur * 0.9, quando: t });
    if ($("s-c-ref").checked) motor.drone("ref", { midi: NOTA_REFERENCIA(esc) - 12, ganho: 0.05, brilho: 0.15, timbre: "sine" });
    else motor.pararDrone("ref");
    if ($("s-c-sino").checked && RECORDES_QUADRO.has(a)) {
      motor.nota({ midi: 96, dur: 1.2, timbre: "sino", ganho: 0.12, quando: t + 0.02 });
      motor.vibrar(60);
    }
    const modo = $("s-anunciar").value;
    if (modo === "ano" || (modo === "decada" && a % 10 === 0) || a === 2025) {
      const txt = `${a}: ${formatar(est.global, 2, "graus", true)}`;
      anunciar(txt);
      motor.falar(txt);
    }
  }

  const seq = new Sequenciador({
    passos: anos,
    intervalo,
    aoPasso: (a, i, dur) => mostrar(a, { tocar: true, dur }),
    aoFim: () => {
      motor.pararDrone("ref");
      atualizarBotoes();
      const est = estatisticas(SERIES.quadro, 1880, 2025);
      const txt = `Fim. De 1880 a 2025 a média lida no mapa subiu ${formatar(est.porDecada, 2, "graus")} por década; recorde em ${est.max.ano}.`;
      anunciar(txt); motor.falar(txt);
    },
  });

  function alternar() {
    if (seq.tocando) { seq.pausar(); motor.pararDrone("ref"); anunciar("Pausado."); }
    else {
      motor.iniciar();
      seq.irPara(anos.indexOf(Number($("s-ano").value)));
      if (Number($("s-ano").value) === 2025) seq.irPara(0);
      seq.tocar();
    }
    atualizarBotoes();
  }

  $("s-tocar").addEventListener("click", alternar);
  $("s-reiniciar").addEventListener("click", () => { seq.reiniciar(); motor.pararDrone("ref"); mostrar(anos[0]); atualizarBotoes(); anunciar("Voltou para 1880."); });
  $("s-ano").addEventListener("input", (e) => {
    const a = Number(e.target.value);
    seq.irPara(anos.indexOf(a));
    mostrar(a, { tocar: !seq.tocando, dur: 0.5 });
  });

  // Exploração do mapa por ponto (teclado ou mouse)
  function tocarPonto(falar) {
    mostrarCursor = true;
    mostrar(ano).then(() => {
      let v = Number.NaN;
      if (rgba) {
        const p = pixelDeLatLon(cursor.lat, cursor.lon, geo, Q.robinson);
        v = valorLocal(rgba, canvas.width, p.x, p.y, lut, 3);
      }
      const onde = latLonTexto(cursor.lat, cursor.lon);
      let txt;
      if (v === SEM_DADOS) { motor.ruido({ nivel: 0.8, dur: 0.25 }); txt = `${onde}: sem dados em ${ano}`; }
      else if (Number.isNaN(v)) txt = `${onde}: ${rgba ? "contorno ou borda do mapa" : "leitura de pixels indisponível"}`;
      else {
        motor.nota({ midi: valorParaMidi(v, REGRAS.local.faixa, REGRAS.local.notas, escala()), dur: 0.3, timbre: "sine", ganho: 0.25, pan: cursor.lon / 180 });
        txt = `${onde}: ${formatar(v, 1, "graus", true)} em ${ano}`;
      }
      $("s-v-ponto").textContent = txt.replace(/graus/, "°C");
      if (falar) { anunciar(txt); motor.falar(txt); }
    });
  }

  canvas.addEventListener("keydown", (e) => {
    const passo = e.shiftKey ? 15 : 5;
    const mov = { ArrowUp: [passo, 0], ArrowDown: [-passo, 0], ArrowLeft: [0, -passo], ArrowRight: [0, passo] }[e.key];
    if (mov) {
      e.preventDefault();
      cursor.lat = clamp(cursor.lat + mov[0], -85, 85);
      cursor.lon = ((cursor.lon + mov[1] + 540) % 360) - 180;
      tocarPonto(true);
    } else if (e.key === "Enter") { e.preventDefault(); tocarPonto(true); }
    else if (e.key === " ") { e.preventDefault(); alternar(); }
    else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const a = clamp(ano + (e.key === "PageUp" ? 1 : -1), 1880, 2025);
      mostrar(a).then(() => tocarPonto(true));
    }
  });
  let ultimo = 0;
  const pelaPosicao = (e, falar) => {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * canvas.width;
    const y = ((e.clientY - r.top) / r.height) * canvas.height;
    const ll = latLonDePixel(x, y, geo, Q.robinson);
    if (!ll) return;
    cursor = ll;
    tocarPonto(falar);
  };
  canvas.addEventListener("click", (e) => pelaPosicao(e, true));
  canvas.addEventListener("mousemove", (e) => {
    if (seq.tocando || Date.now() - ultimo < 220) return;
    ultimo = Date.now();
    pelaPosicao(e, false);
  });

  return { seq, mostrar, redesenhar: () => mostrar(ano) };
})();

// ================= Sinfonia da Terra =================
const sinfonia = (() => {
  let anos = [];
  const CAMADA = { temperatura: "temp", co2: "co2", gelo: "gelo", temp: "temp", rec: "rec" };
  const camadaAtiva = (k) => $(`y-c-${CAMADA[k]}`).checked;

  function periodo() {
    let a = clamp(Number($("y-ini").value) || 1959, 1880, 2025);
    let b = clamp(Number($("y-fim").value) || 2025, 1880, 2025);
    if (a > b) [a, b] = [b, a];
    return [a, b];
  }

  function desenhar(cursor = null) {
    const [a, b] = periodo();
    linhas($("y-grafico"), {
      anos: [a, b], cursor, zero: 0, destaques: [...RECORDES],
      camadas: [
        { pontos: pares(SERIES.temperatura), cor: CORES.temperatura, faixa: REGRAS.temperatura.faixa, eixo: "esq", fmt: (v) => formatar(v, 1, "°C", true), marcarDestaques: camadaAtiva("rec") },
        { pontos: pares(SERIES.co2), cor: CORES.co2, faixa: REGRAS.co2.faixa, eixo: "dir", fmt: (v) => `${Math.round(v)} ppm` },
        { pontos: pares(SERIES.gelo), cor: CORES.gelo, faixa: REGRAS.gelo.faixa },
      ],
    });
  }

  function valoresTexto(a) {
    const partes = [];
    for (const k of ["temperatura", "co2", "gelo"]) {
      const v = SERIES[k][a];
      const nome = { temperatura: "Temperatura", co2: "CO₂", gelo: "Gelo ártico" }[k];
      partes.push(`${nome} ${v === undefined ? "sem dados" : fmt(k, v)}${v !== undefined && camadaAtiva(k) ? ` (${nomeNota(midiDe(k, v))})` : ""}`);
    }
    return partes.join(" · ") + (RECORDES.has(a) ? " · recorde de calor!" : "");
  }

  function mudancas() {
    const [a, b] = periodo();
    const ul = $("y-mudancas");
    ul.innerHTML = "";
    const itens = [];
    for (const k of ["temperatura", "co2", "gelo"]) {
      const e = estatisticas(SERIES[k], a, b);
      if (!e) { itens.push(`${META[k].nome}: sem dados neste período.`); continue; }
      const v0 = SERIES[k][e.inicio], v1 = SERIES[k][e.fim];
      const n0 = midiDe(k, v0), n1 = midiDe(k, v1);
      const verbo = n1 > n0 ? "subiu" : n1 < n0 ? "desceu" : "ficou na mesma altura";
      const camada = { temperatura: "A melodia", co2: "O zumbido grave", gelo: "O dedilhado" }[k];
      itens.push(`${camada} ${verbo} de ${nomeNota(n0)} para ${nomeNota(n1)} (${n1 - n0 >= 0 ? "+" : ""}${Math.round(n1 - n0)} semitons) porque ${minuscula(META[k].nome)} foi de ${fmt(k, v0)} em ${e.inicio} para ${fmt(k, v1)} em ${e.fim}.`);
    }
    const rec = [...RECORDES].filter((x) => x >= a && x <= b);
    itens.push(rec.length ? `O sino toca ${rec.length} vez(es), nos recordes de calor: ${rec.join(", ")}.` : "Nenhum recorde de calor neste período (o sino não toca).");
    for (const t of itens) { const li = document.createElement("li"); li.textContent = t; ul.appendChild(li); }
    const tab = $("y-tabela");
    tab.innerHTML = "<caption class='vh'>Valores por ano</caption><thead><tr><th scope='col'>Ano</th><th scope='col'>Temperatura (°C)</th><th scope='col'>CO₂ (ppm)</th><th scope='col'>Gelo (mi km²)</th></tr></thead>";
    const tb = document.createElement("tbody");
    for (let x = a; x <= b; x++) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<th scope="row">${x}</th><td>${fmt("temperatura", SERIES.temperatura[x])}</td><td>${SERIES.co2[x] !== undefined ? formatar(SERIES.co2[x], 1) : "—"}</td><td>${SERIES.gelo[x] !== undefined ? formatar(SERIES.gelo[x], 2) : "—"}</td>`;
      tb.appendChild(tr);
    }
    tab.appendChild(tb);
  }

  function passo(a, i, dur) {
    const t = motor.agora();
    const T = SERIES.temperatura[a], C = SERIES.co2[a], G = SERIES.gelo[a];
    if (camadaAtiva("temp") && T !== undefined)
      motor.nota({ midi: midiDe("temperatura", T), dur: dur * 0.92, timbre: $("y-i-temp").value, ganho: 0.22, brilho: 0.7, pan: -0.2, quando: t });
    if (camadaAtiva("co2") && C !== undefined) {
      const f = valorParaFracao(C, REGRAS.co2.faixa);
      motor.drone("co2", { midi: midiDe("co2", C), ganho: 0.03 + 0.09 * f, brilho: f, timbre: $("y-i-co2").value });
    } else motor.pararDrone("co2");
    if (camadaAtiva("gelo") && G !== undefined)
      motor.nota({ midi: midiDe("gelo", G), dur: Math.min(0.9, dur * 1.4), timbre: $("y-i-gelo").value, ganho: 0.2, pan: 0.45, brilho: 0.8, quando: t + dur * 0.5 });
    if (camadaAtiva("rec") && RECORDES.has(a)) { motor.nota({ midi: 98, dur: 1.2, timbre: "sino", ganho: 0.1, quando: t }); motor.vibrar(60); }
    $("y-ano").textContent = a;
    $("y-valores").textContent = valoresTexto(a);
    desenhar(a);
    if (a % 10 === 0 || i === 0) anunciar(`${a}. ${valoresTexto(a)}`);
  }

  const seq = new Sequenciador({
    passos: anos, intervalo, aoPasso: passo,
    aoFim: () => { motor.pararDrone("co2"); atualizarBotoes(); anunciar("Fim da sinfonia."); },
  });

  function preparar() {
    const [a, b] = periodo();
    anos = [];
    for (let x = a; x <= b; x++) anos.push(x);
    seq.passos = anos;
    mudancas();
    desenhar();
  }

  $("y-tocar").addEventListener("click", () => {
    if (seq.tocando) { seq.pausar(); motor.pararDrone("co2"); anunciar("Pausado."); }
    else { motor.iniciar(); if (seq.i >= anos.length) seq.reiniciar(); seq.tocar(); }
    atualizarBotoes();
  });
  $("y-reiniciar").addEventListener("click", () => { seq.reiniciar(); motor.pararDrone("co2"); desenhar(); atualizarBotoes(); anunciar("Sinfonia reiniciada."); });
  for (const id of ["y-ini", "y-fim"]) $(id).addEventListener("change", () => { seq.reiniciar(); motor.pararDrone("co2"); preparar(); atualizarBotoes(); });
  for (const id of ["y-c-temp", "y-c-co2", "y-c-gelo", "y-c-rec"]) $(id).addEventListener("change", () => { mudancas(); desenhar(seq.passos[seq.i - 1] ?? null); });
  preparar();
  return { seq, redesenhar: () => desenhar(seq.passos[seq.i - 1] ?? null) };
})();

function atualizarBotoes() {
  $("s-tocar").textContent = sonificador.seq.tocando ? "❚❚ Pausar" : "▶ Tocar";
  $("s-tocar").setAttribute("aria-pressed", String(sonificador.seq.tocando));
  $("y-tocar").textContent = sinfonia.seq.tocando ? "❚❚ Pausar" : "▶ Tocar";
  $("y-tocar").setAttribute("aria-pressed", String(sinfonia.seq.tocando));
}

// ================= Terra pelo Som (explorador acessível) =================
const explorador = (() => {
  const el = $("e-explorador");
  let chave = "temperatura";
  let lista = pares(SERIES[chave]);
  let i = 0;

  const referencia = (k) => (k === "temperatura" || k === "quadro" ? { v: 0, txt: "média de 1951–1980 (anomalia zero)" }
    : { v: estatisticas(SERIES[k], 1981, 2010).media, txt: "média de 1981–2010" });

  function atual(falar = true, tocar = true) {
    const [a, v] = lista[i];
    const midi = midiDe(chave, v);
    const texto = `${a}: ${fmt(chave, v)}`;
    el.setAttribute("aria-valuemin", lista[0][0]);
    el.setAttribute("aria-valuemax", lista[lista.length - 1][0]);
    el.setAttribute("aria-valuenow", a);
    el.setAttribute("aria-valuetext", texto);
    el.setAttribute("aria-label", `Explorador: ${META[chave].nome}`);
    $("e-atual").textContent = `${texto} — nota ${nomeNota(midi)}${RECORDES.has(a) && chave === "temperatura" ? " — recorde de calor" : ""}`;
    linhas($("e-grafico"), {
      anos: [lista[0][0], lista[lista.length - 1][0]], cursor: a, zero: chave === "temperatura" || chave === "quadro" ? 0 : null,
      camadas: [{ pontos: lista, cor: CORES[chave], faixa: faixaGrafico(), eixo: "esq", fmt: (x) => formatar(x, CASAS[chave] > 1 ? 1 : 0) }],
    });
    if (tocar) motor.nota({ midi, dur: 0.35, timbre: "triangle", ganho: 0.24 });
    if (falar) motor.falar(texto.replace("°C", "graus"));
  }

  function faixaGrafico() {
    const vs = lista.map((p) => p[1]);
    const mn = Math.min(...vs), mx = Math.max(...vs), m = (mx - mn) * 0.08;
    return [mn - m, mx + m];
  }

  function trocar(k) {
    chave = k;
    lista = pares(SERIES[k]);
    i = 0;
    $("e-resumo").textContent = `${META[k].nome} (${META[k].unidade}), ${lista[0][0]}–${lista[lista.length - 1][0]}. Fonte: ${META[k].fonte}.`;
    atual(false, false);
  }

  function tendencia() {
    const e = estatisticas(SERIES[chave], lista[0][0], lista[lista.length - 1][0]);
    const txt = descreverTendencia(e, META[chave], CASAS[chave]);
    $("e-resumo").textContent = txt;
    anunciar(txt); motor.falar(txt.replace(/°C/g, "graus"));
  }

  function extremos() {
    const e = estatisticas(SERIES[chave], lista[0][0], lista[lista.length - 1][0]);
    const txt = `Máximo: ${fmt(chave, e.max.valor)} em ${e.max.ano}. Mínimo: ${fmt(chave, e.min.valor)} em ${e.min.ano}.`;
    $("e-resumo").textContent = txt;
    anunciar(txt); motor.falar(txt.replace(/°C/g, "graus"));
    const t = motor.agora();
    motor.nota({ midi: midiDe(chave, e.min.valor), dur: 0.5, quando: t });
    motor.nota({ midi: midiDe(chave, e.max.valor), dur: 0.5, quando: t + 0.6 });
  }

  function tomReferencia() {
    const r = referencia(chave);
    const txt = `Tom de referência: ${fmt(chave, r.v)}, ${r.txt}.`;
    motor.nota({ midi: midiDe(chave, r.v), dur: 1.2, timbre: "sine", ganho: 0.25 });
    $("e-resumo").textContent = txt;
    anunciar(txt);
    motor.falar(txt.replace(/°C/g, "graus"), { interromper: true });
  }

  async function serieInteira() {
    anunciar(`Tocando ${META[chave].nome}, de ${lista[0][0]} a ${lista[lista.length - 1][0]}.`);
    const passo = Math.max(60, Math.min(intervalo(), 9000 / lista.length));
    const ok = await tocarTrecho(chave, -Infinity, Infinity, {
      passo,
      aoPasso: (a) => { i = lista.findIndex((p) => p[0] === a); atual(false, false); },
    });
    if (ok) tendencia();
  }

  el.addEventListener("keydown", (e) => {
    const n = lista.length;
    const mapa = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
    if (e.key in mapa) { e.preventDefault(); geracao++; i = clamp(i + mapa[e.key], 0, n - 1); atual(); }
    else if (e.key === "Home") { e.preventDefault(); i = 0; atual(); }
    else if (e.key === "End") { e.preventDefault(); i = n - 1; atual(); }
    else if (e.key === " ") { e.preventDefault(); serieInteira(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const [a, v] = lista[i];
      const ant = lista[i - 1];
      const r = referencia(chave);
      const txt = `${a}: ${fmt(chave, v)}. ${ant ? `Em relação a ${ant[0]}: ${formatar(v - ant[1], CASAS[chave], META[chave].unidade, true)}.` : ""} ` +
        `Em relação à ${r.txt}: ${formatar(v - r.v, CASAS[chave], META[chave].unidade, true)}.`;
      anunciar(txt); motor.falar(txt.replace(/°C/g, "graus"));
    }
    else if (e.key.toLowerCase() === "t") { e.preventDefault(); tendencia(); }
    else if (e.key.toLowerCase() === "m") { e.preventDefault(); extremos(); }
    else if (e.key.toLowerCase() === "r") { e.preventDefault(); tomReferencia(); }
  });
  $("e-grafico").addEventListener("click", (ev) => {
    const r = ev.target.getBoundingClientRect();
    const f = clamp((ev.clientX - r.left - 50) / (r.width - 116), 0, 1);
    i = Math.round(f * (lista.length - 1));
    el.focus();
    atual();
  });
  $("e-serie").addEventListener("change", (e) => { geracao++; trocar(e.target.value); anunciar(`Série: ${META[chave].nome}.`); });
  $("e-tocar").addEventListener("click", serieInteira);
  $("e-tendencia").addEventListener("click", tendencia);
  $("e-extremos").addEventListener("click", extremos);
  $("e-ref").addEventListener("click", tomReferencia);

  // Comparação de períodos
  $("c-ouvir").addEventListener("click", async () => {
    const A = [Number($("c-a1").value), Number($("c-a2").value)].sort((x, y) => x - y);
    const B = [Number($("c-b1").value), Number($("c-b2").value)].sort((x, y) => x - y);
    const c = compararPeriodos(SERIES[chave], A, B);
    if (!c) { $("c-resultado").textContent = `Sem dados de ${minuscula(META[chave].nome)} em um dos períodos (${lista[0][0]}–${lista[lista.length - 1][0]}).`; return; }
    const passo = Math.max(90, Math.min(intervalo(), 6000 / Math.max(c.a.n, c.b.n)));
    motor.falar(`Período A, ${A[0]} a ${A[1]}.`);
    await new Promise((r) => setTimeout(r, 1600));
    if (!(await tocarTrecho(chave, A[0], A[1], { passo, timbre: "triangle" }))) return;
    motor.falar(`Período B, ${B[0]} a ${B[1]}.`);
    await new Promise((r) => setTimeout(r, 1600));
    if (!(await tocarTrecho(chave, B[0], B[1], { passo, timbre: "square" }))) return;
    const txt = `Média do período A (${A[0]}–${A[1]}): ${fmt(chave, c.a.media)}. Média do período B (${B[0]}–${B[1]}): ${fmt(chave, c.b.media)}. ` +
      `Diferença B − A: ${formatar(c.diferenca, CASAS[chave], META[chave].unidade, true)}. ` +
      `Tendência: A ${formatar(c.a.porDecada, CASAS[chave], "", true)} e B ${formatar(c.b.porDecada, CASAS[chave], "", true)} ${META[chave].unidade} por década.`;
    $("c-resultado").textContent = txt;
    motor.falar(txt.replace(/°C/g, "graus"));
  });

  trocar("temperatura");
  return { redesenhar: () => atual(false, false) };
})();

// ================= Aprender =================
(() => {
  const aleatorio = rng(Date.now() % 100000);
  let pergunta = null, acertos = 0, total = 0;
  const opcoes = $("q-opcoes");
  const ROTULOS = { subindo: "Subindo", descendo: "Descendo", estavel: "Estável", A: "Trecho A", B: "Trecho B" };

  $("q-nova").addEventListener("click", () => {
    pergunta = gerarPergunta(SERIES, aleatorio);
    const nome = minuscula(META[pergunta.chave].nome);
    $("q-pergunta").textContent = pergunta.tipo === "tendencia"
      ? `Ouça 15 anos de ${nome}. A variável está subindo, descendo ou estável?`
      : "Ouça dois trechos de 10 anos da temperatura global. Qual deles foi mais quente?";
    opcoes.innerHTML = '<legend class="vh">Respostas</legend>';
    const valores = pergunta.tipo === "tendencia" ? ["subindo", "descendo", "estavel"] : ["A", "B"];
    for (const v of valores) {
      const l = document.createElement("label");
      l.innerHTML = `<input type="radio" name="q" value="${v}"> ${ROTULOS[v]}`;
      opcoes.appendChild(l);
    }
    opcoes.disabled = false;
    $("q-ouvir").disabled = false;
    $("q-feedback").textContent = "";
    $("q-ouvir").focus();
  });

  $("q-ouvir").addEventListener("click", async () => {
    if (!pergunta) return;
    const passo = 380;
    if (pergunta.tipo === "tendencia") await tocarTrecho(pergunta.chave, pergunta.inicio, pergunta.fim, { passo });
    else {
      motor.falar("Trecho A");
      await new Promise((r) => setTimeout(r, 1000));
      if (!(await tocarTrecho("temperatura", ...pergunta.a, { passo }))) return;
      motor.falar("Trecho B");
      await new Promise((r) => setTimeout(r, 1000));
      await tocarTrecho("temperatura", ...pergunta.b, { passo, timbre: "square" });
    }
  });

  opcoes.addEventListener("change", (e) => {
    if (!pergunta) return;
    total++;
    const certo = e.target.value === pergunta.resposta;
    if (certo) acertos++;
    const periodo = pergunta.tipo === "tendencia" ? `${pergunta.inicio}–${pergunta.fim}` : `A = ${pergunta.a.join("–")}, B = ${pergunta.b.join("–")}`;
    let explicacao;
    if (pergunta.tipo === "tendencia") {
      const e2 = estatisticas(SERIES[pergunta.chave], pergunta.inicio, pergunta.fim);
      explicacao = `Tendência de ${formatar(e2.porDecada, CASAS[pergunta.chave], META[pergunta.chave].unidade, true)} por década (limiar para “estável”: ±${formatar(REGRAS[pergunta.chave].limiarTendencia, 2, META[pergunta.chave].unidade)} no trecho).`;
    } else {
      const c = compararPeriodos(SERIES.temperatura, pergunta.a, pergunta.b);
      explicacao = `Médias: A ${fmt("temperatura", c.a.media)}, B ${fmt("temperatura", c.b.media)}.`;
    }
    const fb = $("q-feedback");
    fb.className = certo ? "certo" : "errado";
    fb.textContent = `${certo ? "Correto!" : `Não foi dessa vez: a resposta é “${ROTULOS[pergunta.resposta]}”.`} Período: ${periodo}. ${explicacao}`;
    $("q-placar").textContent = `Acertos: ${acertos} de ${total}`;
    opcoes.disabled = true;
    motor.nota({ midi: certo ? 84 : 52, dur: 0.4, timbre: certo ? "sino" : "square", ganho: 0.12 });
    pergunta = null;
  });

  $("x-ouvir").addEventListener("click", () => {
    const faixa = { estreita: [60, 72], padrao: [50, 86], larga: [43, 91] }[$("x-faixa").value];
    const notas = $("x-sentido").value === "invertido" ? [faixa[1], faixa[0]] : faixa;
    tocarTrecho("temperatura", 1970, 2025, {
      passo: 160,
      notaDe: (v) => valorParaMidi(v, REGRAS.temperatura.faixa, notas, $("x-escala").value),
    });
  });
})();

// ================= Método =================
function montarMetodo() {
  const fontes = $("m-fontes");
  const itens = [
    ...["temperatura", "co2", "gelo"].map((k) => [META[k].fonte, `${META[k].nome} (${META[k].unidade}), ${META[k].base}`, META[k].url]),
    [`${Q.visualizacao.estudio}, visualização ${Q.visualizacao.id}`, `“${Q.visualizacao.titulo}” — vídeo HD sem suavização, 146 quadros-chave`, Q.visualizacao.url],
  ];
  for (const [f, d, u] of itens) {
    const li = document.createElement("li");
    li.innerHTML = `<strong></strong> — <span></span> (<a target="_blank" rel="noopener">arquivo</a>)`;
    li.querySelector("strong").textContent = f;
    li.querySelector("span").textContent = d;
    li.querySelector("a").href = u;
    fontes.appendChild(li);
  }
  const li = document.createElement("li");
  li.textContent = `Dados baixados em ${D.geradoEm} pelo pipeline Python (pipeline/baixar_series.py e pipeline/extrair_quadros.py).`;
  fontes.appendChild(li);

  const regras = [
    ["Anomalia global (série ou mapa)", "Altura da melodia", `${formatar(REGRAS.temperatura.faixa[0], 1, "°C", true)} → ${nomeNota(REGRAS.temperatura.notas[0])}; ${formatar(REGRAS.temperatura.faixa[1], 1, "°C", true)} → ${nomeNota(REGRAS.temperatura.notas[1])} (linear)`],
    ["Área do mapa ≥ +0,5 °C", "Brilho (filtro passa-baixa)", "0% → 400 Hz; 100% → 7400 Hz"],
    ["Área sem dados no mapa", "Volume do chiado", "volume = min(1, 4 × fração sem dados)"],
    ["Faixas Norte / Trópicos / Sul", "Três vozes em estéreo", "Sul à esquerda, Trópicos no centro, Norte à direita (1 oitava abaixo)"],
    ["Ponto do mapa (cursor)", "Altura do tom local", `−4 °C → ${nomeNota(REGRAS.local.notas[0])}; +4 °C → ${nomeNota(REGRAS.local.notas[1])}`],
    ["CO₂ (ppm)", "Altura, volume e brilho do zumbido", `${REGRAS.co2.faixa[0]} ppm → ${nomeNota(REGRAS.co2.notas[0])}; ${REGRAS.co2.faixa[1]} ppm → ${nomeNota(REGRAS.co2.notas[1])}`],
    ["Gelo do Ártico (mi km²)", "Altura do dedilhado", `${formatar(REGRAS.gelo.faixa[0], 1)} → ${nomeNota(REGRAS.gelo.notas[0])}; ${formatar(REGRAS.gelo.faixa[1], 1)} → ${nomeNota(REGRAS.gelo.notas[1])}`],
    ["Novo recorde de calor", "Sino FM + vibração", "Ano com valor maior que todos os anteriores desde 1880"],
    ["Tempo", "Um passo por ano", "0,2 a 1,2 s por ano (ajustável)"],
  ];
  const tb = $("m-regras");
  for (const r of regras) {
    const tr = document.createElement("tr");
    r.forEach((c, i) => { const td = document.createElement(i === 0 ? "th" : "td"); if (i === 0) td.scope = "row"; td.textContent = c; tr.appendChild(td); });
    tb.appendChild(tr);
  }
  desenharValidacao();
}

function desenharValidacao() {
  const anos = Object.keys(Q.anos).map(Number);
  const xs = anos.map((a) => SERIES.temperatura[a]);
  const ys = anos.map((a) => Q.anos[a].global);
  const reg = regressao(xs, ys);
  const r = correlacao(xs, ys);
  const vies = ys.reduce((s, y, i) => s + Math.abs(y - xs[i]), 0) / ys.length;
  dispersao($("m-dispersao"), {
    pontos: anos.map((a, i) => [xs[i], ys[i], a < 1950 ? "#5ec8ff" : a < 2000 ? "#ffd166" : "#ff8a4c"]),
    faixaX: [-0.6, 1.6], faixaY: [-0.6, 1.8], rotuloX: "GISTEMP oficial (°C)", rotuloY: "Média lida no mapa (°C)",
    reta: { a: reg.inclinacao, b: reg.intercepto },
  });
  $("m-validacao").textContent =
    `Para os ${anos.length} anos (1880–2025), a correlação entre a média lida nos pixels do mapa e a tabela oficial GISTEMP é r = ${formatar(r, 3)}. ` +
    `A reta ajustada (amarela) tem inclinação ${formatar(reg.inclinacao, 2)}: o mapa mostra um aquecimento cerca de ${Math.round((reg.inclinacao - 1) * 100)}% maior que a tabela ` +
    `(diferença absoluta média de ${formatar(vies, 2, "°C")}). Hipóteses a verificar: compressão de cores do vídeo, paleta saturada em ±4 °C e diferenças entre o campo do mapa e a média oficial. ` +
    `Por isso a sonificação preserva tendências e ordem dos anos, e os valores oficiais são sempre mostrados ao lado. Pontos azuis: antes de 1950; amarelos: 1950–1999; laranja: 2000 em diante.`;
}

// ================= Demonstração rápida =================
$("demo-rapida").addEventListener("click", async () => {
  motor.iniciar();
  const intro = "146 anos de temperatura global, um ano a cada nota. Quanto mais aguda, mais quente.";
  anunciar(intro); motor.falar(intro);
  await new Promise((r) => setTimeout(r, 4200));
  const ok = await tocarTrecho("temperatura", 1880, 2025, {
    passo: 105,
    aoPasso: (a) => { if (RECORDES.has(a) && a > 1990) motor.nota({ midi: 98, dur: 0.8, timbre: "sino", ganho: 0.08 }); },
  });
  if (ok) {
    const e = estatisticas(SERIES.temperatura, 1880, 2025);
    const fim = `Fim. O ano mais quente foi ${e.max.ano}, com ${formatar(e.max.valor, 2, "graus", true)} em relação a 1951 a 1980.`;
    anunciar(fim); motor.falar(fim);
  }
});

function redesenharTudo() {
  if (!$("sonificador").hidden) sonificador.redesenhar();
  if (!$("sinfonia").hidden) sinfonia.redesenhar();
  if (!$("explorar").hidden) explorador.redesenhar();
  if (!$("metodo").hidden) desenharValidacao();
}
window.addEventListener("resize", () => requestAnimationFrame(redesenharTudo));

montarMetodo();
sonificador.mostrar(1880);
const inicial = location.hash.slice(1);
abrirAba(abas.some((t) => t.getAttribute("aria-controls") === inicial) ? inicial : "inicio");
atualizarBotoes();
