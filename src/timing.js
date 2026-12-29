/**
 * Temps GPU d'une image. Sur un GPU à tuiles (Apple, Adreno, Mali) les passes se recouvrent :
 * additionner leurs durées surestime le total (×2 à ×3 mesuré dans Ocean, ×5,9 dans Type-GPU).
 * Le total est donc l'union des intervalles.
 */

/** @typedef {'render' | 'compute'} PassKind */
/** Durée et départ en ms ; départ relatif à la première passe. @typedef {{ label: string, kind: PassKind, phase?: string, startMs: number, ms: number }} PassTime */

/**
 * @typedef {object} FrameTime
 * @property {number} busyMs Temps où le GPU travaille. À comparer au budget de l'image.
 * @property {number} sumMs Somme des passes. Pour répartir un coût, jamais comme total.
 * @property {PassTime[]} passes
 * @property {number} dropped Passes non comptées : horodatages absents, inversés ou périmés, ou au-delà de `maxPasses`.
 *   Au-dessus de zéro, `busyMs` est un minimum.
 */

/** Ce qui donne du travail à une passe. */
const WORK = ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect', 'executeBundles', 'dispatchWorkgroups', 'dispatchWorkgroupsIndirect'];

/** Appelle `onWork` au premier dessin ou calcul, puis rend ses méthodes à la passe. @param {any} pass @param {() => void} onWork */
function watchWork(pass, onWork) {
  const methods = WORK.filter((name) => typeof pass?.[name] === 'function');
  // Une méthode propre à l'objet vient d'un autre outil : elle est remise, pas effacée.
  const own = Object.fromEntries(methods.filter((name) => Object.hasOwn(pass, name)).map((name) => [name, pass[name]]));
  for (const name of methods) {
    pass[name] = (/** @type {unknown[]} */ ...args) => {
      for (const other of methods) delete pass[other];
      Object.assign(pass, own);
      onWork();
      return pass[name](...args);
    };
  }
  return pass;
}

/** Au-delà, l'horodatage vient d'une image précédente. */
const MAX_PASS_MS = 10_000;
/** @param {{ start: number, end: number }} pass */
const usable = ({ start, end }) => start > 0 && end >= start && end - start <= MAX_PASS_MS;

/** Longueur de l'union d'intervalles [début, fin], dans l'unité reçue. @param {readonly (readonly [number, number])[]} intervals */
export function intervalUnion(intervals) {
  let covered = 0, until = -Infinity;
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (end <= until) continue;
    covered += end - Math.max(start, until);
    until = end;
  }
  return covered;
}

/**
 * Résume des passes horodatées en ms. `null` si aucune n'est exploitable.
 * Une durée nulle est gardée : Chrome arrondit les horodatages à 0,1 ms, une passe courte y tombe à 0.
 * @param {readonly { label: string, kind: PassKind, phase?: string, start: number, end: number }[]} passes
 * @returns {FrameTime | null}
 */
export function summarizeFrame(passes) {
  const valid = passes.filter(usable);
  if (!valid.length) return null;
  const origin = Math.min(...valid.map(({ start }) => start));
  return {
    busyMs: intervalUnion(valid.map(({ start, end }) => [start - origin, end - origin])),
    sumMs: valid.reduce((sum, { start, end }) => sum + end - start, 0),
    passes: valid.map(({ start, end, ...pass }) => ({ ...pass, startMs: start - origin, ms: end - start })),
    dropped: passes.length - valid.length,
  };
}

/** Temps occupé par une partie des passes : une phase, un genre, une étiquette. @param {readonly PassTime[]} passes */
export const busyTime = (passes) => intervalUnion(passes.map(({ startMs, ms }) => [startMs, startMs + ms]));

/** Médiane, p95 et maximum des `size` dernières valeurs. @param {number} [size] */
export function createStats(size = 240) {
  /** @type {number[]} */
  const values = [];
  let next = 0;
  return {
    /** @param {number} value */
    add(value) { if (Number.isFinite(value)) { values[next] = value; next = (next + 1) % size; } },
    clear() { values.length = 0; next = 0; },
    read() {
      const sorted = [...values].sort((a, b) => a - b), count = sorted.length;
      /** @param {number} q */
      const at = (q) => (count ? sorted[Math.min(count - 1, Math.floor(q * count))] : null);
      return { count, median: at(0.5), p95: at(0.95), max: count ? sorted[count - 1] : null };
    },
  };
}

