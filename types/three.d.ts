/** `r:3:12:f840` → `r:3:12` : la même passe garde son nom d'une image à l'autre. @param {unknown} uid */
export declare const passKey: (uid: unknown) => string;
/**
 * Appeler `sample()` une fois par image, après le rendu. Le renderer doit avoir été initialisé.
 * @param {any} renderer
 * @param {{ onFrame?: (time: import('./timing.js').FrameTime) => void, maxPending?: number }} [options]
 */
export declare function createThreePassTimer(renderer: any, { onFrame, maxPending }?: {
    onFrame?: (time: import('./timing.js').FrameTime) => void;
    maxPending?: number;
}): {
    supported: boolean;
    metrics: {
        measured: number;
        skippedFrames: number;
        lostFrames: number;
    };
    sample(): void;
    /** Rend à Three sa méthode d'origine, sauf si un autre outil l'a remplacée depuis. */
    destroy(): void;
};
