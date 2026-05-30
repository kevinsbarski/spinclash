// src/render/juice.ts
// Game-feel layer. Consumes SimEvents and produces: hit-stop, KO slow-mo,
// trauma screen-shake, spark bursts, white-flash + squash/stretch on tops.
// Owns the global time scale that the loop multiplies into the sim step.
import * as THREE from 'three';
import type { SimEvent } from '../sim/types';
import type { SceneApi } from './scene';

export interface JuiceApi {
  handle(events: SimEvent[]): void;
  update(realDt: number): void;
  getTimeScale(): number;
}

// --- juice tuning (owned here; not in sim TUNING) ---------------------------
const HITSTOP_MIN_FRAMES = 2;
const HITSTOP_MAX_FRAMES = 8;
const KO_SLOWMO_SCALE = 0.25;
const KO_SLOWMO_SECONDS = 1.1;
const STRENGTH_REF = 12; // closing speed that maps to "max" juice
const TRAUMA_BASE = 0.2;
const TRAUMA_IMPACT = 0.45;
const TRAUMA_KO = 0.9;
const TRAUMA_DECAY = 1.5; // per second
const SHAKE_MAX_OFFSET = 0.85; // world units
const SHAKE_MAX_ROLL = 0.05; // radians
const FLASH_SECONDS = 0.09;
const SQUASH_SECONDS = 0.16;
const SPARK_POOL = 90;

type Spark = {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
};

