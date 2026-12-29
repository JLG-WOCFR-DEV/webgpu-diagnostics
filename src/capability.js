/**
 * Que sait faire ce GPU, et que lui demander ? Tout vient de l'adaptateur réel, jamais du nom
 * du navigateur. D'après la sonde de Holocloth.
 */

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

export class WebGpuUnavailableError extends Error {
  /** @param {WebGpuUnavailableReason} reason @param {string} [detail] */
  constructor(reason, detail = '') {
    super(detail ? `WebGPU indisponible (${reason}) : ${detail}` : `WebGPU indisponible (${reason})`);
    this.name = 'WebGpuUnavailableError';
    this.reason = reason;
    this.detail = detail;
  }
}

/** @param {unknown} error @returns {string} */
export const errorMessage = (error) => (error instanceof Error ? error.message : String(error));

/** Copie simple de GPUAdapterInfo, qui n'est ni clonable ni sérialisable. @param {any} info @returns {AdapterInfo} */
export function readAdapterInfo(info) {
  return {
    vendor: String(info?.vendor ?? ''),
    architecture: String(info?.architecture ?? ''),
    device: String(info?.device ?? ''),
    description: String(info?.description ?? ''),
    isFallbackAdapter: info?.isFallbackAdapter === true,
  };
}

/** Toutes les limites numériques. Elles vivent sur le prototype : `Object.keys` n'en voit aucune. @param {any} limits */
export function readLimits(limits) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const name in limits) if (typeof limits[name] === 'number') out[name] = limits[name];
  return out;
}

/** @param {Partial<AdapterInfo> | null | undefined} info */
export function isSoftwareAdapter(info) {
  if (info?.isFallbackAdapter) return true;
  return /swiftshader|llvmpipe|lavapipe|software|\bwarp\b|basic render/i
    .test(`${info?.vendor ?? ''} ${info?.architecture ?? ''} ${info?.device ?? ''} ${info?.description ?? ''}`);
}

/** Les limites d'alignement se lisent à l'envers : plus petit vaut mieux. @param {string} name */
const lowerIsBetter = (name) => name.startsWith('min');

/**
 * Interroge l'adaptateur sans créer de device. Ne lève jamais : l'échec est dans `reason`.
 * @param {{ gpu?: GPU, secure?: boolean, powerPreference?: GPUPowerPreference, featureLevel?: 'core' | 'compatibility' }} [options]
 * @returns {Promise<WebGpuProbe>}
 */
export async function probeWebGpu({
  gpu = globalThis.navigator?.gpu,
  secure = globalThis.isSecureContext ?? true,
  powerPreference,
  featureLevel,
} = {}) {
  /** @param {WebGpuUnavailableReason} reason @param {string} [detail] @returns {WebGpuProbe} */
  const unavailable = (reason, detail = '') =>
    ({ status: 'unavailable', reason, detail, adapter: null, features: [], limits: {}, software: false, gpuAdapter: null });
  if (!gpu) return unavailable(secure ? 'no-webgpu-api' : 'insecure-context');
  let gpuAdapter;
  try {
    gpuAdapter = await gpu.requestAdapter({ ...(powerPreference && { powerPreference }), ...(featureLevel && { featureLevel }) });
  } catch (error) {
    return unavailable('no-adapter', errorMessage(error));
  }
  if (!gpuAdapter) return unavailable('no-adapter');
  const adapter = readAdapterInfo(gpuAdapter.info);
  return {
    status: 'ready', reason: null, detail: '', adapter,
    features: [...gpuAdapter.features].map(String).sort(),
    limits: readLimits(gpuAdapter.limits),
    software: isSoftwareAdapter(adapter),
    gpuAdapter,
  };
}

/** Version sérialisable d'une sonde, pour un journal ou un rapport. @param {WebGpuProbe} probe */
export function describeProbe({ gpuAdapter: _live, ...rest }) {
  return rest;
}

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
export function negotiateDevice(probe, { requiredFeatures = [], optionalFeatures = [], requiredLimits = {}, preferredLimits = {} } = {}) {
  const available = new Set(probe.features);
  const missing = requiredFeatures.filter((name) => !available.has(name));
  if (missing.length) throw new WebGpuUnavailableError('missing-feature', missing.join(', '));

  /** @type {Record<string, number>} */
  const limits = {};
  const tooLow = [];
  for (const [name, needed] of Object.entries(requiredLimits)) {
    const offered = probe.limits[name];
    if (offered === undefined || (lowerIsBetter(name) ? offered > needed : offered < needed)) {
      tooLow.push(`${name} : ${needed} demandé, ${offered ?? 'inconnu'} offert`);
    } else limits[name] = needed;
  }
  if (tooLow.length) throw new WebGpuUnavailableError('limit-too-low', tooLow.join(' ; '));
  for (const [name, wanted] of Object.entries(preferredLimits)) {
    const offered = probe.limits[name];
    if (offered === undefined) continue; // Limite inconnue de ce navigateur : la demander ferait échouer requestDevice.
    const pick = lowerIsBetter(name) ? Math.max : Math.min;
    const floor = limits[name];
    limits[name] = pick(wanted, offered);
    if (floor !== undefined) limits[name] = lowerIsBetter(name) ? Math.min(limits[name], floor) : Math.max(limits[name], floor);
  }
  return {
    requiredFeatures: [...new Set([...requiredFeatures, ...optionalFeatures.filter((name) => available.has(name))])],
    requiredLimits: limits,
  };
}

/**
 * Sonde, négocie et ouvre un device.
 * @param {DeviceNeeds & Parameters<typeof probeWebGpu>[0] & { allowSoftware?: boolean, label?: string }} [options]
 * @returns {Promise<{ device: GPUDevice, probe: WebGpuProbe }>}
 */
export async function openDevice({ allowSoftware = true, label, ...options } = {}) {
  const probe = await probeWebGpu(options);
  if (!probe.gpuAdapter) throw new WebGpuUnavailableError(probe.reason ?? 'no-adapter', probe.detail);
  if (probe.software && !allowSoftware) {
    throw new WebGpuUnavailableError('software-adapter', probe.adapter?.description || probe.adapter?.architecture);
  }
  const { requiredFeatures, requiredLimits } = negotiateDevice(probe, options);
  try {
    const device = await probe.gpuAdapter.requestDevice({
      ...(label && { label }),
      requiredFeatures: /** @type {GPUFeatureName[]} */ (requiredFeatures),
      requiredLimits,
    });
    return { device, probe };
  } catch (error) {
    throw new WebGpuUnavailableError('device-failed', errorMessage(error));
  }
}
