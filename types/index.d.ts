export { WebGpuUnavailableError, describeProbe, isSoftwareAdapter, negotiateDevice, openDevice, probeWebGpu, readAdapterInfo, readLimits } from './capability.js';
export { createQualityGovernor } from './governor.js';
export { DeviceSession, createDeviceSession } from './session.js';
export { classifyGpuTier, collectDeviceHints } from './tier.js';
export { busyTime, createPassTimer, createStats, intervalUnion, summarizeFrame } from './timing.js';
export type AdapterInfo = import('./capability.js').AdapterInfo;
export type DeviceNeeds = import('./capability.js').DeviceNeeds;
export type WebGpuProbe = import('./capability.js').WebGpuProbe;
export type WebGpuUnavailableReason = import('./capability.js').WebGpuUnavailableReason;
export type GovernorChangeReason = import('./governor.js').GovernorChangeReason;
export type GovernorMode = import('./governor.js').GovernorMode;
export type GovernorOptions = import('./governor.js').GovernorOptions;
export type GovernorSnapshot = import('./governor.js').GovernorSnapshot;
export type TimingSource = import('./governor.js').TimingSource;
export type BuildContext = import('./session.js').BuildContext;
export type DeviceLoss = import('./session.js').DeviceLoss;
export type SessionOptions = import('./session.js').SessionOptions;
export type SessionState = import('./session.js').SessionState;
export type DeviceHints = import('./tier.js').DeviceHints;
export type GpuTier = import('./tier.js').GpuTier;
export type GpuTierReport = import('./tier.js').GpuTierReport;
export type FrameTime = import('./timing.js').FrameTime;
export type PassKind = import('./timing.js').PassKind;
export type PassTime = import('./timing.js').PassTime;
/** @typedef {import('./capability.js').AdapterInfo} AdapterInfo */
/** @typedef {import('./capability.js').DeviceNeeds} DeviceNeeds */
/** @typedef {import('./capability.js').WebGpuProbe} WebGpuProbe */
/** @typedef {import('./capability.js').WebGpuUnavailableReason} WebGpuUnavailableReason */
/** @typedef {import('./governor.js').GovernorChangeReason} GovernorChangeReason */
/** @typedef {import('./governor.js').GovernorMode} GovernorMode */
/** @typedef {import('./governor.js').GovernorOptions} GovernorOptions */
/** @typedef {import('./governor.js').GovernorSnapshot} GovernorSnapshot */
/** @typedef {import('./governor.js').TimingSource} TimingSource */
/** @typedef {import('./session.js').BuildContext} BuildContext */
/** @typedef {import('./session.js').DeviceLoss} DeviceLoss */
/** @typedef {import('./session.js').SessionOptions} SessionOptions */
/** @typedef {import('./session.js').SessionState} SessionState */
/** @typedef {import('./tier.js').DeviceHints} DeviceHints */
/** @typedef {import('./tier.js').GpuTier} GpuTier */
/** @typedef {import('./tier.js').GpuTierReport} GpuTierReport */
/** @typedef {import('./timing.js').FrameTime} FrameTime */
/** @typedef {import('./timing.js').PassKind} PassKind */
/** @typedef {import('./timing.js').PassTime} PassTime */
