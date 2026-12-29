/** GPU de laboratoire : juste ce que la sonde et la session appellent. */
export function createFakeDevice(descriptor = {}) {
  let lose;
  const listeners = new Set();
  const device = {
    descriptor, destroyed: false,
    lost: new Promise((resolve) => { lose = resolve; }),
    features: new Set(descriptor.requiredFeatures),
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    destroy() { device.destroyed = true; lose({ reason: 'destroyed', message: 'destroy()' }); },
    crash(message = 'GPU planté') { lose({ reason: 'unknown', message }); },
    emitError(error) { for (const listener of listeners) listener({ error }); },
    get listenerCount() { return listeners.size; },
  };
  return device;
}

class FakeLimits { get maxTextureDimension2D() { return 8192; } get maxBufferSize() { return 1000; } get minUniformBufferOffsetAlignment() { return 256; } }
for (const name of ['maxTextureDimension2D', 'maxBufferSize', 'minUniformBufferOffsetAlignment']) {
  Object.defineProperty(FakeLimits.prototype, name, { enumerable: true });
}

export function createFakeGpu({ info = { vendor: 'apple', architecture: 'metal-3' }, features = ['timestamp-query', 'shader-f16'], failDevice } = {}) {
  const gpu = {
    devices: [], requests: [],
    async requestAdapter(options) {
      gpu.requests.push(options);
      return { info, features: new Set(features), limits: new FakeLimits(), async requestDevice(descriptor) {
        if (failDevice) throw new Error(failDevice);
        const device = createFakeDevice(descriptor);
        gpu.devices.push(device);
        return device;
      } };
    },
  };
  return gpu;
}

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
