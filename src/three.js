/**
 * Minuteur pour Three.js r188 et plus (WebGPURenderer). D'après celui d'Ocean : Three rend l'étendue
 * de toutes les passes d'un minuteur, on en ouvre donc un par passe, quand Three lui alloue ses requêtes.
 */
import { summarizeFrame } from './timing.js';

/** `r:3:12:f840` → `r:3:12` : la même passe garde son nom d'une image à l'autre. @param {unknown} uid */
export const passKey = (uid) => String(uid).replace(/:f\d+$/, '');

/** @param {string | undefined} uid @param {any} context @param {import('./timing.js').PassKind} kind */
const defaultLabel = (uid, context, kind) => (kind === 'compute' && !Array.isArray(context) && context.name) || (uid === undefined ? kind : passKey(uid));

/**
 * Appeler `sample()` une fois par image, après le rendu. Le renderer doit avoir été initialisé.
 * La valeur donnée à `sample(context)` accompagne l'image qui s'ouvre et revient avec sa mesure.
 * @template [C=undefined]
 * @param {any} renderer
 * @param {object} [options]
 * @param {(time: import('./timing.js').FrameTime, context: C | undefined) => void} [options.onFrame]
 * @param {(reason: 'empty' | 'unreadable', context: C | undefined) => void} [options.onLost] Image sans passe, ou sans mesure exploitable.
 * @param {(uid: string | undefined, context: any, kind: import('./timing.js').PassKind) => string} [options.labelOf] Nom d'une passe ; par défaut celui du nœud de calcul, sinon `passKey`.
 * @param {number} [options.maxPending]
 */
export function createThreePassTimer(renderer, { onFrame, onLost, labelOf = defaultLabel, maxPending = 16 } = {}) {
  const backend = renderer?.backend;
  const supported = ['beginTimer', 'endTimer', 'initTimestampQuery'].every((name) => typeof backend?.[name] === 'function')
    && backend.hasTimestamp !== false && backend.isWebGPUBackend === true;
  const metrics = { measured: 0, skippedFrames: 0, lostFrames: 0 };
  /** @typedef {{ label: string, kind: import('./timing.js').PassKind, result: Promise<any> }} Pending */
  /** @type {{ passes: Pending[], context: C | undefined } | null} */ let frame = null;
  let pending = 0, stopped = !supported;
  const native = backend?.initTimestampQuery, own = supported && Object.hasOwn(backend, 'initTimestampQuery');

  /** @this {any} @param {any} context @param {unknown[]} rest */
  function initTimestampQuery(context, ...rest) {
    const target = frame, timer = target ? this.beginTimer() : null;
    try { return native.call(this, context, ...rest); } finally {
      if (target && timer) {
        const kind = Array.isArray(context) || context?.isComputeNode === true ? 'compute' : 'render';
        target.passes.push({
          label: labelOf(this.getTimestampUID?.(context), context, kind),
          kind,
          result: Promise.resolve(this.endTimer(timer)).catch(() => null),
        });
      }
    }
  }
  if (supported) backend.initTimestampQuery = initTimestampQuery;

  /** @param {NonNullable<typeof frame>} finished */
  async function settle({ passes, context }) {
    if (!passes.length) { onLost?.('empty', context); return; }
    pending++;
    const results = await Promise.all(passes.map(({ result }) => result));
    pending--;
    if (stopped) return;
    // Une seule lecture perdue fausserait le total : l'image entière est écartée.
    const time = results.includes(null) ? null
      : summarizeFrame(passes.map(({ label, kind }, i) => ({ label, kind, start: results[i].start ?? 0, end: results[i].end ?? 0 })));
    if (!time) { metrics.lostFrames++; onLost?.('unreadable', context); return; }
    metrics.measured++;
    onFrame?.(time, context);
  }

  return {
    supported,
    metrics,
    /** @param {C} [context] */
    sample(context) {
      if (stopped) return;
      const finished = frame;
      if (pending < maxPending) frame = { passes: [], context };
      else { frame = null; metrics.skippedFrames++; }
      backend.resolveTimestamps?.(); // Hors boucle d'animation, Three ne lit pas ses requêtes.
      if (finished) void settle(finished);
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