/**
 * Minuteur pour du WebGPU direct. Rien n'attend le GPU : la mesure arrive une à trois images plus
 * tard, et une image est sautée si toutes les lectures sont en vol. Recréer après une perte.
 *
 * ```js
 * const frame = timer.beginFrame();
 * encoder.beginRenderPass({ colorAttachments, timestampWrites: frame.pass('mer') });
 * frame.resolve(encoder);
 * device.queue.submit([encoder.finish()]);
 * frame.read(); // ou : const time = await frame.read()
 * ```
 * @param {GPUDevice} device Doit avoir `timestamp-query`, sinon `supported` est faux et tout devient sans effet.
 * @param {{ maxPasses?: number, slots?: number, label?: string, onFrame?: (time: FrameTime) => void }} [options]
 */
export function createPassTimer(device, { maxPasses = 64, slots = 3, label: name = 'diag-pass-timer', onFrame } = {}) {
  const supported = device.features.has('timestamp-query');
  const bytes = maxPasses * 16;
  const metrics = { measured: 0, skippedFrames: 0, ignoredPasses: 0, failedReads: 0 };
  let destroyed = false;
  /** @typedef {{ querySet: GPUQuerySet, resolve: GPUBuffer, read: GPUBuffer }} Slot */
  /** @type {Slot[]} */ const free = [];
  /** @type {Slot[]} */ const all = [];

  function takeSlot() {
    if (free.length) return free.pop();
    if (all.length >= slots) return undefined;
    const slot = {
      querySet: device.createQuerySet({ label: name, type: 'timestamp', count: maxPasses * 2 }),
      resolve: device.createBuffer({ label: `${name}-resolve`, size: bytes, usage: 0x0200 | 0x0004 }), // QUERY_RESOLVE | COPY_SRC
      read: device.createBuffer({ label: `${name}-read`, size: bytes, usage: 0x0008 | 0x0001 }), // COPY_DST | MAP_READ
    };
    all.push(slot);
    return slot;
  }

  return {
    supported,
    metrics,
    /** Toujours utilisable : sans mesure possible, `pass()` rend `undefined`, valeur acceptée par `timestampWrites`. */
    beginFrame() {
      const slot = supported && !destroyed ? takeSlot() : undefined;
      if (supported && !destroyed && !slot) metrics.skippedFrames++;
      /** @type {{ label: string, kind: PassKind, phase?: string }[]} */
      const passes = [];
      /** Passes suivies qui n'ont encore ni dessin ni calcul. @type {Set<object>} */
      const idle = new Set();
      /** @type {string | undefined} */ let phase;
      let resolved = false, closed = !slot, ignored = 0, /** @type {string[]} */ lost = [], /** @type {unknown} */ error;
      const release = () => { closed = true; if (slot && !destroyed) free.push(slot); };
      /** @param {string} label @param {PassKind} [kind] */
      const pass = (label, kind = 'render') => {
        if (!slot || closed || resolved) return undefined;
        if (passes.length >= maxPasses) { metrics.ignoredPasses++; ignored++; return undefined; }
        const index = passes.push({ label, kind, ...(phase === undefined ? {} : { phase }) }) * 2 - 2;
        return { querySet: slot.querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1 };
      };
      return {
        measuring: Boolean(slot),
        /** Passes chronométrées jusqu'ici. */
        get count() { return passes.length; },
        /** Passes refusées au-delà de `maxPasses`. */
        get ignored() { return ignored; },
        /** Après `read()` : étiquettes des passes à l'horodatage inutilisable. */
        get lost() { return lost; },
        /** Cause de l'échec quand `read()` a rendu `null` faute de lecture. */
        get error() { return error; },
        /** Une seule passe par appel. */
        pass,
        /** Range les passes suivantes sous ce nom, à lire avec `busyTime`. @param {string} name */
        phase(name) { phase = name; },
        /**
         * Chronomètre chaque passe ouverte ensuite sur cet encodeur, sous l'étiquette de son descripteur : rien à
         * changer dans le code qui encode. Une passe sans dessin ni calcul n'est pas une mesure perdue : Metal ne
         * l'horodate pas, elle est laissée de côté. Remplace un `timestampWrites` déjà présent. Sans mesure, l'encodeur reste intact.
         * @param {GPUCommandEncoder} encoder
         * @param {object} [options]
         * @param {(descriptor: any, kind: PassKind) => boolean} [options.skip] Vrai pour une passe à ouvrir telle quelle.
         * @param {(kind: PassKind, index: number) => string} [options.unnamed] Étiquette d'une passe sans nom.
         */
        track(encoder, { skip, unnamed = (kind) => (kind === 'render' ? 'rendu' : 'calcul') } = {}) {
          if (!slot || closed) return encoder;
          const { beginRenderPass, beginComputePass } = encoder;
          /** @param {any} open @param {any} descriptor @param {PassKind} kind */
          const timed = (open, descriptor, kind) => {
            if (skip?.(descriptor ?? {}, kind)) return open.call(encoder, descriptor);
            const timestampWrites = pass(descriptor?.label || unnamed(kind, passes.length), kind);
            if (!timestampWrites) return open.call(encoder, descriptor);
            const entry = passes[passes.length - 1];
            idle.add(entry); // Avant l'ouverture : si elle échoue, la passe reste vide.
            return watchWork(open.call(encoder, { ...descriptor, timestampWrites }), () => idle.delete(entry));
          };
          encoder.beginRenderPass = (descriptor) => timed(beginRenderPass, descriptor, 'render');
          encoder.beginComputePass = (descriptor) => timed(beginComputePass, descriptor, 'compute');
          return encoder;
        },
        /** Après la dernière passe, avant `encoder.finish()`. @param {GPUCommandEncoder} encoder */
        resolve(encoder) {
          if (!slot || closed || resolved || !passes.length) return;
          resolved = true;
          encoder.resolveQuerySet(slot.querySet, 0, passes.length * 2, slot.resolve, 0);
          encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, passes.length * 16);
        },
        /** Après `queue.submit`. Ne rejette jamais : `null` si la mesure est impossible. @returns {Promise<FrameTime | null>} */
        async read() {
          if (!slot || closed) return null;
          closed = true;
          if (!resolved) { release(); return null; }
          let time = null;
          try {
            await slot.read.mapAsync(1 /* READ */, 0, passes.length * 16);
            const stamps = new BigUint64Array(slot.read.getMappedRange(0, passes.length * 16));
            // Origine commune soustraite avant la conversion : un horodatage brut dépasse la précision d'un nombre.
            const written = stamps.filter((stamp) => stamp > 0n);
            const origin = written.reduce((low, stamp) => (stamp < low ? stamp : low), written[0] ?? 0n) - 1_000_000n;
            const toMs = (/** @type {bigint} */ stamp) => (stamp > 0n ? Number(stamp - origin) / 1e6 : 0);
            const drawn = passes
              .map((pass, i) => ({ ...pass, start: toMs(stamps[i * 2]), end: toMs(stamps[i * 2 + 1]) }))
              .filter(({ start, end }, i) => (start > 0 && end > 0) || !idle.has(passes[i]));
            lost = drawn.filter((pass) => !usable(pass)).map(({ label }) => label);
            time = summarizeFrame(drawn);
            if (time) time.dropped += ignored;
            slot.read.unmap();
          } catch (cause) {
            error = cause;
            metrics.failedReads++; // Device perdu ou minuteur détruit pendant la lecture.
          }
          release();
          if (time && !destroyed) { metrics.measured++; onFrame?.(time); }
          return time;
        },
        /** Image abandonnée avant `submit`. */
        cancel() { if (!closed) release(); },
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const slot of all) { slot.querySet.destroy(); slot.resolve.destroy(); slot.read.destroy(); }
    },
  };
}
