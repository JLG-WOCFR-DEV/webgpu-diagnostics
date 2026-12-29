/**
 * Un device qui survit à sa perte. La session garde le device courant, repère sa perte, en ouvre
 * un autre et rappelle `build` pour recréer les ressources. D'après la reprise de Cosmos (états,
 * device prêté ou possédé) et le coordinateur de Type-GPU (générations, budget, signal d'arrêt).
 */
import { errorMessage, openDevice } from './capability.js';

/**
 * - `building` : premier device, première construction ;
 * - `ready` : on peut dessiner ;
 * - `recovering` : perte en cours de réparation ;
 * - `required` : perte que la session ne répare pas seule (device prêté ou `autoRecover: false`) ;
 * - `error` : abandon, voir `error` ; `recover()` permet de réessayer ;
 * - `destroyed` : fin.
 * @typedef {'building' | 'ready' | 'recovering' | 'required' | 'error' | 'destroyed'} SessionState
 */

const LOSS_GRACE_MS = 250;

/** @typedef {{ message: string, reason: string | null, generation: number, simulated: boolean }} DeviceLoss */
/** @typedef {{ device: GPUDevice, generation: number, signal: AbortSignal }} BuildContext */

/**
 * @typedef {object} SessionOptions
 * @property {Parameters<typeof openDevice>[0]} [request] Besoins passés à `openDevice`.
 * @property {() => Promise<GPUDevice>} [acquire] Remplace `openDevice`. Doit demander un nouvel adaptateur à chaque appel.
 * @property {GPUDevice} [device] Device prêté : la session ne le détruit pas et ne le remplace pas.
 * @property {(context: BuildContext) => unknown} [build] Crée toutes les ressources GPU. Rappelé après chaque perte.
 * @property {boolean} [autoRecover]
 * @property {number} [maxLosses] Pertes réparées par fenêtre, pour ne pas boucler sur un shader qui tue le GPU.
 * @property {number} [windowMs]
 * @property {number[]} [retryDelaysMs] Attente avant chaque demande de device : juste après une panne, l'adaptateur peut manquer.
 * @property {(state: SessionState, session: DeviceSession) => void} [onState]
 * @property {(loss: DeviceLoss) => void} [onLost]
 * @property {(error: { type: string, message: string, generation: number }) => void} [onError] Erreur GPU non capturée.
 */

export class DeviceSession {
  /** @type {SessionState} */ state = 'building';
  /** Nombre de devices installés. Change à chaque reprise. */
  generation = 0;
  /** @type {DeviceLoss | null} */ lastLoss = null;
  /** @type {Error | null} */ error = null;
  lossCount = 0;
  /** @type {GPUDevice | null} */ #device = null;
  /** @type {SessionOptions} */ #options;
  /** @type {AbortController | null} */ #controller = null;
  /** @type {Promise<void> | null} */ #running = null;
  /** @type {number[]} */ #lossTimes = [];
  #simulating = false;

