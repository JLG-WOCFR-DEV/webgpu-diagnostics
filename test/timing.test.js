import assert from 'node:assert/strict';
import test from 'node:test';
import { busyTime, createPassTimer, createStats, intervalUnion, summarizeFrame } from '../src/index.js';
import { createThreePassTimer, passKey } from '../src/three.js';

const pass = (label, start, end, kind = 'render') => ({ label, kind, start, end });

test('union : recouvrement, inclusion, trou, désordre', () => {
  assert.equal(intervalUnion([[1, 5], [4, 7]]), 6);
  assert.equal(intervalUnion([[1, 9], [2, 3]]), 8);
  assert.equal(intervalUnion([[6, 8], [1, 3]]), 4);
  assert.equal(intervalUnion([]), 0);
});

test('image : total sans double compte, départs relatifs, passes invalides écartées', () => {
  const time = summarizeFrame([pass('a', 10, 14), pass('b', 12, 15), pass('courte', 15, 15), pass('jamais écrite', 0, 3), pass('inversée', 9, 8), pass('périmée', 1, 20_000)]);
  assert.deepEqual([time.busyMs, time.sumMs, time.dropped], [5, 7, 3]);
  assert.deepEqual(time.passes.map(({ label, startMs, ms }) => [label, startMs, ms]), [['a', 0, 4], ['b', 2, 3], ['courte', 5, 0]]);
  assert.equal(summarizeFrame([pass('x', 0, 0)]), null);
});

test('statistiques : fenêtre glissante, valeurs folles ignorées', () => {
  const stats = createStats(3);
  assert.deepEqual(stats.read(), { count: 0, median: null, p95: null, max: null });
  for (const value of [100, 1, 2, NaN, 3]) stats.add(value);
  assert.deepEqual(stats.read(), { count: 3, median: 2, p95: 3, max: 3 });
});

test('sans timestamp-query : tout reste appelable, rien n’est créé', async () => {
  const timer = createPassTimer({ features: new Set() }), frame = timer.beginFrame();
  assert.deepEqual([timer.supported, frame.measuring, frame.pass('a')], [false, false, undefined]);
  frame.resolve({});
  assert.equal(await frame.read(), null);
  timer.destroy();
});

function timerDevice(stamps, { fail = false } = {}) {
  const pending = [];
  const buffer = () => ({ destroy() {}, unmap() {}, mapAsync: () => new Promise((resolve, reject) => pending.push(fail ? reject : resolve)),
    getMappedRange: (_offset, size) => new BigUint64Array(stamps.slice(0, size / 8)).buffer });
  return { pending, features: new Set(['timestamp-query']), createQuerySet: () => ({ destroy() {} }), createBuffer: buffer };
}
const encoder = { resolveQuerySet() {}, copyBufferToBuffer() {} };

test('lecture : précision gardée sur de grands horodatages', async () => {
  const base = 9_007_199_254_740_993_000n; // Au-delà de 2^53 : converti brut, l'écart serait faux.
  const device = timerDevice([base, base + 2_000_001n, base + 1_000_000n, base + 3_000_000n]);
  const timer = createPassTimer(device), frame = timer.beginFrame();
  assert.deepEqual([frame.pass('a').endOfPassWriteIndex, frame.pass('b', 'compute').beginningOfPassWriteIndex], [1, 2]);
  frame.resolve(encoder);
  const reading = frame.read();
  device.pending.shift()();
  const time = await reading;
  assert.ok(Math.abs(time.busyMs - 3) < 1e-9 && Math.abs(time.passes[0].ms - 2.000001) < 1e-9);
});

