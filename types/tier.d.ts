export type GpuTier = 'low' | 'medium' | 'high';
export type DeviceHints = {
    /**
     * Mémoire annoncée en Go, ou `null`.
     */
    deviceMemory: number | null;
    /**
     * Fils CPU logiques, ou `null`.
     */
    hardwareConcurrency: number | null;
    /**
     * Ratio de pixels courant (`devicePixelRatio`), ou `null`.
     */
    dpr: number | null;
    /**
     * Pointeur principal tactile (`pointer: coarse`).
     */
    coarsePointer: boolean;
    /**
     * Préférence système de réduction des animations.
     */
    reducedMotion: boolean;
    /**
     * Mode économie de données actif.
     */
    saveData: boolean;
    /**
     * Largeur de la fenêtre en pixels CSS, ou `null`.
     */
    viewportWidth: number | null;
};
export type GpuTierReport = {
    /**
     * Niveau matériel estimé.
     */
    tier: GpuTier;
    /**
     * Identifiant stable de la règle retenue.
     */
    reason: string;
    /**
     * Plafond conseillé pour `devicePixelRatio`.
     */
    dprCap: number;
    /**
     * Cadence cible conseillée en images par seconde.
     */
    targetFps: number;
    /**
     * Rendu logiciel (SwiftShader, WARP, llvmpipe, fallback).
     */
    software: boolean;
    /**
     * GPU intégré ou SoC à mémoire unifiée.
     */
    integrated: boolean;
    /**
     * GPU ou appareil mobile.
     */
    mobile: boolean;
};
/**
 * Collecte les indices matériels et préférences système sans jamais lancer d'erreur.
 * @param {any} [env] Objet global (par défaut `globalThis`).
 * @returns {DeviceHints}
 */
export declare function collectDeviceHints(env?: any): DeviceHints;
/**
 * Classe un adaptateur WebGPU en niveau `low`, `medium` ou `high`.
 * Fonction pure : passer `collectDeviceHints()` dans `hints` pour tenir compte de l'appareil.
 * @param {Partial<import('./capability.js').AdapterInfo> | null | undefined} adapterInfo
 * @param {Partial<DeviceHints> & { mobile?: boolean }} [hints]
 * @returns {GpuTierReport}
 */
export declare function classifyGpuTier(adapterInfo: Partial<import('./capability.js').AdapterInfo> | null | undefined, hints?: Partial<DeviceHints> & {
    mobile?: boolean;
}): GpuTierReport;
