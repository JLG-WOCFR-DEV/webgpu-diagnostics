# webgpu-diagnostics

Cinq briques communes aux projets WebGPU : savoir ce que le GPU offre, classer le matériel,
survivre à sa perte, mesurer son temps par passe et ajuster la qualité. JavaScript avec types,
aucune dépendance, aucune requête réseau.

| Fichier | Rôle | Origine |
|---|---|---|
| `src/capability.js` | Sonde l'adaptateur, demande un device à la juste taille | Holocloth |
| `src/tier.js` | Classe le matériel (`low`, `medium`, `high`) et collecte les indices appareil | Commun |
| `src/session.js` | Remplace un device perdu et reconstruit les ressources | Cosmos, Type-GPU |
| `src/timing.js` | Temps GPU par passe en WebGPU direct | Ocean, Type-GPU |
| `src/governor.js` | Gouverneur de qualité adaptatif GPU/rAF, réversible et sans allocation | Commun |
| `src/three.js` | La même mesure pour Three.js r188 et plus | Ocean |

## Installer

```sh
npm pack --pack-destination <projet>/vendor     # depuis ce dossier
npm install file:vendor/webgpu-diagnostics-0.3.0.tgz
```

## Sonder et ouvrir un device

```js
import { openDevice } from 'webgpu-diagnostics';

try {
  const { device, probe } = await openDevice({
    requiredLimits: { maxStorageBufferBindingSize: 64 << 20 },  // sans cela, refus expliqué
    preferredLimits: { maxTextureDimension2D: 16384 },          // ramené à ce que le GPU offre
    optionalFeatures: ['timestamp-query', 'shader-f16'],        // à relire sur device.features
  });
} catch (error) {
  // error.reason : insecure-context, no-webgpu-api, no-adapter, software-adapter,
  //                missing-feature, limit-too-low, device-failed
}
```

Demander seulement ce dont l'application se sert. Demander le maximum fait passer sur ta machine
un code qui cassera sur un petit GPU.

## Survivre à la perte du GPU

```js
import { createDeviceSession } from 'webgpu-diagnostics';

const session = await createDeviceSession({
  request: { optionalFeatures: ['timestamp-query'] },
  async build({ device, signal }) {       // appelé au départ, puis après chaque perte
    pipelines = await createPipelines(device);
    context.configure({ device, format });
  },
  onState: (state) => { overlay.hidden = state === 'ready'; },
  onError: ({ type, message }) => console.warn(type, message),
});

function draw() {
  if (session.state === 'ready') render(session.device);   // relire session.device à chaque image
  requestAnimationFrame(draw);
}
```

- États : `building`, `ready`, `recovering`, `required`, `error`, `destroyed`.
- `build` doit tout recréer : textures, buffers, pipelines, `context.configure`, minuteur.
- `signal` est levé si le GPU retombe pendant `build`.
- Trois pertes réparées par minute (`maxLosses`, `windowMs`), puis `error` : un shader qui tue le
  GPU ne tourne pas en boucle. `session.recover()` réessaie à la demande.
- `session.simulateLoss()` provoque une vraie perte : à essayer avant de livrer.
- `{ device }` pour un device prêté : la session signale sa perte (`required`) sans le remplacer.

**Avec Three.js**, un renderer ne change pas de device : `build` doit donc recréer le
`WebGPURenderer` et sa scène. Si c'est trop lourd, afficher un écran « Recharger », comme Ocean.

## Mesurer

```js
import { createPassTimer, createStats } from 'webgpu-diagnostics';

const stats = createStats();
const timer = createPassTimer(device, { onFrame: ({ busyMs }) => stats.add(busyMs) });

const frame = timer.beginFrame();
const pass = encoder.beginRenderPass({ colorAttachments, timestampWrites: frame.pass('mer') });
// …
frame.resolve(encoder);
device.queue.submit([encoder.finish()]);
frame.read();
```

Beaucoup de passes, réparties dans plusieurs fichiers : suivre l'encodeur entier, sans toucher au code qui encode.

