import * as THREE from 'three';

/**
 * One hanging curtain: a node tree plus the clip that opens it.
 *
 * In every curtain clip time 0 is fully closed and the end is fully stacked.
 * This class never plays the clip in real time. It scrubs it, so `open` can be
 * any value from 0 to 1 at any moment.
 *
 *   // from models/booth-with-curtains.glb
 *   const front = Curtain.fromScene(gltf, 'Curtain_Front', 'CurtainFrontOpen');
 *   front.setOpen(1);          // ease open
 *   front.setOpen(0.4, true);  // jump straight to 40 %
 *   front.update(dt);          // every frame
 *
 *   // from the stand-alone models/curtain.glb
 *   const c = Curtain.fromFile(gltf);
 *   scene.add(c.root);
 */
export class Curtain {
  constructor(root, clip) {
    this.root = root;
    this.clip = clip;
    this.mixer = new THREE.AnimationMixer(root);
    this.action = this.mixer.clipAction(clip);
    this.action.play();
    this.action.paused = true;
    this.open = 0;
    this.target = 0;
    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false; // morphing moves the fabric outside its rest bounds
      }
    });
    this.#apply();
  }

  /** A curtain that is already part of a loaded scene. */
  static fromScene(gltf, nodeName, clipName) {
    const root = gltf.scene.getObjectByName(nodeName);
    const clip = gltf.animations.find((c) => c.name === clipName);
    if (!root || !clip) throw new Error(`Curtain "${nodeName}" / "${clipName}" not found in the model`);
    return new Curtain(root, clip);
  }

  /** A fresh copy from curtain.glb. Copies share geometry but move independently. */
  static fromFile(gltf) {
    const clip = gltf.animations.find((c) => c.name === 'CurtainOpen') ?? gltf.animations[0];
    return new Curtain(gltf.scene.clone(true), clip);
  }

  /** closedWidth, openWidth, drop, rings, duration as written by build_curtain.py */
  static info(gltf) {
    return gltf.parser.json.extras ?? {};
  }

  setOpen(value, immediate = false) {
    this.target = THREE.MathUtils.clamp(value, 0, 1);
    if (immediate) {
      this.open = this.target;
      this.#apply();
    }
  }

  update(dt) {
    if (Math.abs(this.target - this.open) < 1e-4) return;
    this.open += (this.target - this.open) * (1 - Math.exp(-dt * 5));
    this.#apply();
  }

  #apply() {
    this.action.time = this.open * this.clip.duration;
    this.mixer.update(0);
  }
}
