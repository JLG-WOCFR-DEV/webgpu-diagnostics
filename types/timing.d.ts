/**
 * Temps GPU d'une image. Sur un GPU à tuiles (Apple, Adreno, Mali) les passes se recouvrent :
 * additionner leurs durées surestime le total (×2 à ×3 mesuré dans Ocean, ×5,9 dans Type-GPU).
 * Le total est donc l'union des intervalles.
 */
export type PassKind = 'render' | 'compute';
export type PassTime = {
    label: string;
    kind: PassKind;
    phase?: string;
    startMs: number;
    ms: number;
};
export type FrameTime = {
    /**
     * Temps où le GPU travaille. À comparer au budget de l'image.
     */
    busyMs: number;
    /**
     * Somme des passes. Pour répartir un coût, jamais comme total.
     */
    sumMs: number;
    passes: PassTime[];
    /**
     * Passes non comptées : horodatages absents, inversés ou périmés, ou au-delà de `maxPasses`.
     * Au-dessus de zéro, `busyMs` est un minimum.
     */
    dropped: number;
};
/** Longueur de l'union d'intervalles [début, fin], dans l'unité reçue. @param {readonly (readonly [number, number])[]} intervals */
export declare function intervalUnion(intervals: readonly (readonly [number, number])[]): number;
/**
 * Résume des passes horodatées en ms. `null` si aucune n'est exploitable.
 * Une durée nulle est gardée : Chrome arrondit les horodatages à 0,1 ms, une passe courte y tombe à 0.
 * @param {readonly { label: string, kind: PassKind, phase?: string, start: number, end: number }[]} passes
 * @returns {FrameTime | null}
 */
export declare function summarizeFrame(passes: readonly {
    label: string;
    kind: PassKind;
    phase?: string;
    start: number;
    end: number;
}[]): FrameTime | null;
/** Temps occupé par une partie des passes : une phase, un genre, une étiquette. @param {readonly PassTime[]} passes */
export declare const busyTime: (passes: readonly PassTime[]) => number;
/** Médiane, p95 et maximum des `size` dernières valeurs. @param {number} [size] */
export declare function createStats(size?: number): {
    /** @param {number} value */
    add(value: number): void;
    clear(): void;
    read(): {
        count: number;
        median: number | null;
        p95: number | null;
        max: number | null;
    };
};
/**
 * Minuteur pour du WebGPU direct. Rien n'attend le GPU : la mesure arrive une à trois images plus
 * tard, et une image est sautée si toutes les lectures sont en vol. Recréer après une perte.
 *
 * ```js
 * const frame = timer.beginFrame();
 * encoder.beginRenderPass({ colorAttachments, timestampWrites: frame.pass('mer') });
 * frame.resolve(encoder);
 * device.queue.submit([encoder.finish()]);
 * frame.read(); // ou : const time = await frame.read()
 * ```
 * @param {GPUDevice} device Doit avoir `timestamp-query`, sinon `supported` est faux et tout devient sans effet.
 * @param {{ maxPasses?: number, slots?: number, label?: string, onFrame?: (time: FrameTime) => void }} [options]
 */
export declare function createPassTimer(device: GPUDevice, { maxPasses, slots, label: name, onFrame }?: {
    maxPasses?: number;
    slots?: number;
    label?: string;
    onFrame?: (time: FrameTime) => void;
}): {
    supported: boolean;
    metrics: {
        measured: number;
        skippedFrames: number;
        ignoredPasses: number;
        failedReads: number;
    };
    /** Toujours utilisable : sans mesure possible, `pass()` rend `undefined`, valeur acceptée par `timestampWrites`. */
    beginFrame(): {
        measuring: boolean;
        /** Passes chronométrées jusqu'ici. */
        readonly count: number;
        /** Passes refusées au-delà de `maxPasses`. */
        readonly ignored: number;
        /** Après `read()` : étiquettes des passes à l'horodatage inutilisable. */
        readonly lost: string[];
        /** Cause de l'échec quand `read()` a rendu `null` faute de lecture. */
        readonly error: unknown;
        /** Une seule passe par appel. */
        pass: (label: string, kind?: PassKind) => {
            querySet: GPUQuerySet;
            beginningOfPassWriteIndex: number;
            endOfPassWriteIndex: number;
        } | undefined;
        /** Range les passes suivantes sous ce nom, à lire avec `busyTime`. @param {string} name */
        phase(name: string): void;
        /**
         * Chronomètre chaque passe ouverte ensuite sur cet encodeur, sous l'étiquette de son descripteur : rien à
         * changer dans le code qui encode. Une passe sans dessin ni calcul n'est pas une mesure perdue : Metal ne
         * l'horodate pas, elle est laissée de côté. Remplace un `timestampWrites` déjà présent. Sans mesure, l'encodeur reste intact.
         * @param {GPUCommandEncoder} encoder
         * @param {object} [options]
         * @param {(descriptor: any, kind: PassKind) => boolean} [options.skip] Vrai pour une passe à ouvrir telle quelle.
         * @param {(kind: PassKind, index: number) => string} [options.unnamed] Étiquette d'une passe sans nom.
         */
        track(encoder: GPUCommandEncoder, { skip, unnamed }?: {
            skip?: (descriptor: any, kind: PassKind) => boolean;
            unnamed?: (kind: PassKind, index: number) => string;
        }): GPUCommandEncoder;
        /** Après la dernière passe, avant `encoder.finish()`. @param {GPUCommandEncoder} encoder */
        resolve(encoder: GPUCommandEncoder): void;
        /** Après `queue.submit`. Ne rejette jamais : `null` si la mesure est impossible. @returns {Promise<FrameTime | null>} */
        read(): Promise<FrameTime | null>;
        /** Image abandonnée avant `submit`. */
        cancel(): void;
    };
    destroy(): void;
};
