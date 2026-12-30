/**
 * Gouverneur adaptatif de qualité, réversible et sans allocation par image.
 * Utilise les mesures GPU (`timestamp-query`) quand elles arrivent, et bascule automatiquement
 * sur les intervalles CPU/rAF quand `timestamp-query` est absent ou muet.
 */
export type GovernorMode = 'auto' | 'eco' | 'standard' | 'fixed';
export type TimingSource = 'none' | 'gpu' | 'raf';
export type GovernorChangeReason = 'down' | 'up' | 'mode' | 'manual' | 'reset';
export type GovernorOptions = {
    /**
     * Mode de pilotage (`auto` par défaut).
     */
    mode?: GovernorMode;
    /**
     * Rapport issu de `classifyGpuTier`.
     */
    tier?: {
        dprCap?: number;
        targetFps?: number;
    };
    /**
     * Cadence cible en images par seconde (60 par défaut).
     */
    targetFps?: number;
    /**
     * Plafond DPR nominal (2 par défaut).
     */
    dprCap?: number;
    /**
     * Plancher `renderScale`, autorisé sous 1.0 même à DPR 1 (0.5 par défaut).
     */
    minScale?: number;
    /**
     * Plafond `renderScale` en mode `auto` (1.0 par défaut).
     */
    maxScale?: number;
    /**
     * Échelle de départ.
     */
    initialScale?: number;
    /**
     * Plafond `renderScale` en mode `eco` (0.75 par défaut).
     */
    ecoScale?: number;
    /**
     * Plafond DPR en mode `eco` (1 par défaut).
     */
    ecoDprCap?: number;
    /**
     * Échelle fixe en mode `standard` (`maxScale` par défaut).
     */
    standardScale?: number;
    /**
     * Pas de baisse de `renderScale` (0.1 par défaut).
     */
    stepDown?: number;
    /**
     * Pas de remontée de `renderScale` (0.05 par défaut).
     */
    stepUp?: number;
    /**
     * Facteur de lissage exponentiel (0.2 par défaut).
     */
    emaAlpha?: number;
    /**
     * Seuil de baisse sur temps GPU, en part du budget (0.85 par défaut).
     */
    gpuDownRatio?: number;
    /**
     * Seuil de remontée sur temps GPU, en part du budget (0.60 par défaut).
     */
    gpuUpRatio?: number;
    /**
     * Seuil de baisse sur intervalle rAF, en part du budget (1.20 par défaut).
     */
    rafDownRatio?: number;
    /**
     * Seuil de remontée sur intervalle rAF, en part du budget (1.06 par défaut).
     */
    rafUpRatio?: number;
    /**
     * Durée continue au-dessus du seuil avant baisse (600 ms par défaut).
     */
    downHoldMs?: number;
    /**
     * Durée continue sous le seuil avant remontée (2500 ms par défaut).
     */
    upHoldMs?: number;
    /**
     * Échantillons consécutifs minimaux avant baisse (8 par défaut).
     */
    minDownSamples?: number;
    /**
     * Échantillons consécutifs minimaux avant remontée (30 par défaut).
     */
    minUpSamples?: number;
    /**
     * Délai minimal entre deux ajustements (1000 ms par défaut).
     */
    cooldownMs?: number;
    /**
     * Délai minimal avant remontée après une baisse (3000 ms par défaut).
     */
    upCooldownMs?: number;
    /**
     * Fenêtre détectant un aller-retour rapide (10000 ms par défaut).
     */
    oscillationWindowMs?: number;
    /**
     * Multiplicateur maximal du délai de remontée en cas d'oscillation (4 par défaut).
     */
    maxBackoff?: number;
    /**
     * Durée sans mesure GPU avant repli sur rAF (2000 ms par défaut).
     */
    gpuTimeoutMs?: number;
    /**
     * Trou temporel interprété comme réveil de veille (1000 ms par défaut).
     */
    wakeGapMs?: number;
    /**
     * Période de grâce après réveil ou retour d'onglet (1000 ms par défaut).
     */
    wakeGraceMs?: number;
    /**
     * Au-delà, l'échantillon est traité comme un pic de veille.
     */
    maxSampleMs?: number;
    /**
     * Horloge monotone en ms (`performance.now` par défaut).
     */
    clock?: () => number;
    /**
     * Rappel sur changement d'échelle.
     */
    onChange?: (scale: number, reason: GovernorChangeReason) => void;
};
export type GovernorSnapshot = {
    mode: GovernorMode;
    source: TimingSource;
    renderScale: number;
    minScale: number;
    maxScale: number;
    dprCap: number;
    targetFps: number;
    budgetMs: number;
    smoothedMs: number | null;
    hidden: boolean;
    changes: number;
    suppressed: number;
};
/**
 * Crée un gouverneur de qualité réversible, sans allocation dans la boucle de rendu.
 * @param {GovernorOptions} [options]
 */
export declare function createQualityGovernor(options?: GovernorOptions): {
    readonly mode: GovernorMode;
    readonly source: TimingSource;
    readonly renderScale: number;
    readonly minScale: number;
    readonly maxScale: number;
    readonly dprCap: number;
    readonly targetFps: number;
    readonly budgetMs: number;
    readonly smoothedMs: number | null;
    readonly hidden: boolean;
    readonly changes: number;
    readonly suppressed: number;
    /**
     * Pixel ratio effectif pour le canvas ou le renderer.
     * Descend sous 1.0 même lorsque `dpr === 1` dès que `renderScale < 1.0`.
     * @param {number} [dpr]
     */
    pixelRatio(dpr?: number): number;
    /**
     * Enregistre un temps GPU `busyMs` issu de `timestamp-query`.
     * @param {number} busyMs @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    recordGpu(busyMs: number, now?: number): boolean;
    /**
     * Enregistre un intervalle CPU/rAF en ms.
     * Prend automatiquement le relais si `timestamp-query` est absent ou muet depuis `gpuTimeoutMs`.
     * @param {number} frameMs @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    recordFrame(frameMs: number, now?: number): boolean;
    /**
     * Signale la visibilité de l'onglet (`document.hidden`).
     * Le retour au premier plan déclenche la période de grâce de réveil.
     * @param {boolean} isHidden @param {number} [now]
     */
    setHidden(isHidden: boolean, now?: number): void;
    /**
     * Signale un réveil de veille ou une reprise après pause pour éviter un faux déclenchement.
     * @param {number} [now]
     */
    notifyWake(now?: number): void;
    /**
     * Change le mode (`auto`, `eco`, `standard`, `fixed`).
     * @param {GovernorMode} nextMode @param {number} [fixedScale]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    setMode(nextMode: GovernorMode, fixedScale?: number): boolean;
    /**
     * Force manuellement `renderScale` dans `[minScale, maxScale]`.
     * @param {number} nextScale
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    setScale(nextScale: number): boolean;
    /**
     * Réinitialise les moyennes, délais et rétablit l'échelle nominale du mode courant.
     * @param {number} [now]
     * @returns {boolean} `true` si `renderScale` a changé.
     */
    reset(now?: number): boolean;
    /** État sérialisable pour un journal ou un tableau de bord. @returns {GovernorSnapshot} */
    describe(): GovernorSnapshot;
};