test('lectures en vol : image sautée, puis emplacement repris même après un échec', async () => {
  const device = timerDevice([], { fail: true }), timer = createPassTimer(device, { slots: 1, maxPasses: 1 });
  const first = timer.beginFrame();
  first.pass('a');
  assert.equal(first.pass('de trop'), undefined);
  first.resolve(encoder);
  const reading = first.read();
  assert.equal(timer.beginFrame().measuring, false);
  device.pending.shift()(new Error('perdu'));
  assert.equal(await reading, null);
  assert.deepEqual(timer.metrics, { measured: 0, skippedFrames: 1, ignoredPasses: 1, failedReads: 1 });
  const next = timer.beginFrame();
  assert.equal(next.measuring, true);
  next.cancel();
  assert.equal(timer.beginFrame().measuring, true);
});

test('encodeur suivi : chaque passe est chronométrée sous son étiquette et sa phase', async () => {
  const device = timerDevice([1n, 5n, 3n, 7n, 6n, 9n].map((ms) => ms * 1_000_000n)), timer = createPassTimer(device, { maxPasses: 3 });
  const opened = [], native = { ...encoder, beginRenderPass(d) { opened.push([this === native, d]); }, beginComputePass(d) { opened.push([this === native, d]); } };
  const frame = timer.beginFrame();
  assert.equal(frame.track(native), native);
  const shared = { label: 'grille', timestampWrites: 'ancien' };
  frame.phase('pas');
  native.beginComputePass(shared);
  native.beginComputePass();
  frame.phase('image');
  native.beginRenderPass({ label: 'scène' });
  native.beginRenderPass({ label: 'de trop' });
  assert.deepEqual(opened.map(([self, d]) => [self, d.timestampWrites?.beginningOfPassWriteIndex]), [[true, 0], [true, 2], [true, 4], [true, undefined]]);
  assert.equal(shared.timestampWrites, 'ancien');
  frame.resolve(native);
  const reading = frame.read();
  device.pending.shift()();
  const time = await reading;
  assert.deepEqual(time.passes.map(({ label, kind, phase }) => [label, kind, phase]), [['grille', 'compute', 'pas'], ['calcul', 'compute', 'pas'], ['scène', 'render', 'image']]);
  assert.deepEqual([time.dropped, time.busyMs, busyTime(time.passes.filter((p) => p.phase === 'pas')), busyTime([])], [1, 8, 6, 0]);
  const idle = createPassTimer({ features: new Set() }).beginFrame(), untouched = {};
  idle.phase('pas');
  assert.deepEqual(Object.keys(idle.track(untouched)), []);
});

test('passe vide sans horodatage : laissée de côté ; passe qui travaille : comptée perdue', async () => {
  const ms = 1_000_000n, run = async (work) => {
    const device = timerDevice([2n * ms, 5n * ms, 5n * ms, 0n]), frame = createPassTimer(device).beginFrame(), drawn = [];
    class Pass { draw(...args) { drawn.push(args); } }
    const native = { ...encoder, beginRenderPass: () => new Pass() };
    frame.track(native);
    native.beginRenderPass({ label: 'scène' }).draw(3);
    const second = native.beginRenderPass({ label: 'lumière' });
    if (work) { second.draw(6, 2); second.draw(1); assert.equal(Object.keys(second).length, 0); }
    frame.resolve(native);
    const reading = frame.read();
    device.pending.shift()();
    return { time: await reading, drawn };
  };
  const empty = await run(false), lost = await run(true);
  assert.deepEqual([empty.time.dropped, empty.time.passes.map(({ label }) => label), empty.time.busyMs], [0, ['scène'], 3]);
  assert.equal(lost.time.dropped, 1);
  assert.deepEqual(lost.drawn, [[3], [6, 2], [1]]);
});

function threeRenderer(results) {
  class Backend {
    isWebGPUBackend = true; hasTimestamp = true;
    beginTimer() { return {}; }
    async endTimer() { return results.shift(); }
    initTimestampQuery() { return 'natif'; }
    getTimestampUID(context) { return context.uid; }
    resolveTimestamps() {}
  }
  return { backend: new Backend() };
}

