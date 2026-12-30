/**
 * Gouverneur adaptatif de qualité, réversible et sans allocation par image.
 * Utilise les mesures GPU (`timestamp-query`) quand elles arrivent, et bascule automatiquement
 * sur les intervalles CPU/rAF quand `timestamp-query` est absent ou muet.
 */

/** @typedef {'auto' | 'eco' | 'standard' | 'fixed'} GovernorMode */
/** @typedef {'none' | 'gpu' | 'raf'} TimingSource */
/** @typedef {'down' | 'up' | 'mode' | 'manual' | 'reset'} GovernorChangeReason */

/**
 * @typedef {object} GovernorOptions
 * @property {GovernorMode} [mode] Mode de pilotage (`auto` par défaut).
 * @property {{ dprCap?: number, targetFps?: number }} [tier] Rapport issu de `classifyGpuTier`.
 * @property {number} [targetFps] Cadence cible en images par seconde (60 par défaut).
 * @property {number} [dprCap] Plafond DPR nominal (2 par défaut).
 * @property {number} [minScale] Plancher `renderScale`, autorisé sous 1.0 même à DPR 1 (0.5 par défaut).
 * @property {number} [maxScale] Plafond `renderScale` en mode `auto` (1.0 par défaut).
 * @property {number} [initialScale] Échelle de départ.
 * @property {number} [ecoScale] Plafond `renderScale` en mode `eco` (0.75 par défaut).
 * @property {number} [ecoDprCap] Plafond DPR en mode `eco` (1 par défaut).
 * @property {number} [standardScale] Échelle fixe en mode `standard` (`maxScale` par défaut).
 * @property {number} [stepDown] Pas de baisse de `renderScale` (0.1 par défaut).
 * @property {number} [stepUp] Pas de remontée de `renderScale` (0.05 par défaut).
 * @property {number} [emaAlpha] Facteur de lissage exponentiel (0.2 par défaut).
 * @property {number} [gpuDownRatio] Seuil de baisse sur temps GPU, en part du budget (0.85 par défaut).
 * @property {number} [gpuUpRatio] Seuil de remontée sur temps GPU, en part du budget (0.60 par défaut).
 * @property {number} [rafDownRatio] Seuil de baisse sur intervalle rAF, en part du budget (1.20 par défaut).
 * @property {number} [rafUpRatio] Seuil de remontée sur intervalle rAF, en part du budget (1.06 par défaut).
 * @property {number} [downHoldMs] Durée continue au-dessus du seuil avant baisse (600 ms par défaut).
 * @property {number} [upHoldMs] Durée continue sous le seuil avant remontée (2500 ms par défaut).
 * @property {number} [minDownSamples] Échantillons consécutifs minimaux avant baisse (8 par défaut).
 * @property {number} [minUpSamples] Échantillons consécutifs minimaux avant remontée (30 par défaut).
 * @property {number} [cooldownMs] Délai minimal entre deux ajustements (1000 ms par défaut).
 * @property {number} [upCooldownMs] Délai minimal avant remontée après une baisse (3000 ms par défaut).
 * @property {number} [oscillationWindowMs] Fenêtre détectant un aller-retour rapide (10000 ms par défaut).
 * @property {number} [maxBackoff] Multiplicateur maximal du délai de remontée en cas d'oscillation (4 par défaut).
 * @property {number} [gpuTimeoutMs] Durée sans mesure GPU avant repli sur rAF (2000 ms par défaut).
 * @property {number} [wakeGapMs] Trou temporel interprété comme réveil de veille (1000 ms par défaut).
 * @property {number} [wakeGraceMs] Période de grâce après réveil ou retour d'onglet (1000 ms par défaut).
 * @property {number} [maxSampleMs] Au-delà, l'échantillon est traité comme un pic de veille.
 * @property {() => number} [clock] Horloge monotone en ms (`performance.now` par défaut).
 * @property {(scale: number, reason: GovernorChangeReason) => void} [onChange] Rappel sur changement d'échelle.
 */

/**
 * @typedef {object} GovernorSnapshot
 * @property {GovernorMode} mode
 * @property {TimingSource} source
 * @property {number} renderScale
 * @property {number} minScale
 * @property {number} maxScale
 * @property {number} dprCap
 * @property {number} targetFps
 * @property {number} budgetMs
 * @property {number | null} smoothedMs
 * @property {boolean} hidden
 * @property {number} changes
 * @property {number} suppressed
 */

/** @param {number} value @param {number} low @param {number} high */
const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);

