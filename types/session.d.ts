/**
 * Un device qui survit à sa perte. La session garde le device courant, repère sa perte, en ouvre
 * un autre et rappelle `build` pour recréer les ressources. D'après la reprise de Cosmos (états,
 * device prêté ou possédé) et le coordinateur de Type-GPU (générations, budget, signal d'arrêt).
 */
import { openDevice } from './capability.js';
export type SessionState = 'building' | 'ready' | 'recovering' | 'required' | 'error' | 'destroyed';
export type DeviceLoss = {
    message: string;
    reason: string | null;
    generation: number;
    simulated: boolean;
};
export type BuildContext = {
    device: GPUDevice;
    generation: number;
    signal: AbortSignal;
};
export type SessionOptions = {
    /**
     * Besoins passés à `openDevice`.
     */
    request?: Parameters<typeof openDevice>[0];
    /**
     * Remplace `openDevice`. Doit demander un nouvel adaptateur à chaque appel.
     */
    acquire?: () => Promise<GPUDevice>;
    /**
     * Device prêté : la session ne le détruit pas et ne le remplace pas.
     */
    device?: GPUDevice;
    /**
     * Crée toutes les ressources GPU. Rappelé après chaque perte.
     */
    build?: (context: BuildContext) => unknown;
    autoRecover?: boolean;
    /**
     * Pertes réparées par fenêtre, pour ne pas boucler sur un shader qui tue le GPU.
     */
    maxLosses?: number;
    windowMs?: number;
    /**
     * Attente avant chaque demande de device : juste après une panne, l'adaptateur peut manquer.
     */
    retryDelaysMs?: number[];
    onState?: (state: SessionState, session: DeviceSession) => void;
    onLost?: (loss: DeviceLoss) => void;
    /**
     * Erreur GPU non capturée.
     */
    onError?: (error: {
        type: string;
        message: string;
        generation: number;
    }) => void;
};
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
export declare class DeviceSession {
    #private;
    /** @type {SessionState} */ state: SessionState;
    /** Nombre de devices installés. Change à chaque reprise. */
    generation: number;
    /** @type {DeviceLoss | null} */ lastLoss: DeviceLoss | null;
    /** @type {Error | null} */ error: Error | null;
    lossCount: number;
    /** Passer par `createDeviceSession`. @param {SessionOptions} options */
    constructor(options: SessionOptions);
    /** Device courant. Le relire à chaque image, ne pas le garder. */
    get device(): GPUDevice;
    get ownsDevice(): boolean;
    /** État sérialisable. */
    describe(): {
        state: SessionState;
        generation: number;
        lossCount: number;
        lastLoss: DeviceLoss | null;
        error: string | null;
    };
    /** Répare après `required` ou `error`. Les appels simultanés partagent la même reprise. @returns {Promise<void>} */
    recover(): Promise<void>;
    /** Provoque une vraie perte, pour tester la reprise. Sans effet sur un device prêté. */
    simulateLoss(): boolean;
    destroy(): void;
}
/**
 * Ouvre un device, construit les ressources, puis les reconstruit après chaque perte.
 * Rejette si le premier démarrage échoue ; ensuite, tout passe par `onState`.
 * @param {SessionOptions} [options]
 */
export declare const createDeviceSession: (options?: SessionOptions) => Promise<DeviceSession>;
