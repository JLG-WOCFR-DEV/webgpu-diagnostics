export { WebGpuUnavailableError, describeProbe, isSoftwareAdapter, negotiateDevice, openDevice, probeWebGpu, readAdapterInfo, readLimits } from './capability.js';
export { DeviceSession, createDeviceSession } from './session.js';
export { busyTime, createPassTimer, createStats, intervalUnion, summarizeFrame } from './timing.js';
export type AdapterInfo = import('./capability.js').AdapterInfo;
export type DeviceNeeds = import('./capability.js').DeviceNeeds;
export type WebGpuProbe = import('./capability.js').WebGpuProbe;
export type WebGpuUnavailableReason = import('./capability.js').WebGpuUnavailableReason;
export type BuildContext = import('./session.js').BuildContext;
export type DeviceLoss = import('./session.js').DeviceLoss;
export type SessionOptions = import('./session.js').SessionOptions;
export type SessionState = import('./session.js').SessionState;
export type FrameTime = import('./timing.js').FrameTime;
export type PassKind = import('./timing.js').PassKind;
export type PassTime = import('./timing.js').PassTime;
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
