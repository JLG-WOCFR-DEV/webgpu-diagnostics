import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyGpuTier, collectDeviceHints } from '../src/index.js';
import { classifyGpuTier as classifyDirect } from '../src/tier.js';

test('adaptateurs logiciels : classés low avec software à vrai', () => {
  for (const info of [
    { isFallbackAdapter: true },
    { vendor: 'google', architecture: 'swiftshader', description: 'SwiftShader' },
    { vendor: 'microsoft', description: 'Microsoft Basic Render Driver' },
    { description: 'llvmpipe (LLVM 17)' },
    { description: 'WARP' },
  ]) {
    const report = classifyGpuTier(info);
    assert.equal(report.tier, 'low');
    assert.equal(report.reason, 'software-adapter');
    assert.equal(report.software, true);
    assert.equal(report.dprCap, 1);
    assert.equal(report.targetFps, 30);
  }
});

test('iGPU Intel : UHD, HD Graphics, Iris, Xe-LP, gen-9/11/12lp reconnus intégrés', () => {
  for (const info of [
    { vendor: 'intel', architecture: 'gen-9', description: 'Intel(R) UHD Graphics 630' },
    { vendor: 'intel', description: 'Intel(R) HD Graphics 620' },
    { vendor: 'intel', architecture: 'gen-11', description: 'Intel(R) Iris(R) Plus Graphics' },
    { vendor: 'intel', architecture: 'gen-12lp', description: 'Intel(R) Iris(R) Xe Graphics' },
    { vendor: 'intel', architecture: 'xe-lp' },
  ]) {
    const report = classifyGpuTier(info);
    assert.deepEqual([report.tier, report.reason, report.integrated, report.software], ['low', 'intel-igpu', true, false]);
  }
  const arcIntegrated = classifyGpuTier({ vendor: 'intel', architecture: 'xe-lpg', description: 'Intel(R) Arc(TM) Graphics' });
  assert.deepEqual([arcIntegrated.tier, arcIntegrated.reason, arcIntegrated.integrated], ['medium', 'intel-igpu', true]);

  const arcDiscrete = classifyGpuTier({ vendor: 'intel', architecture: 'xe-hpg', description: 'Intel(R) Arc(TM) A770 Graphics' });
  assert.deepEqual([arcDiscrete.tier, arcDiscrete.reason, arcDiscrete.integrated], ['high', 'modern-dgpu', false]);
});

test('AMD : distingue 780M et iGPU Radeon de RX 7800 XT et RX 580', () => {
  const apu780m = classifyGpuTier({ vendor: 'amd', architecture: 'rdna-3', description: 'AMD Radeon(TM) 780M Graphics' });
  assert.deepEqual([apu780m.tier, apu780m.reason, apu780m.integrated, apu780m.dprCap, apu780m.targetFps], ['medium', 'amd-igpu', true, 1.5, 60]);

  const apu890m = classifyGpuTier({ vendor: 'amd', description: 'AMD Radeon 890M' });
  assert.deepEqual([apu890m.tier, apu890m.integrated], ['medium', true]);

  for (const info of [
    { vendor: 'amd', description: 'AMD Radeon(TM) Graphics' },
    { vendor: 'amd', description: 'AMD Radeon Vega 8 Graphics' },
    { vendor: 'amd', description: 'AMD Radeon 610M' },
    { vendor: 'amd', description: 'AMD Ryzen APU' },
  ]) {
    const weak = classifyGpuTier(info);
    assert.deepEqual([weak.tier, weak.reason, weak.integrated], ['low', 'amd-igpu', true]);
  }

  for (const description of ['AMD Radeon RX 7800 XT', 'AMD Radeon RX 6700 XT', 'AMD Radeon RX 9070 XT']) {
    const modern = classifyGpuTier({ vendor: 'amd', architecture: 'rdna-3', description });
    assert.deepEqual([modern.tier, modern.reason, modern.integrated, modern.dprCap], ['high', 'modern-dgpu', false, 2]);
  }

  for (const description of ['AMD Radeon RX 460', 'AMD Radeon RX 580']) {
    const modest = classifyGpuTier({ vendor: 'amd', description });
    assert.deepEqual([modest.tier, modest.reason, modest.integrated], ['medium', 'modest-dgpu', false]);
  }
});

