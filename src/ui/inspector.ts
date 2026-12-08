import type { AntAgent, AntBehaviorState, AntennaReading, CargoKind } from '../sim/types.ts';

const STATE_LABELS: Record<AntBehaviorState, string> = {
  exploring: 'Explorando',
  following_food: 'Seguindo Trilha',
  returning_home: 'Levando Semente',
  storing_seed: 'Estocando Celeiro',
  eating: 'Comendo / Moendo',
  moving_brood: 'Movendo Cria',
  drinking: 'Bebendo Água',
  digging: 'Escavando',
  carrying_dirt: 'Levando Terra',
  cleaning: 'Limpando / Lixo',
  nursing: 'Nutrindo Cria',
  defending: 'Defendendo',
  resting: 'Descansando',
  alarmed: 'Em Alarme',
};

const CARGO_LABELS: Record<CargoKind, string> = {
  none: 'Vazia',
  food: 'Semente',
  dirt: 'Terra',
  debris: 'Lixo / Casca',
  egg: 'Ovo',
  larva: 'Larva',
  pupa: 'Pupa',
};

function pct(value: number): string {
  const clamped = Math.max(0, Math.min(1, value));
  return `${Math.round(clamped * 100)}%`;
}

function renderAntennaCard(title: string, reading: AntennaReading): string {
  let flag = '';
  if (reading.hasIntruder) {
    flag = '<span class="tactile-flag accent-alarm">Inimigo</span>';
  } else if (reading.isDirt) {
    flag = '<span class="tactile-flag accent-dirt">Terra</span>';
  } else if (reading.blocked) {
    flag = '<span class="tactile-flag accent-alarm">Parede</span>';
  } else if (reading.hasWater) {
    flag = '<span class="tactile-flag accent-home">Água</span>';
  } else if (reading.hasFood) {
    flag = '<span class="tactile-flag accent-green">Semente</span>';
  } else if (reading.hasStoredSeed) {
    flag = '<span class="tactile-flag accent-amber">Celeiro</span>';
  } else if (reading.hasBrood) {
    flag = '<span class="tactile-flag accent-brood">Larva</span>';
  } else if (reading.isNest) {
    flag = '<span class="tactile-flag accent-amber">Ninho</span>';
  } else if (reading.hasDebris) {
    flag = '<span class="tactile-flag">Lixo</span>';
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
      <div class="bar-row" title="Feromônio CRIA / LARVA">
        <span class="bar-label">L</span>
        <div class="bar-track"><div class="bar-fill bar-brood" style="width:${pct(reading.brood)}"></div></div>
      </div>
      <div class="bar-row" title="Feromônio ALARME">
        <span class="bar-label">A</span>
        <div class="bar-track"><div class="bar-fill bar-alarm" style="width:${pct(reading.alarm)}"></div></div>
      </div>
    </div>
  `;
}

/**
 * Renders the live local sensory view of a single selected ant (v0.6 — Messor barbarus).
 */
export function renderAntInspector(container: HTMLElement, ant: AntAgent | null): void {
  if (!ant || !ant.lastSensor || !ant.lastAction) {
    container.innerHTML = `
      <p class="inspector-empty">
        Toque ou clique em qualquer formiga no formicário para ver em tempo real o que suas 3
        antenas captam (microclima local, feromônios, tato e ameaças) — sem acesso ao mapa global.
      </p>
    `;
    return;
  }

  const { antennae, underfoot, contact, internal } = ant.lastSensor;
  const action = ant.lastAction;
  const casteLabel =
    internal.caste === 'soldier' ? 'Major' : internal.isScout ? 'Batedora' : 'Reserva';
  const emitLabel = action.emitChannel
    ? `${action.emitChannel.toUpperCase()} (${action.emitAmount.toFixed(2)})`
    : 'Nenhum';

  const contactText = contact.touchedIntruder
    ? 'Intruso!'
    : contact.touchedAnt
      ? contact.otherCarryingFood
        ? 'Recrutando!'
        : 'Antenal'
      : 'Nenhum';

  const localTempC = (20 + underfoot.temperature * 12).toFixed(1);

  container.innerHTML = `
    <div class="ant-header">
      <span class="ant-id">#${ant.id} · ${casteLabel}</span>
      <span class="state-tag" data-state="${ant.state}">${STATE_LABELS[ant.state]}</span>
    </div>

    <div class="antenna-grid">
      ${renderAntennaCard('Esq', antennae.left)}
      ${renderAntennaCard('Centro', antennae.center)}
      ${renderAntennaCard('Dir', antennae.right)}
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-key">Umidade</span>
        <span class="kv-val accent-home">${Math.round(underfoot.humidity * 100)}%</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Temp. local</span>
        <span class="kv-val accent-amber">${localTempC}°C</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Luz local</span>
        <span class="kv-val">${Math.round(underfoot.light * 100)}%</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Excitação</span>
        <span class="kv-val accent-green">${Math.round(internal.forageExcitement * 100)}%</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Hidratação</span>
        <span class="kv-val">${Math.round(internal.hydration * 100)}%</span>
      </div>
      <div class="kv-item">
        <span class="kv-key">Carga</span>
        <span class="kv-val">${CARGO_LABELS[internal.cargo]}</span>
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
      Reserva inativa (~60%) descansa no escuro até batedoras (~14%) voltarem com sementes e acordarem o vestíbulo por contato antenal.
    </p>
  `;
}