```js
const frame = timer.beginFrame();
frame.track(encoder);      // chaque passe prend l'étiquette de son descripteur
frame.phase('simulation');
encodeTicks(encoder);
frame.phase('image');
encodeImage(encoder);
frame.resolve(encoder);
device.queue.submit([encoder.finish()]);
const time = await frame.read();
if (time) busyTime(time.passes.filter((pass) => pass.phase === 'simulation'));
```

`dropped` au-dessus de zéro : des passes manquent (voir `maxPasses`), le total est un minimum.

- `frame.track(encoder, { skip, unnamed })` : `skip(descriptor, kind)` laisse une passe intacte, par
  exemple si elle a déjà ses `timestampWrites` ; `unnamed(kind, index)` nomme les passes sans étiquette.
- `frame.count` et `frame.ignored` : passes chronométrées, et refusées au-delà de `maxPasses`.
- Après `read()`, `frame.lost` nomme les passes illisibles et `frame.error` dit pourquoi la lecture a échoué.

```js
import { createThreePassTimer } from 'webgpu-diagnostics/three';

const renderer = new THREE.WebGPURenderer({ trackTimestamp: true });
await renderer.init();
const timer = createThreePassTimer(renderer, { onFrame });
timer.sample();   // une fois par image, après renderer.render()
```

`timer.sample(contexte)` attache une valeur à l'image qui s'ouvre : elle revient dans
`onFrame(time, contexte)`, ou dans `onLost(raison, contexte)` si l'image est vide (`empty`) ou illisible
(`unreadable`). `labelOf(uid, noeud, kind)` choisit le nom des passes.

- **`busyMs`** : temps où le GPU travaille. C'est le chiffre à comparer aux 16,7 ms.
- **`sumMs`** : somme des passes. Sur Apple, Adreno ou Mali les passes se recouvrent et cette somme
  surestime. Elle sert à répartir un coût, jamais de total.
- Sans `timestamp-query`, `supported` est faux et tous les appels restent sans effet.
- Chrome arrondit les horodatages à 0,1 ms, sauf avec le drapeau `chrome://flags/#enable-webgpu-developer-features`.
- Un seul outil à la fois peut se brancher sur le renderer Three : couper le minuteur d'Ocean avant.

## Classer le matériel et gouverner la qualité

```js
import { classifyGpuTier, collectDeviceHints, createQualityGovernor } from 'webgpu-diagnostics';

const tier = classifyGpuTier(probe.adapter, collectDeviceHints());
// { tier: 'low' | 'medium' | 'high', reason, dprCap, targetFps, software, integrated, mobile }

const governor = createQualityGovernor({
  tier,
  minScale: 0.5, // autorisé sous 1.0 même quand devicePixelRatio === 1
  onChange: () => resize(governor.pixelRatio(window.devicePixelRatio)),
});

// Dans la boucle rAF (zéro allocation) :
governor.recordFrame(dtMs, now);
// Et quand timestamp-query fournit busyMs (prioritaire sur rAF) :
governor.recordGpu(time.busyMs, now);
// Sur changement de visibilité :
document.addEventListener('visibilitychange', () => governor.setHidden(document.hidden));
```

- `classifyGpuTier(adapterInfo, hints?)` reste pure : passer `collectDeviceHints()` pour inclure mémoire, CPU, tactile (`coarsePointer`) et `saveData`.
- `createQualityGovernor` bascule automatiquement sur rAF quand `timestamp-query` manque, protège les réveils de veille (`setHidden`, `notifyWake`, trous et pics), évite les oscillations (hystérésis, cooldown et backoff) et gère les modes `auto`, `eco`, `standard` et `fixed`.

## Vérifier

```sh
npm test           # logique, sans GPU
npm run test:gpu   # Chrome sans fenêtre : mesures, vrai plantage du GPU, reprise
npm run check      # types + les deux
```

Limites connues : vérifié sur Apple M4 et Chrome seulement. Aucun essai sur Android, Safari,
Firefox, NVIDIA, AMD ou Intel.