type EmissiveSnapshot = {
  mat: THREE.MeshStandardMaterial;
  hex: number;
  inten: number;
};

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function createJuice(sceneApi: SceneApi): JuiceApi {
  const cam = sceneApi.camera as THREE.PerspectiveCamera;
  const scene = sceneApi.scene as THREE.Scene;
  const base = { x: cam.position.x, y: cam.position.y, z: cam.position.z };
  const baseRollZ = cam.rotation.z;

  const reduceMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

  let hitStop = 0;
  let koTimer = 0;
  let trauma = 0;
  let shakeClock = 0;

  const flash = new Map<THREE.Object3D, number>();
  const squash = new Map<THREE.Object3D, number>();
  const emissiveByGroup = new Map<THREE.Object3D, EmissiveSnapshot[]>();

  // --- spark pool ---
  const sparkGeo = new THREE.TetrahedronGeometry(0.1);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfff2a8 });
  const sparkGroup = new THREE.Group();
  scene.add(sparkGroup);
  const sparks: Spark[] = [];
  for (let i = 0; i < SPARK_POOL; i++) {
    const mesh = new THREE.Mesh(sparkGeo, sparkMat);
    mesh.visible = false;
    sparkGroup.add(mesh);
    sparks.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, max: 1 });
  }
  let sparkCursor = 0;

  function spawnSparks(x: number, z: number, strength: number): void {
    const t = clamp01(strength / STRENGTH_REF);
    const count = Math.round(6 + t * 10);
    for (let i = 0; i < count; i++) {
      const s = sparks[sparkCursor];
      sparkCursor = (sparkCursor + 1) % SPARK_POOL;
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      const sp = 2 + t * 5 + Math.random() * 2;
      s.vx = Math.cos(ang) * sp;
      s.vz = Math.sin(ang) * sp;
      s.vy = 2 + Math.random() * 3;
      s.life = s.max = 0.28 + Math.random() * 0.25;
      s.mesh.position.set(x, 0.6, z);
      s.mesh.scale.setScalar(0.6 + t);
      s.mesh.visible = true;
    }
  }

  function snapshotEmissive(group: THREE.Object3D): EmissiveSnapshot[] {
    const existing = emissiveByGroup.get(group);
    if (existing) return existing;
    const list: EmissiveSnapshot[] = [];
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (mesh.isMesh && mat && mat.emissive) {
        list.push({ mat, hex: mat.emissive.getHex(), inten: mat.emissiveIntensity });
      }
    });
    emissiveByGroup.set(group, list);
    return list;
  }

  function flashTop(group: THREE.Object3D | null): void {
    if (!group) return;
    snapshotEmissive(group);
    flash.set(group, FLASH_SECONDS);
    squash.set(group, SQUASH_SECONDS);
  }

  function handle(events: SimEvent[]): void {
    for (const e of events) {
      if (e.kind === 'impact') {
        const t = clamp01(e.strength / STRENGTH_REF);
        hitStop = Math.max(
          hitStop,
          (HITSTOP_MIN_FRAMES + t * (HITSTOP_MAX_FRAMES - HITSTOP_MIN_FRAMES)) / 60,
        );
        trauma = Math.min(1, trauma + TRAUMA_BASE + t * TRAUMA_IMPACT);
        // Vec2 is {x,y}; gameplay y maps to world z.
        spawnSparks(e.pos.x, e.pos.y, e.strength);
        flashTop(sceneApi.meshFor('player') as THREE.Object3D | null);
        flashTop(sceneApi.meshFor('enemy') as THREE.Object3D | null);
      } else if (e.kind === 'ko') {
        koTimer = KO_SLOWMO_SECONDS;
        trauma = Math.min(1, trauma + TRAUMA_KO);
      } else if (e.kind === 'special') {
        // Spirit move: punchy trauma + flash the caster (the accompanying 'impact'
        // event, if the shockwave connects, handles sparks/hit-stop on the target).
        trauma = Math.min(1, trauma + 0.55);
        flashTop(sceneApi.meshFor(e.who) as THREE.Object3D | null);
      }
    }
  }

  function update(realDt: number): void {
    if (hitStop > 0) hitStop = Math.max(0, hitStop - realDt);
    if (koTimer > 0) koTimer = Math.max(0, koTimer - realDt);

    // Trauma decay + camera shake (drives on real time so it animates during hit-stop).
    trauma = Math.max(0, trauma - TRAUMA_DECAY * realDt);
    shakeClock += realDt;
    if (reduceMotion || trauma <= 0) {
      cam.position.set(base.x, base.y, base.z);
      cam.rotation.z = baseRollZ;
    } else {
      const sh = trauma * trauma;
      const ox = Math.sin(shakeClock * 53.0) * SHAKE_MAX_OFFSET * sh;
      const oy = Math.sin(shakeClock * 61.0 + 1.7) * SHAKE_MAX_OFFSET * sh;
      const oz = Math.sin(shakeClock * 47.0 + 3.1) * SHAKE_MAX_OFFSET * sh;
      cam.position.set(base.x + ox, base.y + oy, base.z + oz);
      cam.rotation.z = baseRollZ + Math.sin(shakeClock * 57.0) * SHAKE_MAX_ROLL * sh;
    }

    // Sparks: gravity, move, fade out by shrinking.
    for (const s of sparks) {
      if (s.life <= 0) continue;
      s.life -= realDt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      s.vy -= 9.8 * realDt;
      s.mesh.position.x += s.vx * realDt;
      s.mesh.position.y += s.vy * realDt;
      s.mesh.position.z += s.vz * realDt;
      const k = s.life / s.max;
      s.mesh.scale.setScalar(Math.max(0.01, k * 1.4));
      s.mesh.rotation.x += realDt * 12;
      s.mesh.rotation.y += realDt * 9;
    }

    // White-flash decay.
    for (const [group, rem] of flash) {
      const r = rem - realDt;
      const list = emissiveByGroup.get(group);
      if (!list) {
        flash.delete(group);
        continue;
      }
      if (r <= 0) {
        flash.delete(group);
        for (const o of list) {
          o.mat.emissive.setHex(o.hex);
          o.mat.emissiveIntensity = o.inten;
        }
      } else {
        flash.set(group, r);
        const k = r / FLASH_SECONDS;
        for (const o of list) {
          o.mat.emissive.setHex(0xffffff);
          o.mat.emissiveIntensity = 0.2 + 0.9 * k;
        }
      }
    }

    // Squash/stretch decay.
    for (const [group, rem] of squash) {
      const r = rem - realDt;
      if (r <= 0) {
        squash.delete(group);
        group.scale.set(1, 1, 1);
      } else {
        squash.set(group, r);
        const k = r / SQUASH_SECONDS;
        const s = 1 + 0.28 * k;
        group.scale.set(s, 1 - 0.2 * k, s);
      }
    }
  }

  function getTimeScale(): number {
    if (hitStop > 0) return 0;
    if (koTimer > 0) {
      const p = 1 - koTimer / KO_SLOWMO_SECONDS;
      return KO_SLOWMO_SCALE + (1 - KO_SLOWMO_SCALE) * p;
    }
    return 1;
  }

  return { handle, update, getTimeScale };
}
