/** `r:3:12:f840` → `r:3:12` : la même passe garde son nom d'une image à l'autre. @param {unknown} uid */
export declare const passKey: (uid: unknown) => string;
/**
 * Appeler `sample()` une fois par image, après le rendu. Le renderer doit avoir été initialisé.
 * La valeur donnée à `sample(context)` accompagne l'image qui s'ouvre et revient avec sa mesure.
 * @template [C=undefined]
 * @param {any} renderer
 * @param {object} [options]
 * @param {(time: import('./timing.js').FrameTime, context: C | undefined) => void} [options.onFrame]
 * @param {(reason: 'empty' | 'unreadable', context: C | undefined) => void} [options.onLost] Image sans passe, ou sans mesure exploitable.
 * @param {(uid: string | undefined, context: any, kind: import('./timing.js').PassKind) => string} [options.labelOf] Nom d'une passe ; par défaut celui du nœud de calcul, sinon `passKey`.
 * @param {number} [options.maxPending]
 */
export declare function createThreePassTimer<C = undefined>(renderer: any, { onFrame, onLost, labelOf, maxPending }?: {
    onFrame?: (time: import('./timing.js').FrameTime, context: C | undefined) => void;
    onLost?: (reason: 'empty' | 'unreadable', context: C | undefined) => void;
    labelOf?: (uid: string | undefined, context: any, kind: import('./timing.js').PassKind) => string;
    maxPending?: number;
}): {
    supported: boolean;
    metrics: {
        measured: number;
        skippedFrames: number;
        lostFrames: number;
    };
    /** @param {C} [context] */
    sample(context?: C): void;
    /** Rend à Three sa méthode d'origine, sauf si un autre outil l'a remplacée depuis. */
    destroy(): void;
};