/** Arrondit au millième pour éviter les résidus flottants (ex: 0.7000000000000001). @param {number} value */
const roundScale = (value) => Math.round(value * 1000) / 1000;

/** @param {unknown} value @param {number} fallback */
const positiveOr = (value, fallback) =>
  (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

/** @param {unknown} value @param {number} fallback */
const nonNegativeOr = (value, fallback) =>
  (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback);

/**
 * Crée un gouverneur de qualité réversible, sans allocation dans la boucle de rendu.
 * @param {GovernorOptions} [options]
 */
export function createQualityGovernor(options = {}) {
  const targetFps = positiveOr(options.targetFps ?? options.tier?.targetFps, 60);
  const budgetMs = 1000 / targetFps;
  const baseDprCap = positiveOr(options.dprCap ?? options.tier?.dprCap, 2);
  const maxScale = positiveOr(options.maxScale, 1);
  const minScale = clamp(positiveOr(options.minScale, 0.5), 0.1, maxScale);
  const ecoScale = clamp(positiveOr(options.ecoScale, Math.min(maxScale, 0.75)), minScale, maxScale);
  const ecoDprCap = Math.min(baseDprCap, positiveOr(options.ecoDprCap, 1));
  const standardScale = clamp(positiveOr(options.standardScale, maxScale), minScale, maxScale);
  const stepDown = positiveOr(options.stepDown, 0.1);
  const stepUp = positiveOr(options.stepUp, 0.05);
  const emaAlpha = clamp(positiveOr(options.emaAlpha, 0.2), 0.01, 1);

  const gpuDownMs = budgetMs * positiveOr(options.gpuDownRatio, 0.85);
  const gpuUpMs = budgetMs * positiveOr(options.gpuUpRatio, 0.60);
  const rafDownMs = budgetMs * positiveOr(options.rafDownRatio, 1.20);
  const rafUpMs = budgetMs * positiveOr(options.rafUpRatio, 1.06);

  const downHoldMs = nonNegativeOr(options.downHoldMs, 600);
  const upHoldMs = nonNegativeOr(options.upHoldMs, 2500);
  const minDownSamples = Math.max(1, Math.floor(positiveOr(options.minDownSamples, 8)));
  const minUpSamples = Math.max(1, Math.floor(positiveOr(options.minUpSamples, 30)));
  const cooldownMs = nonNegativeOr(options.cooldownMs, 1000);
  const upCooldownMs = nonNegativeOr(options.upCooldownMs, 3000);
  const oscillationWindowMs = nonNegativeOr(options.oscillationWindowMs, 10_000);
  const maxBackoff = Math.max(1, positiveOr(options.maxBackoff, 4));
  const gpuTimeoutMs = positiveOr(options.gpuTimeoutMs, 2000);
  const wakeGapMs = positiveOr(options.wakeGapMs, 1000);
  const wakeGraceMs = nonNegativeOr(options.wakeGraceMs, 1000);
  const maxSampleMs = positiveOr(options.maxSampleMs, Math.max(250, budgetMs * 6));
  const clock = options.clock ?? (() => performance.now());
  const onChange = options.onChange;

  /** @type {GovernorMode} */
  let mode = options.mode ?? 'auto';
  /** @type {TimingSource} */
  let source = 'none';
  let scale = roundScale(clamp(
    options.initialScale ?? (mode === 'eco' ? ecoScale : mode === 'standard' ? standardScale : maxScale),
    minScale,
    mode === 'eco' ? ecoScale : maxScale,
  ));

  let emaGpuMs = -1;
  let emaRafMs = -1;
  let lastGpuNow = -1;
  let lastSampleNow = -1;
  let graceUntilNow = -1;
  let cooldownUntilNow = -1;
  let upCooldownUntilNow = -1;
  let downSinceNow = -1;
  let upSinceNow = -1;
  let downCount = 0;
  let upCount = 0;
  let lastUpNow = -1;
  let oscillationBackoff = 1;
  let hidden = false;
  let changes = 0;
  let suppressed = 0;

  const activeMaxScale = () => (mode === 'eco' ? ecoScale : maxScale);
  const activeDprCap = () => (mode === 'eco' ? ecoDprCap : baseDprCap);

  function clearStreaks() {
    downSinceNow = -1;
    upSinceNow = -1;
    downCount = 0;
    upCount = 0;
  }

  /** @param {number} now */
  function engageWakeGrace(now) {
    graceUntilNow = now + wakeGraceMs;
    emaGpuMs = -1;
    emaRafMs = -1;
    clearStreaks();
  }

  /** @param {number} next @param {GovernorChangeReason} reason */
  function applyScale(next, reason) {
    const clamped = roundScale(clamp(next, minScale, activeMaxScale()));
    if (clamped === scale) return false;
    scale = clamped;
    changes++;
    onChange?.(scale, reason);
    return true;
  }

  /**
   * Filtre commun : onglet masqué, valeur invalide, trou de veille ou pic aberrant.
   * @param {number} ms @param {number} now
   * @returns {boolean} `true` si l'échantillon est exploitable.
   */
  function acceptSample(ms, now) {
    if (hidden) {
      suppressed++;
      return false;
    }
    if (!Number.isFinite(ms) || ms <= 0) {
      suppressed++;
      return false;
    }
    if (lastSampleNow >= 0 && now - lastSampleNow > wakeGapMs) {
      lastSampleNow = now;
      engageWakeGrace(now);
      suppressed++;
      return false;
    }
    if (now > lastSampleNow) lastSampleNow = now;
    if (ms > maxSampleMs) {
      engageWakeGrace(now);
      suppressed++;
      return false;
    }
    if (now < graceUntilNow) {
      suppressed++;
      return false;
    }
    return true;
  }

  /**
   * Évalue l'hystérésis et les délais sur la moyenne lissée courante.
   * @param {number} smoothed @param {number} downLimit @param {number} upLimit @param {boolean} inclusiveUp @param {number} now
   * @returns {boolean}
   */
  function evaluate(smoothed, downLimit, upLimit, inclusiveUp, now) {
    if (mode === 'standard' || mode === 'fixed') {
      clearStreaks();
      return false;
    }
    if (now < cooldownUntilNow) {
      clearStreaks();
      return false;
    }
    const ceiling = activeMaxScale();
    const overloaded = smoothed > downLimit;
    const underloaded = inclusiveUp ? smoothed <= upLimit : smoothed < upLimit;

    if (overloaded) {
      upSinceNow = -1;
      upCount = 0;
      if (downSinceNow < 0) {
        downSinceNow = now;
        downCount = 1;
      } else {
        downCount++;
      }
      if (scale > minScale && downCount >= minDownSamples && now - downSinceNow >= downHoldMs) {
        if (lastUpNow >= 0 && now - lastUpNow <= oscillationWindowMs) {
          oscillationBackoff = Math.min(maxBackoff, oscillationBackoff * 2);
        }
        clearStreaks();
        emaGpuMs = -1;
        emaRafMs = -1;
        cooldownUntilNow = now + cooldownMs;
        upCooldownUntilNow = now + upCooldownMs * oscillationBackoff;
        return applyScale(scale - stepDown, 'down');
      }
      return false;
    }

    if (underloaded) {
      downSinceNow = -1;
      downCount = 0;
      if (now < upCooldownUntilNow) {
        upSinceNow = -1;
        upCount = 0;
        return false;
      }
      if (upSinceNow < 0) {
        upSinceNow = now;
        upCount = 1;
      } else {
        upCount++;
      }
      if (scale < ceiling && upCount >= minUpSamples && now - upSinceNow >= upHoldMs) {
        if (lastUpNow >= 0 && now - lastUpNow > oscillationWindowMs && oscillationBackoff > 1) {
          oscillationBackoff = Math.max(1, oscillationBackoff / 2);
        }
        clearStreaks();
        emaGpuMs = -1;
        emaRafMs = -1;
        cooldownUntilNow = now + cooldownMs;
        lastUpNow = now;
        return applyScale(scale + stepUp, 'up');
      }
      return false;
    }

    // Zone morte d'hystérésis : aucune tendance cumulée.
    clearStreaks();
    return false;
  }

  return {
    get mode() { return mode; },
    get source() { return source; },
    get renderScale() { return scale; },
    get minScale() { return minScale; },
    get maxScale() { return activeMaxScale(); },
    get dprCap() { return activeDprCap(); },
    get targetFps() { return targetFps; },
    get budgetMs() { return budgetMs; },
    get smoothedMs() {
      if (source === 'gpu') return emaGpuMs >= 0 ? emaGpuMs : null;
      if (source === 'raf') return emaRafMs >= 0 ? emaRafMs : null;
      return null;
    },
    get hidden() { return hidden; },
    get changes() { return changes; },
    get suppressed() { return suppressed; },

    /**
     * Pixel ratio effectif pour le canvas ou le renderer.
     * Descend sous 1.0 même lorsque `dpr === 1` dès que `renderScale < 1.0`.
     * @param {number} [dpr]
     */
    pixelRatio(dpr = 1) {
      const safeDpr = positiveOr(dpr, 1);
      const cap = activeDprCap();
      const base = safeDpr < cap ? safeDpr : cap;
      return roundScale(clamp(base * scale, minScale, cap));
    },

    /**
     * Enregistre un temps GPU `busyMs` issu de `timestamp-query`.
     * @param {number} busyMs @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    recordGpu(busyMs, now = clock()) {
      if (!acceptSample(busyMs, now)) return false;
      lastGpuNow = now;
      if (source !== 'gpu') {
        source = 'gpu';
        clearStreaks();
      }
      emaGpuMs = emaGpuMs < 0 ? busyMs : emaGpuMs + emaAlpha * (busyMs - emaGpuMs);
      return evaluate(emaGpuMs, gpuDownMs, gpuUpMs, false, now);
    },

    /**
     * Enregistre un intervalle CPU/rAF en ms.
     * Prend automatiquement le relais si `timestamp-query` est absent ou muet depuis `gpuTimeoutMs`.
     * @param {number} frameMs @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    recordFrame(frameMs, now = clock()) {
      if (!acceptSample(frameMs, now)) return false;
      emaRafMs = emaRafMs < 0 ? frameMs : emaRafMs + emaAlpha * (frameMs - emaRafMs);
      if (lastGpuNow >= 0 && now - lastGpuNow <= gpuTimeoutMs) {
        return false;
      }
      if (source !== 'raf') {
        source = 'raf';
        clearStreaks();
      }
      return evaluate(emaRafMs, rafDownMs, rafUpMs, true, now);
    },

    /**
     * Signale la visibilité de l'onglet (`document.hidden`).
     * Le retour au premier plan déclenche la période de grâce de réveil.
     * @param {boolean} isHidden @param {number} [now]
     */
    setHidden(isHidden, now = clock()) {
      const next = Boolean(isHidden);
      if (hidden === next) return;
      hidden = next;
      if (next) {
        clearStreaks();
      } else {
        lastSampleNow = now;
        engageWakeGrace(now);
      }
    },

    /**
     * Signale un réveil de veille ou une reprise après pause pour éviter un faux déclenchement.
     * @param {number} [now]
     */
    notifyWake(now = clock()) {
      lastSampleNow = now;
      engageWakeGrace(now);
    },

    /**
     * Change le mode (`auto`, `eco`, `standard`, `fixed`).
     * @param {GovernorMode} nextMode @param {number} [fixedScale]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    setMode(nextMode, fixedScale) {
      mode = nextMode;
      clearStreaks();
      oscillationBackoff = 1;
      cooldownUntilNow = -1;
      upCooldownUntilNow = -1;
      if (nextMode === 'eco') {
        return applyScale(Math.min(scale, ecoScale), 'mode');
      }
      if (nextMode === 'standard') {
        return applyScale(standardScale, 'mode');
      }
      if (nextMode === 'fixed') {
        return fixedScale !== undefined ? applyScale(fixedScale, 'mode') : false;
      }
      return false;
    },

    /**
     * Force manuellement `renderScale` dans `[minScale, maxScale]`.
     * @param {number} nextScale
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    setScale(nextScale) {
      clearStreaks();
      emaGpuMs = -1;
      emaRafMs = -1;
      return applyScale(nextScale, 'manual');
    },

    /**
     * Réinitialise les moyennes, délais et rétablit l'échelle nominale du mode courant.
     * @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    reset(now = clock()) {
      source = 'none';
      emaGpuMs = -1;
      emaRafMs = -1;
      lastGpuNow = -1;
      lastSampleNow = now;
      graceUntilNow = -1;
      cooldownUntilNow = -1;
      upCooldownUntilNow = -1;
      lastUpNow = -1;
      oscillationBackoff = 1;
      clearStreaks();
      const target = mode === 'fixed' ? scale : mode === 'eco' ? ecoScale : mode === 'standard' ? standardScale : maxScale;
      return applyScale(target, 'reset');
    },

    /** État sérialisable pour un journal ou un tableau de bord. @returns {GovernorSnapshot} */
    describe() {
      return {
        mode,
        source,
        renderScale: scale,
        minScale,
        maxScale: activeMaxScale(),
        dprCap: activeDprCap(),
        targetFps,
        budgetMs,
        smoothedMs: source === 'gpu' ? (emaGpuMs >= 0 ? emaGpuMs : null) : source === 'raf' ? (emaRafMs >= 0 ? emaRafMs : null) : null,
        hidden,
        changes,
        suppressed,
      };
    },
  };
}
