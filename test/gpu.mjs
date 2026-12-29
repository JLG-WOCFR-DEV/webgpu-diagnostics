/**
 * Contrôle sur un vrai GPU, dans un Chrome sans fenêtre : mesure de passes en WebGPU direct et avec
 * Three, puis vrai plantage du processus GPU et reprise. Sort en erreur au premier écart.
 */
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = createServer((request, response) => {
  const path = normalize(new URL(request.url, 'http://x').pathname), file = join(root, path);
  if (path === '/') {
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><script type="importmap">{"imports":{"three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>');
  } else if (/\.js$/.test(file) && existsSync(file)) {
    response.setHeader('content-type', extname(file) === '.js' ? 'text/javascript' : 'text/plain');
    createReadStream(file).pipe(response);
  } else response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
  headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error('page :', error.message));
  await page.goto(`http://localhost:${server.address().port}/`);

  const raw = await page.evaluate(async () => {
    const diag = await import('/src/index.js');
    const states = [], errors = [];
    let pipeline, target, timer;
    const session = await diag.createDeviceSession({
      request: { optionalFeatures: ['timestamp-query'], preferredLimits: { maxTextureDimension2D: 16384 } },
      onState: (state) => states.push(state), onError: (error) => errors.push(error.message),
      async build({ device }) {
        const module = device.createShaderModule({ code: `
          @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1) * 4 - 1, f32(i >> 1) * 4 - 1, 0, 1); }
          @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { var v = p.xy; for (var i = 0; i < 300; i++) { v = sin(v * 1.1 + v.yx); } return vec4f(v, 0, 1); }` });
        pipeline = await device.createRenderPipelineAsync({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format: 'rgba8unorm' }] } });
        target = () => device.createTexture({ size: [1024, 1024], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
        timer = diag.createPassTimer(device);
      },
    });
    window.session = session; window.states = states; window.errors = errors;
    window.draw = async () => {
      const frame = timer.beginFrame(), encoder = session.device.createCommandEncoder();
      for (const label of ['a', 'b', 'c', 'd']) {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target(), loadOp: 'clear', storeOp: 'store' }], timestampWrites: frame.pass(label) });
        pass.setPipeline(pipeline); pass.draw(3); pass.end();
      }
      frame.resolve(encoder);
      session.device.queue.submit([encoder.finish()]);
      return frame.read();
    };
    let time; for (let i = 0; i < 10; i++) time = await window.draw();
    return { probe: diag.describeProbe(await diag.probeWebGpu()), time, limit: session.device.limits.maxTextureDimension2D, errors };
  });
  console.log(`GPU : ${raw.probe.adapter.vendor} ${raw.probe.adapter.architecture}, texture max ${raw.limit}`);
  assert.equal(raw.probe.status, 'ready');
  assert.deepEqual(raw.errors, []);
  if (raw.time) {
    console.log(`WebGPU direct : occupé ${raw.time.busyMs.toFixed(2)} ms, somme ${raw.time.sumMs.toFixed(2)} ms, ${raw.time.passes.length} passes`);
    assert.equal(raw.time.passes.length, 4);
    assert.ok(raw.time.busyMs > 0 && raw.time.busyMs <= raw.time.sumMs + 1e-6);
  } else console.log('WebGPU direct : timestamp-query absent, mesure non vérifiée');

  const waitGeneration = (generation) => page.waitForFunction((g) => window.session.state === 'ready' && window.session.generation === g, generation, { timeout: 15_000, polling: 50 });
  await page.evaluate(() => window.session.simulateLoss());
  await waitGeneration(2);
  assert.ok(await page.evaluate(() => window.draw().then(() => true)));
  const cdp = await browser.newBrowserCDPSession();
  cdp.send('Browser.crashGpuProcess').catch(() => {});
  await waitGeneration(3);
  const after = await page.evaluate(async () => ({ time: await window.draw(), status: window.session.describe(), states: window.states, errors: window.errors }));
  console.log(`Après plantage : ${after.status.state}, device n° ${after.status.generation}, dessin ${after.time ? after.time.busyMs.toFixed(2) + ' ms' : 'fait'}`);
  assert.deepEqual(after.states, ['building', 'ready', 'recovering', 'ready', 'recovering', 'ready']);
  assert.equal(after.status.lastLoss.simulated, false);
  assert.equal(Boolean(after.time), Boolean(raw.time));

  await page.reload(); // Three repart d'un processus GPU neuf.
  const three = await page.evaluate(async () => {
    const THREE = await import('three/webgpu'), { Fn, float, instanceIndex, storage } = await import('three/tsl'), { createThreePassTimer } = await import('/src/three.js');
    const renderer = new THREE.WebGPURenderer({ trackTimestamp: true });
    renderer.setSize(512, 512);
    await renderer.init();
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100), light = new THREE.DirectionalLight();
    camera.position.z = 5; light.castShadow = true; renderer.shadowMap.enabled = true;
    const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 400, 64), new THREE.MeshStandardNodeMaterial());
    mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh, light);
    const values = storage(new THREE.StorageBufferAttribute(new Float32Array(4096), 1), 'float', 4096);
    const wave = Fn(() => { values.element(instanceIndex).assign(float(instanceIndex).sin()); })().compute(4096).setName('houle');
    const frames = [], timer = createThreePassTimer(renderer, { onFrame: (time) => frames.push(time) });
    for (let i = 0; i < 20; i++) { renderer.compute(wave); renderer.render(scene, camera); timer.sample(); await new Promise((resolve) => setTimeout(resolve, 16)); }
    // GPU partagé avec d'autres applications : la lecture peut tarder.
    for (let i = 0; i < 100 && timer.metrics.measured < 6; i++) { renderer.compute(wave); renderer.render(scene, camera); timer.sample(); await new Promise((resolve) => setTimeout(resolve, 50)); }
    timer.destroy(); renderer.render(scene, camera);
    return { revision: THREE.REVISION, supported: timer.supported, metrics: timer.metrics, frame: frames.at(-1) };
  });
  console.log(`Three r${three.revision} :`, three.supported ? `occupé ${three.frame?.busyMs.toFixed(2)} ms, somme ${three.frame?.sumMs.toFixed(2)} ms, ${three.frame?.passes.map((pass) => pass.label).join(' + ')}` : 'mesure non prise en charge', JSON.stringify(three.metrics));
  if (raw.time) {
    assert.equal(three.supported, true);
    assert.ok(three.metrics.measured > 5);
    assert.ok(three.frame.passes.some((pass) => pass.label === 'houle' && pass.kind === 'compute'));
    assert.ok(three.frame.passes.filter((pass) => pass.kind === 'render').length >= 2, 'ombre et scène');
  }
  console.log('OK');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