test('NVIDIA : distingue GTX 1070 et cartes anciennes de RTX 4080', () => {
  for (const info of [
    { vendor: 'nvidia', architecture: 'pascal', description: 'NVIDIA GeForce GTX 1070' },
    { vendor: 'nvidia', description: 'NVIDIA GeForce GTX 1060 6GB' },
    { vendor: 'nvidia', description: 'NVIDIA GeForce GTX 1050 Ti' },
  ]) {
    const report = classifyGpuTier(info);
    assert.deepEqual([report.tier, report.reason, report.integrated], ['medium', 'modest-dgpu', false]);
  }

  for (const description of ['NVIDIA GeForce GTX 970', 'NVIDIA GeForce GTX 750 Ti', 'NVIDIA GeForce GT 1030', 'NVIDIA GeForce MX350']) {
    const legacy = classifyGpuTier({ vendor: 'nvidia', description });
    assert.deepEqual([legacy.tier, legacy.reason, legacy.integrated], ['low', 'legacy-gpu', false]);
  }

  const rtx = classifyGpuTier({ vendor: 'nvidia', architecture: 'lovelace', description: 'NVIDIA GeForce RTX 4080' });
  assert.deepEqual(rtx, { tier: 'high', reason: 'modern-dgpu', dprCap: 2, targetFps: 60, software: false, integrated: false, mobile: false });
});

test('Apple Silicon et mobiles : M4 en high, Adreno/Mali/iPhone en low', () => {
  const m4 = classifyGpuTier({ vendor: 'apple', architecture: 'metal-3', description: 'Apple M4' });
  assert.deepEqual(m4, { tier: 'high', reason: 'apple-silicon', dprCap: 2, targetFps: 60, software: false, integrated: true, mobile: false });

  const iphone = classifyGpuTier({ vendor: 'apple', architecture: 'metal-3' }, { coarsePointer: true, viewportWidth: 390 });
  assert.deepEqual([iphone.tier, iphone.reason, iphone.mobile, iphone.integrated], ['low', 'mobile-device', true, true]);

  for (const info of [
    { vendor: 'qualcomm', description: 'Adreno (TM) 740' },
    { vendor: 'arm', description: 'Mali-G710' },
    { vendor: 'apple', description: 'Apple A17 Pro' },
  ]) {
    const mob = classifyGpuTier(info);
    assert.deepEqual([mob.tier, mob.reason, mob.mobile, mob.integrated], ['low', 'mobile-gpu', true, true]);
  }
});

test('indices appareil : plafonnent un matériel contraint sans déclasser un poste normal', () => {
  const rtx = { vendor: 'nvidia', description: 'NVIDIA GeForce RTX 4080' };
  assert.equal(classifyGpuTier(rtx, { deviceMemory: 8, hardwareConcurrency: 16, coarsePointer: false, saveData: false }).tier, 'high');
  assert.deepEqual([classifyGpuTier(rtx, { saveData: true }).tier, classifyGpuTier(rtx, { saveData: true }).reason], ['low', 'save-data']);
  assert.deepEqual([classifyGpuTier({}, { deviceMemory: 4 }).tier, classifyGpuTier({}, { deviceMemory: 4 }).reason], ['low', 'low-memory']);
  assert.deepEqual([classifyGpuTier({}, { hardwareConcurrency: 4 }).tier, classifyGpuTier({}, { hardwareConcurrency: 4 }).reason], ['low', 'low-cpu']);
  assert.deepEqual([classifyGpuTier(null).tier, classifyGpuTier(null).reason], ['medium', 'unknown-gpu']);
  assert.equal(classifyDirect, classifyGpuTier);
});

test('collectDeviceHints : lit les indices disponibles et ne lève jamais', () => {
  const env = {
    devicePixelRatio: 2,
    innerWidth: 1440,
    navigator: { deviceMemory: 8, hardwareConcurrency: 12, connection: { saveData: true } },
    matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }),
  };
  assert.deepEqual(collectDeviceHints(env), {
    deviceMemory: 8,
    hardwareConcurrency: 12,
    dpr: 2,
    coarsePointer: false,
    reducedMotion: true,
    saveData: true,
    viewportWidth: 1440,
  });

  const hostile = {
    get navigator() { throw new Error('bloqué'); },
    matchMedia() { throw new Error('bloqué'); },
    devicePixelRatio: -1,
  };
  assert.deepEqual(collectDeviceHints(hostile), {
    deviceMemory: null,
    hardwareConcurrency: null,
    dpr: null,
    coarsePointer: false,
    reducedMotion: false,
    saveData: false,
    viewportWidth: null,
  });
  assert.equal(collectDeviceHints(null).dpr, null);
});