test('Three : une image par sample(), clé stable, méthode d’origine rendue', async () => {
  const renderer = threeRenderer([{ start: 5, end: 9, delta: 4 }, { start: 7, end: 10, delta: 3 }]), { backend } = renderer, frames = [];
  const timer = createThreePassTimer(renderer, { onFrame: (time) => frames.push(time) });
  timer.sample();
  assert.equal(backend.initTimestampQuery({ uid: 'r:3:12:f840' }), 'natif');
  backend.initTimestampQuery({ uid: 'c:1:f840', isComputeNode: true, name: 'houle' });
  timer.sample();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(frames[0].busyMs, 5);
  assert.deepEqual(frames[0].passes.map(({ label, kind }) => [label, kind]), [['r:3:12', 'render'], ['houle', 'compute']]);
  timer.destroy();
  assert.equal(Object.hasOwn(backend, 'initTimestampQuery'), false);
  assert.equal(passKey('r:3:12:f840'), 'r:3:12');
});

test('Three : lecture perdue, image écartée ; Three trop ancien, sans effet', async () => {
  const renderer = threeRenderer([null, { start: 1, end: 2, delta: 1 }]);
  const timer = createThreePassTimer(renderer, { onFrame: () => assert.fail('image partielle') });
  timer.sample(); renderer.backend.initTimestampQuery({}); renderer.backend.initTimestampQuery({}); timer.sample();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(timer.metrics.lostFrames, 1);
  const old = createThreePassTimer({ backend: { isWebGPUBackend: true } });
  old.sample(); old.destroy();
  assert.equal(old.supported, false);
});

test('Three : contexte rendu avec l’image, images vides et illisibles signalées, étiquette au choix', async () => {
  const renderer = threeRenderer([{ start: 1, end: 2, delta: 1 }, null]), { backend } = renderer, seen = [];
  const timer = createThreePassTimer(renderer, { labelOf: (uid, _context, kind) => `${kind}/${uid}`,
    onFrame: (time, context) => seen.push([context, time.passes[0].label]), onLost: (reason, context) => seen.push([context, reason]) });
  timer.sample('un'); backend.initTimestampQuery({ uid: 'x', isComputeNode: true, name: 'ignoré' });
  timer.sample('deux');
  await new Promise((resolve) => setTimeout(resolve));
  timer.sample('trois'); backend.initTimestampQuery({ uid: 'y' });
  timer.sample();
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(seen, [['un', 'compute/x'], ['deux', 'empty'], ['trois', 'unreadable']]);
  assert.equal(timer.metrics.lostFrames, 1);
});

test('encodeur suivi : passes laissées intactes, refus et perte détaillés', async () => {
  const device = timerDevice([5n, 9n, 9n, 4n].map((ms) => ms * 1_000_000n)), timer = createPassTimer(device, { maxPasses: 2 });
  const opened = [], native = { ...encoder, beginRenderPass(d) { opened.push(d); return { draw() {} }; } }, own = { label: 'autre outil', timestampWrites: {} };
  const frame = timer.beginFrame();
  frame.track(native, { skip: ({ timestampWrites }) => Boolean(timestampWrites) });
  native.beginRenderPass(own);
  for (const label of ['a', 'b', 'c']) native.beginRenderPass({ label }).draw(3);
  native.beginRenderPass({});
  assert.equal(opened[0], own);
  assert.deepEqual([frame.count, frame.ignored], [2, 2]);
  frame.resolve(native);
  const reading = frame.read();
  device.pending.shift()();
  const time = await reading;
  assert.deepEqual([frame.lost, time.dropped, time.passes.map(({ label }) => label)], [['b'], 3, ['a']]);
  const failing = timerDevice([], { fail: true }), broken = createPassTimer(failing).beginFrame();
  broken.pass('a'); broken.resolve(encoder);
  const failed = broken.read();
  failing.pending.shift()(new Error('perdu'));
  assert.equal(await failed, null);
  assert.equal(broken.error.message, 'perdu');
});
