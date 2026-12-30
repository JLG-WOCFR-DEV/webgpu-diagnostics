import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyGpuTier, createQualityGovernor } from '../src/index.js';
import { createQualityGovernor as createDirect } from '../src/governor.js';

/** Simule une série d'échantillons réguliers et renvoie l'horodatage final. */
function feed(fn, ms, count, startNow, stepMs = 16.67) {
  let now = startNow;
  for (let i = 0; i < count; i++) {
    fn(ms, now);
    now += stepMs;
  }
  return now;
}

test('DPR 1 : descend sous 1.0 jusqu’au plancher minScale sans blocage à 1.0', () => {
  const events = [];
  const gov = createQualityGovernor({
    targetFps: 60,
    dprCap: 1,
    minScale: 0.5,
    stepDown: 0.1,
    downHoldMs: 500,
    minDownSamples: 5,
    cooldownMs: 500,
    onChange: (scale, reason) => events.push([scale, reason]),
  });

  assert.equal(gov.renderScale, 1);
  assert.equal(gov.pixelRatio(1), 1);

  // Temps GPU élevé (19 ms > 14.17 ms) : doit descendre pas à pas jusqu'à 0.5 même à DPR 1.
  let now = 0;
  for (let round = 0; round < 8; round++) {
    now = feed((ms, t) => gov.recordGpu(ms, t), 19, 45, now, 25);
  }

  assert.equal(gov.source, 'gpu');
  assert.equal(gov.renderScale, 0.5);
  assert.equal(gov.pixelRatio(1), 0.5);
  assert.equal(events.length, 5);
  assert.deepEqual(events.map(([scale]) => scale), [0.9, 0.8, 0.7, 0.6, 0.5]);
  assert.equal(createDirect, createQualityGovernor);
});

test('repli rAF sans timestamp-query : stable à 60 FPS, baisse en surcharge, remonte ensuite', () => {
  const gov = createQualityGovernor({
    targetFps: 60,
    minScale: 0.5,
    stepDown: 0.1,
    stepUp: 0.05,
    downHoldMs: 400,
    upHoldMs: 1000,
    minDownSamples: 5,
    minUpSamples: 10,
    cooldownMs: 400,
    upCooldownMs: 600,
  });

  // 60 FPS constant (16.67 ms) : ne doit jamais baisser malgré l'absence de timestamp-query.
  let now = feed((ms, t) => gov.recordFrame(ms, t), 16.67, 120, 0, 16.67);
  assert.equal(gov.source, 'raf');
  assert.equal(gov.renderScale, 1);

  // Chute à ~38 FPS (26 ms > 20 ms) : doit baisser.
  now = feed((ms, t) => gov.recordFrame(ms, t), 26, 40, now, 26);
  assert.equal(gov.renderScale, 0.9);
  assert.equal(gov.pixelRatio(1), 0.9);

  // Retour à 60 FPS constant : attend le cooldown puis remonte à 0.95 puis 1.0.
  now = feed((ms, t) => gov.recordFrame(ms, t), 16.67, 140, now, 16.67);
  assert.equal(gov.renderScale, 0.95);
  now = feed((ms, t) => gov.recordFrame(ms, t), 16.67, 140, now, 16.67);
  assert.equal(gov.renderScale, 1);
});

test('priorité GPU puis bascule automatique sur rAF si les mesures GPU s’arrêtent', () => {
  const gov = createQualityGovernor({
    targetFps: 60,
    gpuTimeoutMs: 500,
    downHoldMs: 300,
    minDownSamples: 4,
    cooldownMs: 200,
  });

  // GPU léger (5 ms) + rAF lent (25 ms) : le GPU reste prioritaire, aucune baisse.
  let now = 0;
  for (let i = 0; i < 40; i++) {
    gov.recordGpu(5, now);
    gov.recordFrame(25, now);
    now += 25;
  }
  assert.equal(gov.source, 'gpu');
  assert.equal(gov.renderScale, 1);

  // Les mesures GPU s'arrêtent : après gpuTimeoutMs, rAF prend le relais et abaisse la charge.
  now = feed((ms, t) => gov.recordFrame(ms, t), 26, 50, now, 26);
  assert.equal(gov.source, 'raf');
  assert.ok(gov.renderScale < 1);
});

test('garde anti-faux-positif : onglet caché, réveil explicite et trou de veille ne baissent pas', () => {
  const gov = createQualityGovernor({
    targetFps: 60,
    downHoldMs: 200,
    minDownSamples: 3,
    wakeGapMs: 800,
    wakeGraceMs: 1000,
    maxSampleMs: 200,
  });

  // Régime nominal.
  let now = feed((ms, t) => gov.recordFrame(ms, t), 16.67, 20, 0, 16.67);
  assert.equal(gov.renderScale, 1);

  // 1) Passage onglet caché puis retour avec rafales lentes pendant la grâce.
  gov.setHidden(true, now);
  now = feed((ms, t) => gov.recordFrame(ms, t), 80, 20, now + 20, 80);
  assert.equal(gov.renderScale, 1);
  gov.setHidden(false, now);
  now = feed((ms, t) => gov.recordFrame(ms, t), 60, 12, now + 16, 60);
  assert.equal(gov.renderScale, 1);

  // 2) Réveil explicite : pics pendant wakeGraceMs ignorés.
  now = feed((ms, t) => gov.recordFrame(ms, t), 16.67, 20, now + 500, 16.67);
  gov.notifyWake(now);
  now = feed((ms, t) => gov.recordGpu(ms, t), 30, 15, now + 20, 40);
  assert.equal(gov.renderScale, 1);

  // 3) Trou de veille non annoncé (saut de 15 s) + pic isolé de 500 ms.
  now += 15_000;
  gov.recordFrame(500, now);
  now = feed((ms, t) => gov.recordFrame(ms, t), 45, 15, now + 45, 45);
  assert.equal(gov.renderScale, 1);
  assert.ok(gov.suppressed > 20);
});

