export { WebGpuUnavailableError, describeProbe, isSoftwareAdapter, negotiateDevice, openDevice, probeWebGpu, readAdapterInfo, readLimits } from './capability.js';
export { createQualityGovernor } from './governor.js';
export { DeviceSession, createDeviceSession } from './session.js';
export { classifyGpuTier, collectDeviceHints } from './tier.js';
export { busyTime, createPassTimer, createStats, intervalUnion, summarizeFrame } from './timing.js';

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
