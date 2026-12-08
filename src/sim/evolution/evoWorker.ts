import {
  NeuroEvolutionEngine,
  type EvolutionConfig,
  type GenerationSummary,
} from './neuroevolution.ts';

export type EvoWorkerRequest =
  | { type: 'start'; config?: Partial<EvolutionConfig> }
  | { type: 'pause' }
  | { type: 'step' }
  | { type: 'reset'; config?: Partial<EvolutionConfig> };

export type EvoWorkerResponse =
  | { type: 'generation'; summary: GenerationSummary }
  | { type: 'status'; running: boolean; generation: number };

let engine = new NeuroEvolutionEngine();
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function scheduleNext(): void {
  if (!running) return;
  timer = setTimeout(() => {
    if (!running) return;
    const summary = engine.stepGeneration();
    const msg: EvoWorkerResponse = { type: 'generation', summary };
    self.postMessage(msg);
    scheduleNext();
  }, 16);
}

self.onmessage = (event: MessageEvent<EvoWorkerRequest>) => {
  const req = event.data;
  if (req.type === 'start') {
    if (req.config && engine.generation === 0) {
      engine = new NeuroEvolutionEngine(req.config);
    }
    if (!running) {
      running = true;
      self.postMessage({
        type: 'status',
        running: true,
        generation: engine.generation,
      } satisfies EvoWorkerResponse);
      scheduleNext();
    }
  } else if (req.type === 'pause') {
    running = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    self.postMessage({
      type: 'status',
      running: false,
      generation: engine.generation,
    } satisfies EvoWorkerResponse);
  } else if (req.type === 'step') {
    const summary = engine.stepGeneration();
    self.postMessage({ type: 'generation', summary } satisfies EvoWorkerResponse);
  } else if (req.type === 'reset') {
    running = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    engine = new NeuroEvolutionEngine(req.config);
    self.postMessage({
      type: 'status',
      running: false,
      generation: 0,
    } satisfies EvoWorkerResponse);
  }
};
