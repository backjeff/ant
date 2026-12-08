import type { AntAgent, AntBehaviorState, AntennaReading, CargoKind } from '../sim/types.ts';

const STATE_LABELS: Record<AntBehaviorState, string> = {
  exploring: 'Explorando',
  following_food: 'Seguindo Trilha',
  returning_home: 'Levando Comida',
  digging: 'Escavando',
  carrying_dirt: 'Levando Terra',
  cleaning: 'Limpando',
  resting: 'Descansando',
  alarmed: 'Em Alarme',
};

const CARGO_LABELS: Record<CargoKind, string> = {
  none: 'Vazia',
  food: 'Comida',
  dirt: 'Terra',
  debris: 'Detrito',
};

function pct(value: number): string {
  const clamped = Math.max(0, Math.min(1, value));
  return `${Math.round(clamped * 100)}%`;
}

function renderAntennaCard(title: string, reading: AntennaReading): string {
  let flag = '';
  if (reading.isDirt) {
    flag = '<span class="tactile-flag accent-dirt">Terra</span>';
  } else if (reading.blocked) {
    flag = '<span class="tactile-flag accent-alarm">Rocha</span>';
  } else if (reading.hasFood) {
    flag = '<span class="tactile-flag accent-green">Comida</span>';
  } else if (reading.isNest) {
    flag = '<span class="tactile-flag accent-amber">Ninho</span>';
  } else if (reading.hasDebris) {
    flag = '<span class="tactile-flag">Pilha</span>';
  }

  return `
    <div class="antenna-col">
      <div class="antenna-title">
        <span>${title}</span>
        ${flag}
      </div>
      <div class="bar-row" title="Feromônio CASA">
        <span class="bar-label">C</span>
        <div class="bar-track"><div class="bar-fill bar-home" style="width:${pct(reading.home)}"></div></div>
      </div>
      <div class="bar-row" title="Feromônio COMIDA">
        <span class="bar-label">F</span>
        <div class="bar-track"><div class="bar-fill bar-food" style="width:${pct(reading.food)}"></div></div>
      </div>
      <div class="bar-row" title="Feromônio ESCAVAÇÃO">
        <span class="bar-label">E</span>
        <div class="bar-track"><div class="bar-fill bar-dig" style="width:${pct(reading.dig)}"></div></div>
      </div>
      <div class="bar-row" title="Feromônio ALARME">
        <span class="bar-label">A</span>
        <div class="bar-track"><div class="bar-fill bar-alarm" style="width:${pct(reading.alarm)}"></div></div>
      </div>
    </div>
  `;
}

/**
 * Renders the live local sensory view of a single selected ant (v0.2).
 */
export function renderAntInspector(container: HTMLElement, ant: AntAgent | null): void {
  if (!ant || !ant.lastSensor || !ant.lastAction) {
    container.innerHTML = `
      <p class="inspector-empty">
        Clique em qualquer formiga no terreno para visualizar em tempo real exatamente o que
        suas 3 antenas e sensores táteis captam — sem acesso ao estado global.
      </p>
    `;
    return;
  }

  const { antennae, contact, internal, underfoot } = ant.lastSensor;
  const action = ant.lastAction;
  const emitLabel =
    action.emitChannel === 'food'
      ? `FOOD (${action.emitAmount.toFixed(2)})`
      : action.emitChannel === 'home'
        ? `HOME (${action.emitAmount.toFixed(2)})`
        : action.emitChannel === 'dig'
          ? `DIG (${action.emitAmount.toFixed(2)})`
          : action.emitChannel === 'alarm'
            ? `ALARM (${action.emitAmount.toFixed(2)})`
            : 'Nenhum';

  const contactText = contact.touchedAnt
    ? contact.otherCarryingFood
      ? 'Com comida'
      : 'Antenal'
    : 'Nenhum';

  container.innerHTML = `
    <div class="ant-header">
      <span class="ant-id">Formiga #${ant.id}</span>
      <span class="state-tag" data-state="${ant.state}">${STATE_LABELS[ant.state]}</span>
    </div>

    <div class="antenna-grid">
      ${renderAntennaCard('Esq', antennae.left)}
      ${renderAntennaCard('Centro', antennae.center)}
      ${renderAntennaCard('Dir', antennae.right)}
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-key">Energia</span>
        <span class="kv-val">${Math.round(internal.energy * 100)}%</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Carga</span>
        <span class="kv-val">${CARGO_LABELS[internal.cargo]}</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Espaço</span>
        <span class="kv-val">${underfoot.openNeighbors}/4 livre</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Limiar escav.</span>
        <span class="kv-val">${internal.digThreshold.toFixed(2)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Contato</span>
        <span class="kv-val">${contactText}</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Secreção</span>
        <span class="kv-val">${emitLabel}</span>
      </div>
    </div>

    <p class="isolation-note">
      Sem GPS nem planta baixa: túneis e trilhas emergem apenas destes 4 canais químicos (C/F/E/A) e tato local.
    </p>
  `;
}
