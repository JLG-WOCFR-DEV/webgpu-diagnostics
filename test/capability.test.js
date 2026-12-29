import assert from 'node:assert/strict';
import test from 'node:test';
import { describeProbe, isSoftwareAdapter, negotiateDevice, openDevice, probeWebGpu } from '../src/index.js';
import { createFakeGpu } from './fake-gpu.js';

const reason = (expected) => (error) => error.name === 'WebGpuUnavailableError' && error.reason === expected;

test('sonde : chaque échec a une raison stable et ne lève pas', async () => {
  assert.equal((await probeWebGpu({ gpu: null, secure: true })).reason, 'no-webgpu-api');
  assert.equal((await probeWebGpu({ gpu: null, secure: false })).reason, 'insecure-context');
  assert.equal((await probeWebGpu({ gpu: { requestAdapter: async () => null } })).reason, 'no-adapter');
  const thrown = await probeWebGpu({ gpu: { requestAdapter: async () => { throw new Error('pilote'); } } });
  assert.deepEqual([thrown.reason, thrown.detail], ['no-adapter', 'pilote']);
});

test('sonde : lit les limites portées par le prototype et se sérialise', async () => {
  const probe = await probeWebGpu({ gpu: createFakeGpu(), powerPreference: 'low-power' });
  assert.equal(probe.limits.maxTextureDimension2D, 8192);
  const plain = JSON.parse(JSON.stringify(describeProbe(probe)));
  assert.equal(plain.adapter.architecture, 'metal-3');
  assert.equal('gpuAdapter' in plain, false);
});

test('rendu logiciel reconnu, sans confondre un vrai GPU', () => {
  for (const info of [{ isFallbackAdapter: true }, { architecture: 'swiftshader' }, { description: 'llvmpipe (LLVM 17)' }]) assert.equal(isSoftwareAdapter(info), true);
  for (const info of [{ vendor: 'apple' }, { vendor: 'nvidia', architecture: 'lovelace' }, null]) assert.equal(isSoftwareAdapter(info), false);
});

test('négociation : le nécessaire est exigé, le souhait est ramené au possible', () => {
  const probe = { features: ['timestamp-query'], limits: { maxBufferSize: 1000, minUniformBufferOffsetAlignment: 256 } };
  assert.deepEqual(negotiateDevice(probe, {
    requiredFeatures: ['timestamp-query'], optionalFeatures: ['shader-f16', 'timestamp-query'],
    requiredLimits: { maxBufferSize: 400 }, preferredLimits: { maxBufferSize: 5000, minUniformBufferOffsetAlignment: 32, maxInconnue: 3 },
  }), { requiredFeatures: ['timestamp-query'], requiredLimits: { maxBufferSize: 1000, minUniformBufferOffsetAlignment: 256 } });
  assert.deepEqual(negotiateDevice(probe), { requiredFeatures: [], requiredLimits: {} }, 'rien demandé, rien exigé');
  assert.equal(negotiateDevice(probe, { requiredLimits: { maxBufferSize: 400 }, preferredLimits: { maxBufferSize: 100 } }).requiredLimits.maxBufferSize, 400);
  assert.throws(() => negotiateDevice(probe, { requiredFeatures: ['shader-f16'] }), reason('missing-feature'));
  assert.throws(() => negotiateDevice(probe, { requiredLimits: { maxBufferSize: 1001 } }), reason('limit-too-low'));
  assert.throws(() => negotiateDevice(probe, { requiredLimits: { minUniformBufferOffsetAlignment: 128 } }), reason('limit-too-low'));
});

test('ouverture : refuse le logiciel sur demande et nomme l’échec du device', async () => {
  const software = createFakeGpu({ info: { architecture: 'swiftshader' } });
  await assert.rejects(openDevice({ gpu: software, allowSoftware: false }), reason('software-adapter'));
  assert.ok((await openDevice({ gpu: software })).device);
  await assert.rejects(openDevice({ gpu: createFakeGpu({ failDevice: 'mémoire' }) }), reason('device-failed'));
});
