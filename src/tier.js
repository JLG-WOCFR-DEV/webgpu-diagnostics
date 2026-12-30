/**
 * Classe le matériel GPU en trois niveaux (`low`, `medium`, `high`) à partir de `GPUAdapterInfo`
 * et des indices simples de l'appareil. Aucune détection de navigateur, aucune dépendance.
 */
import { isSoftwareAdapter } from './capability.js';

/** @typedef {'low' | 'medium' | 'high'} GpuTier */

/**
 * Indices légers collectés sur l'environnement courant (fenêtre ou worker).
 * @typedef {object} DeviceHints
 * @property {number | null} deviceMemory Mémoire annoncée en Go, ou `null`.
 * @property {number | null} hardwareConcurrency Fils CPU logiques, ou `null`.
 * @property {number | null} dpr Ratio de pixels courant (`devicePixelRatio`), ou `null`.
 * @property {boolean} coarsePointer Pointeur principal tactile (`pointer: coarse`).
 * @property {boolean} reducedMotion Préférence système de réduction des animations.
 * @property {boolean} saveData Mode économie de données actif.
 * @property {number | null} viewportWidth Largeur de la fenêtre en pixels CSS, ou `null`.
 */

/**
 * Résultat de la classification matérielle.
 * @typedef {object} GpuTierReport
 * @property {GpuTier} tier Niveau matériel estimé.
 * @property {string} reason Identifiant stable de la règle retenue.
 * @property {number} dprCap Plafond conseillé pour `devicePixelRatio`.
 * @property {number} targetFps Cadence cible conseillée en images par seconde.
 * @property {boolean} software Rendu logiciel (SwiftShader, WARP, llvmpipe, fallback).
 * @property {boolean} integrated GPU intégré ou SoC à mémoire unifiée.
 * @property {boolean} mobile GPU ou appareil mobile.
 */

/** @type {Record<GpuTier, { dprCap: number, targetFps: number }>} */
const TIER_DEFAULTS = {
  low: { dprCap: 1, targetFps: 30 },
  medium: { dprCap: 1.5, targetFps: 60 },
  high: { dprCap: 2, targetFps: 60 },
};

const MOBILE_GPU_RE = /\b(adreno|mali|immortalis|powervr|tegra|xclipse|maleoon|vivante|videocore|sgx|rogue)\b|\bapple\s+a\d+\b/i;
const MOBILE_VENDOR_RE = /^(qualcomm|arm|imgtec|imagination|broadcom|samsung)$/i;

const INTEL_ARC_DISCRETE_RE = /\barc\b.*\b([ab]\d{3}|pro\s+[ab]\d{2,3})\b|\b(xe2?-hpg|alchemist|battlemage)\b/i;
const INTEL_ARC_IGPU_RE = /\b(xe2?-lpg)\b|\barc\b.*\b\d{3}[vt]\b|\barc(?:\(tm\)|\s*tm)?\s+graphics\b/i;
const INTEL_IGPU_RE = /\b(uhd|hd\s*graphics|iris|xe-lp|gen-?(?:7|8|9|11|12lp|12\.1)|gma|skylake|kabylake|coffeelake|icelake|tigerlake|alderlake|raptorlake)\b/i;

const AMD_MODERN_DGPU_RE = /\brx\s*[6789]\d{3}\b|\bradeon\s+pro\s+w[6789]\d{3}\b/i;
const AMD_MODEST_DGPU_RE = /\brx\s*(?:4[6-9]0|5[4-9]0|5\d{3})\b|\brx\s*vega\s*(?:56|64)\b|\bradeon\s+vii\b/i;
const AMD_LEGACY_DGPU_RE = /\bradeon\s+(?:hd\s*[4-8]\d{3}|r[579]\s*\d{3})\b/i;
const AMD_APU_STRONG_RE = /\b(?:6[2-9]0|7\d0|8\d0)m\b|\b80[56]0s\b/i;
const AMD_IGPU_WEAK_RE = /\b610m\b|\bvega\s*(?:3|6|7|8|9|10|11)\b|\bapu\b|\bradeon(?:\(tm\)|\s*tm)?\s+graphics\b|\b(raven|picasso|renoir|lucienne|cezanne|barcelo|rembrandt|phoenix|hawk\s*point|mendocino|vangogh)\b/i;
const AMD_CONTEXT_RE = /\b(amd|radeon|ryzen|rdna|gcn)\b/i;

