import type { AntAgent, AntBehaviorState, AntennaReading } from '../sim/types.ts';

const STATE_LABELS: Record<AntBehaviorState, string> = {
  exploring: 'Explorando',
  following_food: 'Seguindo Trilha',
  returning_home: 'Retornando c/ Comida',
  resting: 'Descansando',
  alarmed: 'Em Alarme',
};

function pct(value: number): string {
  const clamped = Math.max(0, Math.min(1, value));
  return `${Math.round(clamped * 100)}%`;
}

function renderAntennaCard(title: string, reading: AntennaReading): string {
  let flag = '';
  if (reading.blocked) {
    flag = '<span class="tactile-flag accent-alarm">Rocha</span>';
  } else if (reading.hasFood) {
    flag = '<span class="tactile-flag accent-green">Comida</span>';
  } else if (reading.isNest) {
    flag = '<span class="tactile-flag accent-amber">Ninho</span>';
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
      <div class="bar-row" title="Feromônio ALARME">
        <span class="bar-label">A</span>
        <div class="bar-track"><div class="bar-fill bar-alarm" style="width:${pct(reading.alarm)}"></div></div>
      </div>
    </div>
  `;
}

/**
 * Renders the live local sensory view of a single selected ant.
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

  const { antennae, contact, internal } = ant.lastSensor;
  const action = ant.lastAction;
  const emitLabel =
    action.emitChannel === 'food'
      ? `FOOD (${action.emitAmount.toFixed(2)})`
      : action.emitChannel === 'home'
        ? `HOME (${action.emitAmount.toFixed(2)})`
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
        <span class="kv-val">${internal.carryingFood ? 'Comida' : 'Vazia'}</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Passos</span>
        <span class="kv-val">${internal.stepsSinceNest}</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Limiar</span>
        <span class="kv-val">${internal.foodThreshold.toFixed(3)}</span>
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
      Sem GPS nem mapa global: decisão baseada apenas nestes 3 pontos químicos (C/F/A), tato e estado interno.
    </p>
  `;
}