  /** Passer par `createDeviceSession`. @param {SessionOptions} options */
  constructor(options) { this.#options = options; }

  /** Device courant. Le relire à chaque image, ne pas le garder. */
  get device() {
    if (!this.#device) throw new Error(`Aucun device WebGPU (${this.state}).`);
    return this.#device;
  }

  get ownsDevice() { return !this.#options.device; }

  /** État sérialisable. */
  describe() {
    return { state: this.state, generation: this.generation, lossCount: this.lossCount, lastLoss: this.lastLoss,
      error: this.error && errorMessage(this.error) };
  }

  /** Répare après `required` ou `error`. Les appels simultanés partagent la même reprise. @returns {Promise<void>} */
  recover() {
    if (this.state === 'destroyed') return Promise.reject(new Error('Session WebGPU détruite.'));
    if (!this.ownsDevice) return Promise.reject(new Error('Device prêté : son propriétaire doit en fournir un autre à une nouvelle session.'));
    if (this.#running) return this.#running;
    if (this.state === 'ready') return Promise.resolve();
    this.#lossTimes = []; // Décision explicite : le budget repart de zéro.
    return this.#start('recovering');
  }

  /** Provoque une vraie perte, pour tester la reprise. Sans effet sur un device prêté. */
  simulateLoss() {
    if (!this.ownsDevice || !this.#device) return false;
    this.#simulating = true;
    this.#device.destroy();
    return true;
  }

  destroy() {
    if (this.state === 'destroyed') return;
    const device = this.#device;
    this.#device = null;
    this.#controller?.abort();
    this.#setState('destroyed');
    if (this.ownsDevice) device?.destroy();
  }

  /** @internal @param {'building' | 'recovering'} state @returns {Promise<void>} */
  #start(state) {
    this.error = null;
    this.#setState(state);
    const running = this.#run(state === 'building').catch((error) => {
      if (this.state !== 'destroyed') {
        this.error = error instanceof Error ? error : new Error(String(error));
        this.#setState('error');
      }
      throw error;
    }).finally(() => { if (this.#running === running) this.#running = null; });
    this.#running = running;
    return running;
  }

  /** @internal */
  static async create(/** @type {SessionOptions} */ options) {
    const session = new DeviceSession(options);
    try { await session.#start('building'); } catch (error) { session.destroy(); throw error; }
    return session;
  }

  /** @param {boolean} first */
  async #run(first) {
    for (;;) {
      const device = await this.#acquire(first);
      if (this.#destroyed) { if (this.ownsDevice) device.destroy(); throw new Error('Session WebGPU détruite.'); }
      const generation = ++this.generation, controller = new AbortController();
      this.#device = device;
      this.#controller = controller;
      const lost = this.#watch(device, generation, controller);
      // `build` peut ne jamais se terminer si le GPU tombe pendant une compilation : la perte tranche.
      const outcome = await Promise.race([
        Promise.resolve().then(() => this.#options.build?.({ device, generation, signal: controller.signal })).then(() => 'built'),
        lost.then(() => 'lost'),
      ]).catch(async (error) => {
        // L'erreur d'un appel GPU peut précéder l'annonce de la perte qui l'a causée.
        await Promise.race([lost, new Promise((resolve) => setTimeout(resolve, LOSS_GRACE_MS))]);
        if (controller.signal.aborted) return 'lost'; // Erreur de `build` due à la perte elle-même.
        if (this.ownsDevice) this.#release();
        throw error;
      });
      if (this.#destroyed) throw new Error('Session WebGPU détruite.');
      if (outcome === 'built' && !controller.signal.aborted) { this.#setState('ready'); return; }
      await lost;
      if (!this.ownsDevice || !this.#withinBudget()) throw this.#lossError();
      this.#setState('recovering');
      first = false;
    }
  }

  get #destroyed() { return this.state === 'destroyed'; }

  /** @param {boolean} first @returns {Promise<GPUDevice>} */
  async #acquire(first) {
    const { device, acquire = async () => (await openDevice(this.#options.request)).device, retryDelaysMs = [0, 250, 1000] } = this.#options;
    if (device) return device;
    if (first) return acquire(); // Au démarrage, l'échec est une réponse : pas d'attente avant de l'afficher.
    let failure;
    for (const delay of retryDelaysMs) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (this.#destroyed) throw new Error('Session WebGPU détruite.');
      try { return await acquire(); } catch (error) { failure = error; }
    }
    throw failure ?? new Error('Aucune tentative de reprise configurée.');
  }

  /** @param {GPUDevice} device @param {number} generation @param {AbortController} controller */
  #watch(device, generation, controller) {
    /** @param {Event} event */
    const onError = (event) => {
      const error = /** @type {GPUUncapturedErrorEvent} */ (event).error;
      if (this.#device === device) this.#notify(this.#options.onError, { type: error?.constructor?.name ?? 'GPUError', message: error?.message ?? '', generation });
    };
    device.addEventListener('uncapturederror', onError);
    return device.lost.then((info) => {
      device.removeEventListener('uncapturederror', onError);
      if (this.#device !== device) return; // Remplacé ou détruit : perte attendue.
      const during = this.state === 'building' || this.state === 'recovering';
      this.#device = null;
      this.lossCount++;
      this.#lossTimes.push(performance.now());
      this.lastLoss = { message: info.message || 'Device GPU perdu', reason: info.reason ?? null, generation, simulated: this.#simulating };
      this.#simulating = false;
      controller.abort();
      this.#notify(this.#options.onLost, this.lastLoss);
      if (during || this.#destroyed) return; // `#run` reprend la main.
      if (!this.ownsDevice || this.#options.autoRecover === false) this.#setState('required');
      else if (this.#withinBudget()) this.#start('recovering').catch(() => {}); // L'échec est publié par l'état `error`.
      else { this.error = this.#lossError(); this.#setState('error'); }
    });
  }

  #withinBudget() {
    const { maxLosses = 3, windowMs = 60_000 } = this.#options, since = performance.now() - windowMs;
    this.#lossTimes = this.#lossTimes.filter((time) => time >= since);
    return this.#lossTimes.length <= maxLosses;
  }

  #lossError() { return new Error(`Device GPU perdu ${this.lossCount} fois, reprise abandonnée : ${this.lastLoss?.message}`); }

  #release() {
    const device = this.#device;
    this.#device = null;
    this.#controller?.abort();
    device?.destroy();
  }

  /** @param {SessionState} state */
  #setState(state) {
    if (this.state === state && state !== 'building') return;
    this.state = state;
    this.#notify(this.#options.onState, state, this);
  }

  /**
   * Un rappel qui échoue ne doit pas casser la reprise.
   * @template {unknown[]} A @param {((...args: A) => void) | undefined} callback @param {A} args
   */
  #notify(callback, ...args) {
    try { callback?.(...args); } catch (error) { console.error('webgpu-diagnostics :', error); }
  }
}

/**
 * Ouvre un device, construit les ressources, puis les reconstruit après chaque perte.
 * Rejette si le premier démarrage échoue ; ensuite, tout passe par `onState`.
 * @param {SessionOptions} [options]
 */
export const createDeviceSession = (options = {}) => DeviceSession.create(options);