const NVIDIA_MODERN_RE = /\brtx\b/i;
const NVIDIA_MODERN_ARCH_RE = /\b(ampere|ada|lovelace|blackwell|hopper)\b/i;
const NVIDIA_MODEST_RE = /\bgtx\s*(?:10[5-8]0|16[356]0)[a-z]*\b|\btitan\s*(?:x|xp|v)\b|\bquadro\s*[pt]\d{3,4}\b/i;
const NVIDIA_MODEST_ARCH_RE = /\b(pascal|turing)\b/i;
const NVIDIA_LEGACY_RE = /\bgtx\s*[6-9]\d{2}[a-z]*\b|\bgt\s*\d{3,4}[a-z]*\b|\bmx\s*\d{3}[a-z]*\b|\b(kepler|maxwell|fermi)\b/i;

const APPLE_SILICON_RE = /\bapple\s+m[1-9]\b|\bmetal-[234]\b/i;

/** @template T @param {() => T} read @param {T} fallback @returns {T} */
function safeRead(read, fallback) {
  try { return read(); } catch { return fallback; }
}

/** @param {unknown} value @returns {number | null} */
function positiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Collecte les indices matériels et préférences système sans jamais lancer d'erreur.
 * @param {any} [env] Objet global (par défaut `globalThis`).
 * @returns {DeviceHints}
 */
export function collectDeviceHints(env = globalThis) {
  const nav = safeRead(() => env?.navigator, null);
  const match = (/** @type {string} */ query) =>
    Boolean(safeRead(() => env?.matchMedia?.(query)?.matches, false));
  const width = positiveNumber(safeRead(() => env?.innerWidth, null))
    ?? positiveNumber(safeRead(() => env?.screen?.width, null));
  return {
    deviceMemory: positiveNumber(safeRead(() => nav?.deviceMemory, null)),
    hardwareConcurrency: positiveNumber(safeRead(() => nav?.hardwareConcurrency, null)),
    dpr: positiveNumber(safeRead(() => env?.devicePixelRatio, null)),
    coarsePointer: match('(pointer: coarse)'),
    reducedMotion: match('(prefers-reduced-motion: reduce)'),
    saveData: Boolean(safeRead(() => nav?.connection?.saveData, false)),
    viewportWidth: width,
  };
}

/**
 * Classe un adaptateur WebGPU en niveau `low`, `medium` ou `high`.
 * Fonction pure : passer `collectDeviceHints()` dans `hints` pour tenir compte de l'appareil.
 * @param {Partial<import('./capability.js').AdapterInfo> | null | undefined} adapterInfo
 * @param {Partial<DeviceHints> & { mobile?: boolean }} [hints]
 * @returns {GpuTierReport}
 */
