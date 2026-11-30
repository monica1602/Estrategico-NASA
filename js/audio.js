// Motor de áudio (Web Audio API). Só é iniciado após um gesto do usuário (sem autoplay).
import { midiParaHz, clamp } from "./sonificacao.js";

export class MotorSom {
  constructor() {
    this.ctx = null;
    this.volume = 0.6;
    this.transposicao = 0; // semitons (ajuste de sensibilidade auditiva)
    this.limiteAgudo = 96; // nota MIDI máxima permitida
    this.vozes = new Set();
    this.drones = new Map();
    this.falaAtiva = true;
    this.velocidadeFala = 1.1;
  }

  iniciar() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.mestre = this.ctx.createGain();
      this.mestre.gain.value = this.volume;
      // limitador para manter o volume seguro e sem distorção
      this.limitador = this.ctx.createDynamicsCompressor();
      this.limitador.threshold.value = -14;
      this.limitador.knee.value = 6;
      this.limitador.ratio.value = 12;
      this.limitador.attack.value = 0.003;
      this.limitador.release.value = 0.2;
      this.mestre.connect(this.limitador).connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }

  definirVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.mestre) this.mestre.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  hz(midi) {
    return midiParaHz(Math.min(this.limiteAgudo, midi + this.transposicao));
  }

  agora() {
    return this.iniciar().currentTime + 0.02;
  }

  panner(pan) {
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return this.ctx.createGain();
  }

  registrar(nodo, fim) {
    this.vozes.add(nodo);
    nodo.onended = () => this.vozes.delete(nodo);
    nodo.stop(fim);
  }

  // Nota com envelope ADSR simples. timbre: sine | triangle | square | sawtooth | sino | pluck
  nota({ midi, dur = 0.4, timbre = "triangle", ganho = 0.25, pan = 0, brilho = 1, quando }) {
    const ctx = this.iniciar();
    const t = quando ?? this.agora();
    const saida = this.panner(pan);
    saida.connect(this.mestre);
    const env = ctx.createGain();
    const filtro = ctx.createBiquadFilter();
    filtro.type = "lowpass";
    filtro.frequency.value = 400 + 7000 * clamp(brilho, 0, 1);
    env.connect(filtro).connect(saida);
    const f = this.hz(midi);
    const ataque = timbre === "pluck" || timbre === "sino" ? 0.005 : 0.03;
    const sustain = timbre === "pluck" ? 0.0001 : ganho * 0.7;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(ganho, t + ataque);
    env.gain.exponentialRampToValueAtTime(Math.max(sustain, 0.0001), t + dur * 0.6);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (timbre === "sino") {
      // síntese FM: portadora + moduladora em razão não inteira
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      mod.frequency.value = f * 3.5;
      modG.gain.setValueAtTime(f * 2, t);
      modG.gain.exponentialRampToValueAtTime(1, t + dur);
      const car = ctx.createOscillator();
      car.frequency.value = f;
      mod.connect(modG).connect(car.frequency);
      car.connect(env);
      mod.start(t); car.start(t);
      this.registrar(mod, t + dur + 0.05);
      this.registrar(car, t + dur + 0.05);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = timbre === "pluck" ? "sawtooth" : timbre;
    osc.frequency.value = f;
    if (timbre === "pluck") filtro.frequency.setValueAtTime(5000 * clamp(brilho, 0.2, 1), t), filtro.frequency.exponentialRampToValueAtTime(300, t + dur);
    osc.connect(env);
    osc.start(t);
    this.registrar(osc, t + dur + 0.05);
  }

  // Ruído (chiado) proporcional à incerteza / falta de dados.
  ruido({ nivel, dur, quando }) {
    if (nivel <= 0.001) return;
    const ctx = this.iniciar();
    const t = quando ?? this.agora();
    const n = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = b * 6; }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.25 * nivel, t + 0.03);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    src.connect(g).connect(this.mestre);
    src.start(t);
    this.registrar(src, t + dur);
  }

  // Camada contínua (drone) cujos parâmetros mudam suavemente.
  drone(id, { midi, ganho, brilho = 0.5, timbre = "sawtooth", pan = 0 }) {
    const ctx = this.iniciar();
    let d = this.drones.get(id);
    if (!d) {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc.type = osc2.type = timbre;
      osc2.detune.value = 7;
      const filtro = ctx.createBiquadFilter();
      filtro.type = "lowpass";
      const g = ctx.createGain();
      g.gain.value = 0.0001;
      const p = this.panner(pan);
      osc.connect(filtro); osc2.connect(filtro);
      filtro.connect(g).connect(p).connect(this.mestre);
      osc.start(); osc2.start();
      d = { osc, osc2, filtro, g };
      this.drones.set(id, d);
    }
    const t = ctx.currentTime;
    const f = this.hz(midi);
    d.osc.frequency.setTargetAtTime(f, t, 0.08);
    d.osc2.frequency.setTargetAtTime(f, t, 0.08);
    d.filtro.frequency.setTargetAtTime(150 + 2500 * clamp(brilho, 0, 1), t, 0.1);
    d.g.gain.setTargetAtTime(Math.max(0.0001, ganho), t, 0.1);
  }

  pararDrone(id) {
    const d = this.drones.get(id);
    if (!d || !this.ctx) return;
    const t = this.ctx.currentTime;
    d.g.gain.setTargetAtTime(0.0001, t, 0.05);
    d.osc.stop(t + 0.3); d.osc2.stop(t + 0.3);
    this.drones.delete(id);
  }

  pararTudo() {
    for (const id of [...this.drones.keys()]) this.pararDrone(id);
    for (const v of this.vozes) { try { v.stop(); } catch { /* já parado */ } }
    this.vozes.clear();
    this.calar();
  }

  falar(texto, { interromper = true } = {}) {
    if (!this.falaAtiva || !("speechSynthesis" in window)) return;
    if (interromper) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = "pt-BR";
    u.rate = this.velocidadeFala;
    const voz = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith("pt"));
    if (voz) u.voice = voz;
    speechSynthesis.speak(u);
  }

  calar() {
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  }

  vibrar(ms) {
    if (navigator.vibrate) navigator.vibrate(ms);
  }
}

// Sequenciador: avança passo a passo, sincronizando áudio e visual no mesmo callback.
export class Sequenciador {
  constructor({ passos, aoPasso, aoFim, intervalo = () => 500 }) {
    this.passos = passos;
    this.aoPasso = aoPasso;
    this.aoFim = aoFim;
    this.intervalo = intervalo;
    this.i = 0;
    this.timer = null;
  }
  get tocando() { return this.timer !== null; }
  tocar() {
    if (this.tocando) return;
    if (this.i >= this.passos.length) this.i = 0;
    this.agendar(0);
  }
  agendar(atraso) {
    this.timer = setTimeout(async () => {
      if (this.i >= this.passos.length) { this.timer = null; this.aoFim?.(); return; }
      const dur = this.intervalo();
      await this.aoPasso(this.passos[this.i], this.i, dur / 1000);
      this.i++;
      if (this.timer !== null) this.agendar(dur);
    }, atraso);
  }
  pausar() { clearTimeout(this.timer); this.timer = null; }
  reiniciar() { this.pausar(); this.i = 0; }
  irPara(i) { this.i = Math.max(0, Math.min(this.passos.length - 1, i)); }
}
