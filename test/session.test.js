import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeviceSession } from '../src/index.js';
import { createFakeDevice, createFakeGpu, tick } from './fake-gpu.js';

const setup = async (options = {}) => {
  const gpu = createFakeGpu(), states = [], builds = [];
  const session = await createDeviceSession({ request: { gpu }, retryDelaysMs: [0, 5], onState: (state) => states.push(state),
    build: ({ generation, device }) => { builds.push([generation, device]); }, ...options });
  return { gpu, states, builds, session };
};

test('une panne ouvre un nouveau device et rejoue build', async () => {
  const { gpu, states, builds, session } = await setup();
  const first = session.device;
  first.crash();
  await tick(10);
  assert.deepEqual(states, ['building', 'ready', 'recovering', 'ready']);
  assert.notEqual(session.device, first);
  assert.deepEqual(builds.map(([generation]) => generation), [1, 2]);
  assert.equal(gpu.requests.length, 2, 'un nouvel adaptateur est demandé');
  assert.equal(first.listenerCount, 0);
  assert.deepEqual(session.describe().lastLoss, { message: 'GPU planté', reason: 'unknown', generation: 1, simulated: false });
});

test('perte simulée signalée comme telle', async () => {
  const { session } = await setup();
  assert.equal(session.simulateLoss(), true);
  await tick(10);
  assert.equal(session.state, 'ready');
  assert.equal(session.lastLoss.simulated, true);
});

test('perte dans le même tour que « prêt » : pas oubliée', async () => {
  let crashed = false;
  const { session } = await setup({ onState: (state, current) => { if (state === 'ready' && !crashed) { crashed = true; current.device.crash(); } } });
  await tick(10);
  assert.deepEqual([session.state, session.generation], ['ready', 2]);
});

test('perte pendant build : signal levé, build bloqué abandonné, reprise menée au bout', async () => {
  const signals = [];
  const { session } = await setup({ build: ({ device, generation, signal }) => {
    signals.push(signal);
    if (generation === 1) { device.crash(); return new Promise(() => {}); }
  } });
  assert.deepEqual([session.state, session.generation, signals.map((s) => s.aborted)], ['ready', 2, [true, false]]);
});

test('erreur de build causée par une perte annoncée après elle : reprise, pas abandon', async () => {
  const { session } = await setup({ build: ({ device, generation }) => {
    if (generation === 1) { setTimeout(() => device.crash(), 20); throw new Error('Instance dropped'); }
  } });
  assert.deepEqual([session.state, session.generation], ['ready', 2]);
});

test('vraie erreur de build : rejet, device rendu', async () => {
  const gpu = createFakeGpu();
  await assert.rejects(createDeviceSession({ request: { gpu }, build: () => { throw new Error('WGSL'); } }), /WGSL/);
  assert.equal(gpu.devices[0].destroyed, true);
});

test('pertes en boucle : abandon après le budget, puis reprise manuelle', async () => {
  const { gpu, session } = await setup({ maxLosses: 2 });
  for (let i = 0; i < 3; i++) { gpu.devices.at(-1).crash(); await tick(10); }
  assert.equal(session.state, 'error');
  assert.match(session.describe().error, /3 fois/);
  assert.throws(() => session.device, /Aucun device/);
  await session.recover();
  assert.equal(session.state, 'ready');
});

test('adaptateur absent juste après la panne : nouvelle tentative', async () => {
  let calls = 0;
  const { session } = await setup({ acquire: async () => { if (++calls === 2) throw new Error('no-adapter'); return createFakeDevice(); } });
  session.device.crash();
  await tick(30);
  assert.deepEqual([session.state, calls], ['ready', 3]);
});

test('autoRecover coupé : attend recover(), appels simultanés partagés', async () => {
  const { gpu, session } = await setup({ autoRecover: false });
  session.device.crash();
  await tick(5);
  assert.equal(session.state, 'required');
  await Promise.all([session.recover(), session.recover()]);
  assert.deepEqual([session.state, gpu.devices.length], ['ready', 2]);
});

test('device prêté : jamais détruit ni remplacé', async () => {
  const device = createFakeDevice();
  const session = await createDeviceSession({ device });
  assert.equal(session.simulateLoss(), false);
  device.crash();
  await tick(5);
  assert.equal(session.state, 'required');
  await assert.rejects(session.recover(), /propriétaire/);
  session.destroy();
  assert.equal(device.destroyed, false);
});

test('destruction : silencieuse, même pendant une reprise', async () => {
  let release;
  const { session, states, gpu } = await setup({ acquire: undefined, onLost: () => assert.fail('destroy() n’est pas une panne') });
  session.destroy();
  await tick(5);
  assert.deepEqual(states.at(-1), 'destroyed');
  assert.equal(gpu.devices[0].destroyed, true);

  let calls = 0; const late = createFakeDevice();
  const other = await createDeviceSession({ acquire: () => (++calls === 1 ? Promise.resolve(createFakeDevice()) : new Promise((resolve) => { release = resolve; })) });
  other.device.crash();
  await tick(5);
  other.destroy();
  release(late);
  await tick(5);
  assert.deepEqual([other.state, late.destroyed], ['destroyed', true], 'le device arrivé trop tard est rendu');
});

test('erreurs non capturées relayées ; un rappel qui lève ne casse rien', async (t) => {
  t.mock.method(console, 'error', () => {});
  const errors = [];
  const { session } = await setup({ onError: (error) => errors.push(error), onLost: () => { throw new Error('rappel'); } });
  session.device.emitError(new TypeError('bind group'));
  assert.deepEqual(errors, [{ type: 'TypeError', message: 'bind group', generation: 1 }]);
  session.device.crash();
  await tick(10);
  assert.equal(session.state, 'ready');
});
