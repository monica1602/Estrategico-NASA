// Gráficos em canvas (decorativos: as mesmas informações estão em texto e tabela).
const COR_EIXO = "#9fb3c8";

export function preparar(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const c = canvas.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}

// camadas: [{ pontos: [[ano, valor]...], cor, faixa:[min,max], rotulo, eixo: 'esq'|'dir'|null }]
export function linhas(canvas, { camadas, anos, cursor = null, destaques = [], zero = null, periodos = [] }) {
  const { c, w, h } = preparar(canvas);
  const m = { e: 50, d: 66, t: 14, b: 26 };
  const X = (a) => m.e + ((a - anos[0]) / (anos[1] - anos[0])) * (w - m.e - m.d);
  c.font = "12px system-ui, sans-serif";
  for (const p of periodos) {
    c.fillStyle = p.cor;
    c.fillRect(X(p.a[0]), m.t, X(p.a[1]) - X(p.a[0]), h - m.t - m.b);
    c.fillStyle = "#fff";
    c.fillText(p.rotulo, X(p.a[0]) + 4, m.t + 14);
  }
  c.strokeStyle = "#33475b"; c.fillStyle = COR_EIXO; c.lineWidth = 1;
  const passo = anos[1] - anos[0] > 60 ? 20 : anos[1] - anos[0] > 25 ? 10 : 5;
  for (let a = Math.ceil(anos[0] / passo) * passo; a <= anos[1]; a += passo) {
    c.beginPath(); c.moveTo(X(a), m.t); c.lineTo(X(a), h - m.b); c.stroke();
    c.fillText(String(a), X(a) - 14, h - 8);
  }
  camadas.forEach((cam) => {
    const Y = (v) => h - m.b - ((v - cam.faixa[0]) / (cam.faixa[1] - cam.faixa[0])) * (h - m.t - m.b);
    if (cam.eixo) {
      c.fillStyle = cam.cor;
      const x = cam.eixo === "esq" ? 4 : w - m.d + 4;
      c.fillText(cam.fmt(cam.faixa[1]), x, m.t + 10);
      c.fillText(cam.fmt(cam.faixa[0]), x, h - m.b);
    }
    if (zero !== null && cam.eixo === "esq") {
      c.setLineDash([4, 4]); c.strokeStyle = "#7a8a99";
      c.beginPath(); c.moveTo(m.e, Y(zero)); c.lineTo(w - m.d, Y(zero)); c.stroke(); c.setLineDash([]);
    }
    c.strokeStyle = cam.cor; c.lineWidth = 2; c.beginPath();
    let primeiro = true;
    for (const [a, v] of cam.pontos) {
      if (a < anos[0] || a > anos[1]) continue;
      if (primeiro) c.moveTo(X(a), Y(v)); else c.lineTo(X(a), Y(v));
      primeiro = false;
    }
    c.stroke();
    for (const a of destaques) {
      const p = cam.pontos.find((q) => q[0] === a);
      if (p && cam.marcarDestaques) { c.fillStyle = "#ffd166"; c.beginPath(); c.arc(X(a), Y(p[1]), 3, 0, 7); c.fill(); }
    }
    if (cursor !== null) {
      const p = cam.pontos.find((q) => q[0] === cursor);
      if (p) { c.fillStyle = cam.cor; c.beginPath(); c.arc(X(cursor), Y(p[1]), 6, 0, 7); c.fill(); }
    }
  });
  if (cursor !== null) {
    c.strokeStyle = "#ffffff"; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(X(cursor), m.t); c.lineTo(X(cursor), h - m.b); c.stroke();
  }
}

export function dispersao(canvas, { pontos, faixaX, faixaY, rotuloX, rotuloY, reta }) {
  const { c, w, h } = preparar(canvas);
  const m = { e: 50, d: 14, t: 14, b: 36 };
  const X = (v) => m.e + ((v - faixaX[0]) / (faixaX[1] - faixaX[0])) * (w - m.e - m.d);
  const Y = (v) => h - m.b - ((v - faixaY[0]) / (faixaY[1] - faixaY[0])) * (h - m.t - m.b);
  c.font = "12px system-ui, sans-serif"; c.fillStyle = COR_EIXO; c.strokeStyle = "#33475b";
  for (let v = Math.ceil(faixaX[0] * 2) / 2; v <= faixaX[1]; v += 0.5) {
    c.beginPath(); c.moveTo(X(v), m.t); c.lineTo(X(v), h - m.b); c.stroke(); c.fillText(v.toFixed(1), X(v) - 10, h - m.b + 14);
  }
  for (let v = Math.ceil(faixaY[0] * 2) / 2; v <= faixaY[1]; v += 0.5) {
    c.beginPath(); c.moveTo(m.e, Y(v)); c.lineTo(w - m.d, Y(v)); c.stroke(); c.fillText(v.toFixed(1), 8, Y(v) + 4);
  }
  c.fillText(rotuloX, w / 2 - 80, h - 4);
  c.save(); c.translate(12, h / 2 + 60); c.rotate(-Math.PI / 2); c.fillText(rotuloY, 0, 0); c.restore();
  c.setLineDash([5, 4]); c.strokeStyle = "#7a8a99";
  c.beginPath(); c.moveTo(X(faixaX[0]), Y(faixaX[0])); c.lineTo(X(faixaX[1]), Y(faixaX[1])); c.stroke(); c.setLineDash([]);
  if (reta) {
    c.strokeStyle = "#ffd166"; c.lineWidth = 2;
    c.beginPath(); c.moveTo(X(faixaX[0]), Y(reta.a * faixaX[0] + reta.b)); c.lineTo(X(faixaX[1]), Y(reta.a * faixaX[1] + reta.b)); c.stroke();
  }
  for (const [x, y, cor] of pontos) { c.fillStyle = cor; c.beginPath(); c.arc(X(x), Y(y), 3, 0, 7); c.fill(); }
}
