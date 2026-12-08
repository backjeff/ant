export interface FitnessPoint {
  readonly generation: number;
  readonly bestFitness: number;
  readonly avgFitness: number;
}

/**
 * Renders a crisp inline SVG sparkline of best and average colony fitness over generations.
 */
export function renderFitnessChart(
  container: HTMLElement,
  history: readonly FitnessPoint[],
): void {
  if (history.length === 0) {
    container.innerHTML =
      '<div class="chart-empty">Clique em <strong>Evoluir</strong> para treinar colônias neurais em segundo plano (Web Worker).</div>';
    return;
  }

  const w = 284;
  const h = 112;
  const padL = 8;
  const padR = 8;
  const padT = 10;
  const padB = 18;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  let maxVal = 10;
  for (let i = 0; i < history.length; i++) {
    if (history[i].bestFitness > maxVal) maxVal = history[i].bestFitness;
  }

  const xOf = (idx: number): number =>
    history.length === 1
      ? padL + plotW * 0.5
      : padL + (idx / (history.length - 1)) * plotW;

  const yOf = (val: number): number => padT + plotH - (val / maxVal) * plotH;

  const bestPts = history.map((pt, i) => `${xOf(i).toFixed(1)},${yOf(pt.bestFitness).toFixed(1)}`).join(' ');
  const avgPts = history.map((pt, i) => `${xOf(i).toFixed(1)},${yOf(pt.avgFitness).toFixed(1)}`).join(' ');

  const last = history[history.length - 1];
  const lastX = xOf(history.length - 1).toFixed(1);
  const lastY = yOf(last.bestFitness).toFixed(1);

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="evo-svg" role="img" aria-label="Evolução do fitness por geração">
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="rgba(255,245,230,0.12)" stroke-width="1" />
      <line x1="${padL}" y1="${padT + plotH * 0.5}" x2="${w - padR}" y2="${padT + plotH * 0.5}" stroke="rgba(255,245,230,0.06)" stroke-width="1" stroke-dasharray="3 3" />
      ${
        history.length > 1
          ? `<polyline fill="none" stroke="rgba(71, 181, 230, 0.55)" stroke-width="1.4" points="${avgPts}" />
             <polyline fill="none" stroke="#df9a3b" stroke-width="2" points="${bestPts}" />`
          : ''
      }
      <circle cx="${lastX}" cy="${lastY}" r="3.2" fill="#df9a3b" />
      <text x="${padL}" y="${h - 4}" fill="#787066" font-size="9.5" font-family="monospace">Gen 1</text>
      <text x="${w - padR}" y="${h - 4}" fill="#a99f91" font-size="9.5" font-family="monospace" text-anchor="end">Gen ${last.generation} · Max ${Math.round(maxVal)}</text>
    </svg>
  `;
}