test('hystérésis, remontée réversible et anti-oscillation (backoff)', () => {
  const gov = createQualityGovernor({
    targetFps: 60,
    minScale: 0.5,
    stepDown: 0.1,
    stepUp: 0.1,
    gpuDownRatio: 0.85,
    gpuUpRatio: 0.60,
    downHoldMs: 300,
    upHoldMs: 600,
    minDownSamples: 4,
    minUpSamples: 6,
    cooldownMs: 300,
    upCooldownMs: 1000,
    oscillationWindowMs: 5000,
    maxBackoff: 4,
  });

  // Zone morte (72 % du budget = 12 ms) : ni baisse ni hausse.
  let now = feed((ms, t) => gov.recordGpu(ms, t), 12, 80, 0, 20);
  assert.equal(gov.renderScale, 1);

  // Baisse à 0.9 sous charge (16 ms).
  now = feed((ms, t) => gov.recordGpu(ms, t), 16, 25, now, 20);
  assert.equal(gov.renderScale, 0.9);

  // Charge faible (7 ms) mais encore dans upCooldownMs (1000 ms) : ne remonte pas trop tôt.
  now = feed((ms, t) => gov.recordGpu(ms, t), 7, 40, now, 20);
  assert.equal(gov.renderScale, 0.9);

  // Poursuite sous charge faible : remonte à 1.0 une fois upCooldownMs + upHoldMs écoulés.
  now = feed((ms, t) => gov.recordGpu(ms, t), 7, 60, now, 20);
  assert.equal(gov.renderScale, 1);

  // Rechute rapide dans oscillationWindowMs : baisse à 0.9 et double le délai de remontée (2000 ms).
  now = feed((ms, t) => gov.recordGpu(ms, t), 16, 25, now, 20);
  assert.equal(gov.renderScale, 0.9);

  // Après 1700 ms sous charge faible (< 2000 ms de backoff), reste à 0.9 sans osciller.
  now = feed((ms, t) => gov.recordGpu(ms, t), 7, 85, now, 20);
  assert.equal(gov.renderScale, 0.9);

  // Après le délai doublé + tenue, finit par remonter proprement.
  now = feed((ms, t) => gov.recordGpu(ms, t), 7, 60, now, 20);
  assert.equal(gov.renderScale, 1);
});

test('modes auto, eco, standard et fixed + intégration avec classifyGpuTier', () => {
  const tier = classifyGpuTier({ vendor: 'nvidia', description: 'NVIDIA GeForce GTX 1070' });
  const gov = createQualityGovernor({
    tier,
    minScale: 0.5,
    ecoScale: 0.75,
    ecoDprCap: 1,
    downHoldMs: 200,
    upHoldMs: 400,
    minDownSamples: 4,
    minUpSamples: 5,
    cooldownMs: 200,
    upCooldownMs: 300,
  });

  assert.equal(gov.targetFps, 60);
  assert.equal(gov.dprCap, 1.5);
  assert.equal(gov.pixelRatio(2), 1.5);

  // Mode eco : plafonne scale à 0.75 et dprCap à 1, baisse sous surcharge mais ne dépasse pas 0.75.
  assert.equal(gov.setMode('eco'), true);
  assert.deepEqual([gov.mode, gov.renderScale, gov.dprCap, gov.pixelRatio(2)], ['eco', 0.75, 1, 0.75]);
  let now = feed((ms, t) => gov.recordGpu(ms, t), 18, 25, 0, 20);
  assert.equal(gov.renderScale, 0.65);
  now = feed((ms, t) => gov.recordGpu(ms, t), 4, 80, now, 20);
  assert.equal(gov.renderScale, 0.75);

  // Mode standard : remet à 1.0 et ignore la surcharge.
  assert.equal(gov.setMode('standard'), true);
  assert.deepEqual([gov.mode, gov.renderScale, gov.dprCap], ['standard', 1, 1.5]);
  now = feed((ms, t) => gov.recordGpu(ms, t), 25, 40, now, 20);
  assert.equal(gov.renderScale, 1);

  // Mode fixed : verrouille une échelle choisie, même sous charge.
  assert.equal(gov.setMode('fixed', 0.8), true);
  now = feed((ms, t) => gov.recordGpu(ms, t), 25, 40, now, 20);
  assert.equal(gov.renderScale, 0.8);
  assert.equal(gov.setScale(0.6), true);
  assert.equal(gov.renderScale, 0.6);

  // Sérialisation et reset.
  const snap = JSON.parse(JSON.stringify(gov.describe()));
  assert.deepEqual([snap.mode, snap.renderScale, snap.minScale], ['fixed', 0.6, 0.5]);
  gov.setMode('auto');
  assert.equal(gov.reset(now), true);
  assert.equal(gov.renderScale, 1);
});
