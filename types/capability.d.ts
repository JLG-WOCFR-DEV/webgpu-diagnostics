/**
 * Que sait faire ce GPU, et que lui demander ? Tout vient de l'adaptateur réel, jamais du nom
 * du navigateur. D'après la sonde de Holocloth.
 */
export type WebGpuUnavailableReason = 'insecure-context' | 'no-webgpu-api' | 'no-adapter' | 'software-adapter' | 'missing-feature' | 'limit-too-low' | 'device-failed';
export type AdapterInfo = {
    vendor: string;
    architecture: string;
    device: string;
    description: string;
    isFallbackAdapter: boolean;
};
export type WebGpuProbe = {
    status: 'ready' | 'unavailable';
    reason: WebGpuUnavailableReason | null;
    detail: string;
    adapter: AdapterInfo | null;
    features: string[];
    limits: Record<string, number>;
    /**
     * Rendu logiciel : image juste, vitesse non représentative.
     */
    software: boolean;
    /**
     * Objet vivant, absent de `describeProbe`.
     */
    gpuAdapter: GPUAdapter | null;
};
/**
 * Identifiants stables : l'interface et les tests s'appuient dessus, jamais sur le texte du navigateur.
 * @typedef {'insecure-context' | 'no-webgpu-api' | 'no-adapter' | 'software-adapter' | 'missing-feature' | 'limit-too-low' | 'device-failed'} WebGpuUnavailableReason
 */
/** @typedef {{ vendor: string, architecture: string, device: string, description: string, isFallbackAdapter: boolean }} AdapterInfo */
/**
 * @typedef {object} WebGpuProbe
 * @property {'ready' | 'unavailable'} status
 * @property {WebGpuUnavailableReason | null} reason
 * @property {string} detail
 * @property {AdapterInfo | null} adapter
 * @property {string[]} features
 * @property {Record<string, number>} limits
 * @property {boolean} software Rendu logiciel : image juste, vitesse non représentative.
 * @property {GPUAdapter | null} gpuAdapter Objet vivant, absent de `describeProbe`.
 */
export declare class WebGpuUnavailableError extends Error {
    reason: WebGpuUnavailableReason;
    detail: string;
    /** @param {WebGpuUnavailableReason} reason @param {string} [detail] */
    constructor(reason: WebGpuUnavailableReason, detail?: string);
}
/** @param {unknown} error @returns {string} */
export declare const errorMessage: (error: unknown) => string;
/** Copie simple de GPUAdapterInfo, qui n'est ni clonable ni sérialisable. @param {any} info @returns {AdapterInfo} */
export declare function readAdapterInfo(info: any): AdapterInfo;
/** Toutes les limites numériques. Elles vivent sur le prototype : `Object.keys` n'en voit aucune. @param {any} limits */
export declare function readLimits(limits: any): Record<string, number>;
/** @param {Partial<AdapterInfo> | null | undefined} info */
export declare function isSoftwareAdapter(info: Partial<AdapterInfo> | null | undefined): boolean;
/**
 * Interroge l'adaptateur sans créer de device. Ne lève jamais : l'échec est dans `reason`.
 * @param {{ gpu?: GPU, secure?: boolean, powerPreference?: GPUPowerPreference, featureLevel?: 'core' | 'compatibility' }} [options]
 * @returns {Promise<WebGpuProbe>}
 */
export declare function probeWebGpu({ gpu, secure, powerPreference, featureLevel, }?: {
    gpu?: GPU;
    secure?: boolean;
    powerPreference?: GPUPowerPreference;
    featureLevel?: 'core' | 'compatibility';
}): Promise<WebGpuProbe>;
/** Version sérialisable d'une sonde, pour un journal ou un rapport. @param {WebGpuProbe} probe */
export declare function describeProbe({ gpuAdapter: _live, ...rest }: WebGpuProbe): {
    status: 'ready' | 'unavailable';
    reason: WebGpuUnavailableReason | null;
    detail: string;
    adapter: AdapterInfo | null;
    features: string[];
    limits: Record<string, number>;
    software: boolean;
};
export type DeviceNeeds = {
    /**
     * Sans elles, l'application ne marche pas.
     */
    requiredFeatures?: string[];
    /**
     * Prises si présentes. À relire sur `device.features`.
     */
    optionalFeatures?: string[];
    /**
     * Minimum vital.
     */
    requiredLimits?: Record<string, number>;
    /**
     * Souhait, ramené à ce que le GPU offre.
     */
    preferredLimits?: Record<string, number>;
};
/**
 * @typedef {object} DeviceNeeds
 * @property {string[]} [requiredFeatures] Sans elles, l'application ne marche pas.
 * @property {string[]} [optionalFeatures] Prises si présentes. À relire sur `device.features`.
 * @property {Record<string, number>} [requiredLimits] Minimum vital.
 * @property {Record<string, number>} [preferredLimits] Souhait, ramené à ce que le GPU offre.
 */
/**
 * Demande juste : ce dont l'application se sert, pas le maximum du GPU. Demander le maximum
 * masque sur une bonne machine les défauts qui casseront sur une petite.
 * @param {Pick<WebGpuProbe, 'features' | 'limits'>} probe
 * @param {DeviceNeeds} [needs]
 * @returns {{ requiredFeatures: string[], requiredLimits: Record<string, number> }}
 */
export declare function negotiateDevice(probe: Pick<WebGpuProbe, 'features' | 'limits'>, { requiredFeatures, optionalFeatures, requiredLimits, preferredLimits }?: DeviceNeeds): {
    requiredFeatures: string[];
    requiredLimits: Record<string, number>;
};
/**
 * Sonde, négocie et ouvre un device.
 * @param {DeviceNeeds & Parameters<typeof probeWebGpu>[0] & { allowSoftware?: boolean, label?: string }} [options]
 * @returns {Promise<{ device: GPUDevice, probe: WebGpuProbe }>}
 */
export declare function openDevice({ allowSoftware, label, ...options }?: DeviceNeeds & Parameters<typeof probeWebGpu>[0] & {
    allowSoftware?: boolean;
    label?: string;
}): Promise<{
    device: GPUDevice;
    probe: WebGpuProbe;
}>;
