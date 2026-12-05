// The 3D side: the booth, its curtains, and every camera move.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Curtain } from '../viewer/curtain.js?v=2';

// Places the camera can rest, in the booth's metres.
const OUTSIDE = { pos: [-2.55, 1.6, 3.45], target: [0, 0.93, 0], fov: 38, fit: true };
const SEAT = { pos: [0.45, 1.22, 0.04], target: [-0.256, 1.13, 0], fov: 62 };
const SLOT = { pos: [-0.33, 0.8, 1.16], target: [-0.47, 0.63, 0.39], fov: 40 };
// Where a print leaves the booth: the right-hand delivery slot on the front face.
const SLOT_OUT = new THREE.Vector3(-0.455, 0.612, 0.392);

const ease = (p) => p * p * (3 - 2 * p);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, t) => a + (b - a) * t;

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe4dfd4);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(OUTSIDE.fov, 1, 0.02, 60);
    this.target = new THREE.Vector3(...OUTSIDE.target);
    this.rest = null; // where the camera settles when nothing is moving it
    this.sway = 0.1; // how far the pointer may nudge the view, in metres
    this.shift = 0; // slides the picture sideways to leave room for text
    this.shiftGoal = 0;
    this.lift = 0; // slides the picture up, for text along the bottom of a phone
    this.liftGoal = 0;
    this.pointer = new THREE.Vector2();
    this.anim = null;
    this.tweens = [];
    this.curtains = {};
    this.flashLevel = 0;
    this.flashParts = [];
    this.strip = null;
    this.motionScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;

    const key = new THREE.DirectionalLight(0xfff1dd, 2.2);
    key.position.set(-2.5, 4, 3.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2.6, bottom: -0.6, near: 0.5, far: 12 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.01;
    this.scene.add(key);

    const cabin = new THREE.PointLight(0xfff3e0, 1.0, 2.4, 1.6);
    cabin.position.set(0.25, 1.75, 0);
    this.scene.add(cabin);

    this.flashLight = new THREE.PointLight(0xffffff, 0, 3, 1.4);
    this.flashLight.position.set(-0.2, 1.7, 0);
    this.scene.add(this.flashLight);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(8, 64), new THREE.ShadowMaterial({ opacity: 0.2 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    addEventListener('resize', () => this.#resize());
    addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
    });
    this.#resize();
    this.#place(OUTSIDE);

    this.last = performance.now();
    this.renderer.setAnimationLoop(() => this.#frame());
  }

  async load(onProgress) {
    const draco = new DRACOLoader().setDecoderPath('https://cdn.mint.gg/runtime/draco/gltf/three-0.184.0/');
    const loader = new GLTFLoader().setDRACOLoader(draco);
    const gltf = await loader.loadAsync('./models/booth-with-curtains.glb', (e) => {
      if (e.total) onProgress?.(e.loaded / e.total);
    });
    this.booth = gltf.scene;
    this.booth.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.scene.add(this.booth);
    this.curtains.front = Curtain.fromScene(gltf, 'Curtain_Front', 'CurtainFrontOpen');
    this.curtains.back = Curtain.fromScene(gltf, 'Curtain_Back', 'CurtainBackOpen');
    this.curtains.front.setOpen(0, true);
    this.curtains.back.setOpen(0, true);

    this.booth.getObjectByName('Flash_Diffuser')?.traverse((o) => {
      if (o.isMesh && o.material?.emissive) {
        o.material = o.material.clone();
        this.flashParts.push({ material: o.material, base: o.material.emissiveIntensity });
      }
    });
  }

  // --- Scenes of the visit -------------------------------------------------

  /** Outside, curtains drawn, waiting for a visitor. */
  async toOutside(seconds = 2.6) {
    this.sway = 0.1;
    this.clearStrip();
    await this.fly([OUTSIDE], seconds);
    this.curtains.front.setOpen(0);
    this.curtains.back.setOpen(0);
  }

  /** Walk up, the curtain draws back, step in, sit down, the curtain closes. */
  async enter(sound) {
    this.sway = 0;
    this.shiftGoal = 0;
    this.liftGoal = 0;
    await this.fly([
      { pos: [-0.7, 1.5, 2.7], target: [0.15, 1.12, 0], fov: 42 },
      { pos: [0.2, 1.42, 1.3], target: [0.12, 1.2, 0], fov: 50 },
      { pos: [0.26, 1.3, 0.42], target: [-0.1, 1.18, -0.05], fov: 58 },
      SEAT,
    ], 6, [
      { at: 0.2, run: () => { this.curtains.front.setOpen(1); sound?.curtain(); } },
      { at: 0.64, run: () => sound?.step() },
      { at: 0.8, run: () => { this.curtains.front.setOpen(0); sound?.curtain(); } },
    ]);
    this.sway = 0.018;
  }

  /** Stand up, push the curtain aside, walk round to the delivery slot. */
  async exitToSlot(sound) {
    this.sway = 0;
    this.curtains.front.setOpen(1);
    sound?.curtain();
    await this.#tween(650, () => {});
    await this.fly([
      { pos: [0.2, 1.2, 0.78], target: [-0.42, 0.86, 0.4], fov: 52 },
      SLOT,
    ], 3.4, [{ at: 0.25, run: () => sound?.step() }]);
  }

  /** The print slides out of the slot, tips down, then lifts up to the eye. */
  async printStrip(canvas, sound) {
    this.clearStrip();
    const h = 0.15;
    const w = h * (canvas.width / canvas.height);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, -h / 2, 0); // hinge on the top edge
    const strip = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, toneMapped: false }));
    const z0 = SLOT_OUT.z - h - 0.012;
    strip.position.set(SLOT_OUT.x, SLOT_OUT.y, z0);
    strip.rotation.x = -Math.PI / 2;
    this.scene.add(strip);
    this.strip = strip;

    sound?.printer(1.8);
    await this.#tween(1800, (p) => {
      strip.position.z = lerp(z0, SLOT_OUT.z + 0.012, ease(p));
      strip.rotation.x = lerp(-Math.PI / 2, -0.14, ease(clamp01((p - 0.6) / 0.4)));
    });
    sound?.ding();
    await this.#tween(350, () => {});

    const from = strip.position.clone();
    const qFrom = strip.quaternion.clone();
    const dir = this.target.clone().sub(this.camera.position).normalize();
    const to = this.camera.position.clone().addScaledVector(dir, 0.4);
    to.y += h / 2;
    const qTo = this.camera.quaternion.clone();
    await this.#tween(1200, (p) => {
      const e = ease(p);
      strip.position.lerpVectors(from, to, e);
      strip.quaternion.slerpQuaternions(qFrom, qTo, e);
    });
  }

  clearStrip() {
    if (!this.strip) return;
    this.scene.remove(this.strip);
    this.strip.material.map.dispose();
    this.strip.material.dispose();
    this.strip.geometry.dispose();
    this.strip = null;
  }

  /** The booth's strobe fires. */
  flash() {
    this.flashLevel = 1;
  }

  // --- Camera moves --------------------------------------------------------

  /**
   * Glides the camera through the given views.
   * marks: [{ at: 0..1 of the move, run: fn }] fire once as the move passes them.
   */
  fly(views, seconds, marks = []) {
    return new Promise((resolve) => {
      const from = { pos: this.camera.position.clone(), target: this.target.clone(), fov: this.camera.fov };
      const keys = [from, ...views.map((v) => this.#framed(v))];
      const dur = seconds * 1000 * this.motionScale;
      clearTimeout(this.animGuard);
      this.anim = {
        start: performance.now(),
        dur,
        pos: new THREE.CatmullRomCurve3(keys.map((k) => k.pos), false, 'centripetal'),
        tgt: new THREE.CatmullRomCurve3(keys.map((k) => k.target), false, 'centripetal'),
        fovs: keys.map((k) => k.fov),
        marks: marks.map((m) => ({ ...m, done: false })),
        end: keys[keys.length - 1],
        resolve,
      };
      // If the tab is in the background and frames stop, still arrive.
      this.animGuard = setTimeout(() => this.#stepFly(Infinity), dur + 400);
    });
  }

  #stepFly(now) {
    const a = this.anim;
    if (!a) return;
    const p = clamp01((now - a.start) / a.dur);
    const e = ease(p);
    this.camera.position.copy(a.pos.getPoint(e));
    this.target.copy(a.tgt.getPoint(e));
    const f = e * (a.fovs.length - 1);
    const i = Math.min(a.fovs.length - 2, Math.floor(f));
    this.camera.fov = lerp(a.fovs[i], a.fovs[i + 1], f - i);
    this.camera.updateProjectionMatrix();
    for (const m of a.marks) {
      if (!m.done && p >= m.at) {
        m.done = true;
        m.run();
      }
    }
    if (p >= 1) {
      clearTimeout(this.animGuard);
      this.anim = null;
      this.rest = { pos: a.end.pos.clone(), target: a.end.target.clone(), fov: a.end.fov };
      a.resolve();
    }
  }

  #tween(ms, step) {
    return new Promise((resolve) => {
      const t = { start: performance.now(), dur: ms * this.motionScale, step, resolve, done: false };
      t.guard = setTimeout(() => this.#stepTween(t, Infinity), t.dur + 400);
      this.tweens.push(t);
    });
  }

  #stepTween(t, now) {
    if (t.done) return;
    const p = clamp01((now - t.start) / t.dur);
    t.step(p);
    if (p >= 1) {
      t.done = true;
      clearTimeout(t.guard);
      this.tweens = this.tweens.filter((x) => x !== t);
      t.resolve();
    }
  }

  // A view as vectors. On tall, narrow screens the outside view backs away so
  // the whole booth still fits.
  #framed(v) {
    const pos = new THREE.Vector3(...v.pos);
    const target = new THREE.Vector3(...v.target);
    if (v.fit) {
      const aspect = this.camera.aspect;
      const k = aspect < 1.25 ? Math.min(2.6, 1.25 / aspect) : 1;
      pos.sub(target).multiplyScalar(k).add(target);
    }
    return { pos, target, fov: v.fov };
  }

  #place(v) {
    const f = this.#framed(v);
    this.camera.position.copy(f.pos);
    this.target.copy(f.target);
    this.camera.fov = f.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
    this.rest = { pos: f.pos.clone(), target: f.target.clone(), fov: f.fov };
  }

  #resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.anim && this.rest && this.sway >= 0.1) this.#place(OUTSIDE);
  }

  #frame() {
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;

    if (this.anim) {
      this.#stepFly(now);
    } else if (this.rest) {
      // Idle: the view leans a little with the pointer.
      const right = new THREE.Vector3().subVectors(this.rest.target, this.rest.pos).cross(this.camera.up).normalize();
      const want = this.rest.pos.clone()
        .addScaledVector(right, this.pointer.x * this.sway)
        .addScaledVector(this.camera.up, -this.pointer.y * this.sway * 0.6);
      this.camera.position.lerp(want, 1 - Math.exp(-dt * 3));
      this.target.lerp(this.rest.target, 1 - Math.exp(-dt * 3));
    }
    this.camera.lookAt(this.target);

    this.shift += (this.shiftGoal - this.shift) * (1 - Math.exp(-dt * 3));
    this.lift += (this.liftGoal - this.lift) * (1 - Math.exp(-dt * 3));
    if (Math.abs(this.shift) > 0.001 || Math.abs(this.lift) > 0.001) {
      this.camera.setViewOffset(innerWidth, innerHeight, -this.shift * innerWidth, this.lift * innerHeight, innerWidth, innerHeight);
    } else if (this.camera.view) {
      this.camera.clearViewOffset();
    }

    for (const t of [...this.tweens]) this.#stepTween(t, now);
    for (const c of Object.values(this.curtains)) c.update(dt);

    if (this.flashLevel > 0 || this.flashLight.intensity > 0) {
      this.flashLevel = Math.max(0, this.flashLevel - dt * 2.4);
      const k = this.flashLevel * this.flashLevel;
      this.flashLight.intensity = k * 45;
      for (const part of this.flashParts) part.material.emissiveIntensity = part.base + k * 30;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