export function classifyGpuTier(adapterInfo, hints = {}) {
  const vendor = String(adapterInfo?.vendor ?? '').trim().toLowerCase();
  const architecture = String(adapterInfo?.architecture ?? '').trim().toLowerCase();
  const device = String(adapterInfo?.device ?? '').trim().toLowerCase();
  const description = String(adapterInfo?.description ?? '').trim().toLowerCase();
  const text = `${vendor} ${architecture} ${device} ${description}`.trim();

  const software = isSoftwareAdapter(adapterInfo);
  let mobile = Boolean(hints?.mobile || hints?.coarsePointer);
  let integrated = false;
  /** @type {GpuTier} */
  let tier = 'medium';
  let reason = 'unknown-gpu';

  if (software) {
    tier = 'low';
    reason = 'software-adapter';
  } else if (MOBILE_GPU_RE.test(text) || MOBILE_VENDOR_RE.test(vendor)) {
    tier = 'low';
    reason = 'mobile-gpu';
    integrated = true;
    mobile = true;
  } else if (vendor === 'apple' || APPLE_SILICON_RE.test(text)) {
    tier = 'high';
    reason = 'apple-silicon';
    integrated = true;
  } else if (NVIDIA_MODERN_RE.test(text) || (vendor === 'nvidia' && NVIDIA_MODERN_ARCH_RE.test(architecture))) {
    tier = 'high';
    reason = 'modern-dgpu';
  } else if (NVIDIA_LEGACY_RE.test(text)) {
    tier = 'low';
    reason = 'legacy-gpu';
  } else if (NVIDIA_MODEST_RE.test(text) || (vendor === 'nvidia' && NVIDIA_MODEST_ARCH_RE.test(architecture))) {
    tier = 'medium';
    reason = 'modest-dgpu';
  } else if (AMD_MODERN_DGPU_RE.test(text)) {
    tier = 'high';
    reason = 'modern-dgpu';
  } else if ((vendor === 'amd' || AMD_CONTEXT_RE.test(text)) && AMD_APU_STRONG_RE.test(text)) {
    tier = 'medium';
    reason = 'amd-igpu';
    integrated = true;
  } else if ((vendor === 'amd' || AMD_CONTEXT_RE.test(text)) && AMD_IGPU_WEAK_RE.test(text)) {
    tier = 'low';
    reason = 'amd-igpu';
    integrated = true;
  } else if (AMD_MODEST_DGPU_RE.test(text)) {
    tier = 'medium';
    reason = 'modest-dgpu';
  } else if (AMD_LEGACY_DGPU_RE.test(text)) {
    tier = 'low';
    reason = 'legacy-gpu';
  } else if (vendor === 'amd' && /\brdna-[234]\b/.test(architecture)) {
    tier = 'high';
    reason = 'modern-dgpu';
  } else if (vendor === 'amd' && /\b(rdna-1|gcn-[45])\b/.test(architecture)) {
    tier = 'medium';
    reason = 'modest-dgpu';
  } else if (vendor === 'amd' && /\bgcn-[123]\b/.test(architecture)) {
    tier = 'low';
    reason = 'legacy-gpu';
  } else if (INTEL_ARC_DISCRETE_RE.test(text)) {
    tier = 'high';
    reason = 'modern-dgpu';
  } else if (INTEL_ARC_IGPU_RE.test(text)) {
    tier = 'medium';
    reason = 'intel-igpu';
    integrated = true;
  } else if (INTEL_IGPU_RE.test(text)) {
    tier = 'low';
    reason = 'intel-igpu';
    integrated = true;
  } else if (/\barc\b/i.test(text)) {
    tier = 'high';
    reason = 'modern-dgpu';
  } else if (vendor === 'intel') {
    tier = 'low';
    reason = 'intel-igpu';
    integrated = true;
  }

  // Les contraintes de l'appareil peuvent abaisser le niveau, jamais le rehausser.
  if (tier !== 'low') {
    if (hints?.saveData) {
      tier = 'low';
      reason = 'save-data';
    } else if (mobile) {
      tier = 'low';
      reason = 'mobile-device';
    } else if (typeof hints?.deviceMemory === 'number' && hints.deviceMemory > 0 && hints.deviceMemory <= 4) {
      tier = 'low';
      reason = 'low-memory';
    } else if (typeof hints?.hardwareConcurrency === 'number' && hints.hardwareConcurrency > 0 && hints.hardwareConcurrency <= 4) {
      tier = 'low';
      reason = 'low-cpu';
    }
  }

  const { dprCap, targetFps } = TIER_DEFAULTS[tier];
  return { tier, reason, dprCap, targetFps, software, integrated, mobile };
}
