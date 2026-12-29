export { WebGpuUnavailableError, describeProbe, isSoftwareAdapter, negotiateDevice, openDevice, probeWebGpu, readAdapterInfo, readLimits } from './capability.js';
export { DeviceSession, createDeviceSession } from './session.js';
export { busyTime, createPassTimer, createStats, intervalUnion, summarizeFrame } from './timing.js';

/** @typedef {import('./capability.js').AdapterInfo} AdapterInfo */
/** @typedef {import('./capability.js').DeviceNeeds} DeviceNeeds */
/** @typedef {import('./capability.js').WebGpuProbe} WebGpuProbe */
/** @typedef {import('./capability.js').WebGpuUnavailableReason} WebGpuUnavailableReason */
/** @typedef {import('./session.js').BuildContext} BuildContext */
/** @typedef {import('./session.js').DeviceLoss} DeviceLoss */
/** @typedef {import('./session.js').SessionOptions} SessionOptions */
/** @typedef {import('./session.js').SessionState} SessionState */
/** @typedef {import('./timing.js').FrameTime} FrameTime */
/** @typedef {import('./timing.js').PassKind} PassKind */
/** @typedef {import('./timing.js').PassTime} PassTime */
