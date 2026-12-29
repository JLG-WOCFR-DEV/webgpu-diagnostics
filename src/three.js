/**
 * Minuteur pour Three.js r188 et plus (WebGPURenderer). D'après celui d'Ocean : Three rend l'étendue
 * de toutes les passes d'un minuteur, on en ouvre donc un par passe, quand Three lui alloue ses requêtes.
 */
import { summarizeFrame } from './timing.js';

/** `r:3:12:f840` → `r:3:12` : la même passe garde son nom d'une image à l'autre. @param {unknown} uid */
export const passKey = (uid) => String(uid).replace(/:f\d+$/, '');

/**
 * Appeler `sample()` une fois par image, après le rendu. Le renderer doit avoir été initialisé.
 * @param {any} renderer
 * @param {{ onFrame?: (time: import('./timing.js').FrameTime) => void, maxPending?: number }} [options]
 */
export function createThreePassTimer(renderer, { onFrame, maxPending = 16 } = {}) {
  const backend = renderer?.backend;
  const supported = ['beginTimer', 'endTimer', 'initTimestampQuery'].every((name) => typeof backend?.[name] === 'function')
    && backend.hasTimestamp !== false && backend.isWebGPUBackend === true;
  const metrics = { measured: 0, skippedFrames: 0, lostFrames: 0 };
  /** @typedef {{ label: string, kind: import('./timing.js').PassKind, result: Promise<any> }} Pending */
  /** @type {Pending[] | null} */ let frame = null;
  let pending = 0, stopped = !supported;
  const native = backend?.initTimestampQuery, own = supported && Object.hasOwn(backend, 'initTimestampQuery');

  /** @this {any} @param {any} context @param {unknown[]} rest */
  function initTimestampQuery(context, ...rest) {
    const target = frame, timer = target ? this.beginTimer() : null;
    try { return native.call(this, context, ...rest); } finally {
      if (target && timer) {
        const compute = Array.isArray(context) || context?.isComputeNode === true;
        const uid = this.getTimestampUID?.(context);
        target.push({
          label: (compute && !Array.isArray(context) && context.name) || (uid === undefined ? (compute ? 'compute' : 'render') : passKey(uid)),
          kind: compute ? 'compute' : 'render',
          result: Promise.resolve(this.endTimer(timer)).catch(() => null),
        });
      }
    }
  }
  if (supported) backend.initTimestampQuery = initTimestampQuery;

  /** @param {Pending[]} passes */
  async function settle(passes) {
    pending++;
    const results = await Promise.all(passes.map(({ result }) => result));
    pending--;
    if (stopped) return;
    // Une seule lecture perdue fausserait le total : l'image entière est écartée.
    const time = results.includes(null) ? null
      : summarizeFrame(passes.map(({ label, kind }, i) => ({ label, kind, start: results[i].start ?? 0, end: results[i].end ?? 0 })));
    if (!time) { metrics.lostFrames++; return; }
    metrics.measured++;
    onFrame?.(time);
  }

  return {
    supported,
    metrics,
    sample() {
      if (stopped) return;
      const finished = frame;
      if (pending < maxPending) frame = [];
      else { frame = null; metrics.skippedFrames++; }
      backend.resolveTimestamps?.(); // Hors boucle d'animation, Three ne lit pas ses requêtes.
      if (finished?.length) void settle(finished);
    },
    /** Rend à Three sa méthode d'origine, sauf si un autre outil l'a remplacée depuis. */
    destroy() {
      if (stopped) return;
      stopped = true;
      frame = null;
      if (backend.initTimestampQuery !== initTimestampQuery) return;
      if (own) backend.initTimestampQuery = native; else delete backend.initTimestampQuery;
    },
  };
}
