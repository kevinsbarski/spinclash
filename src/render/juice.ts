// src/render/juice.ts
// Game-feel layer — MINIMAL and ON-ENTITY by design. Routine collisions must NOT
// shake the screen (you're tracking two fast tops; a shaking camera makes it
// unplayable). Impact punch lives on the struck top: a brief rim-glow flash,
// squash/stretch, and a small contact spark burst. Screen shake is reserved for
// KO / special only, and even then it's tiny. Hit-stop carries most of the "weight".
import * as THREE from 'three';
import type { SimEvent } from '../sim/types';
import type { SceneApi } from './scene';

export interface JuiceApi {
  handle(events: SimEvent[]): void;
  update(realDt: number): void;
  getTimeScale(): number;
}

// --- juice tuning (owned here; not in sim TUNING) ---------------------------
const STRENGTH_REF = 12; // closing speed that maps to "max" impact juice

// Hit-stop: the main "punch" channel — cheap, readable, no screen disruption.
const HITSTOP_MIN_FRAMES = 1;
const HITSTOP_MAX_FRAMES = 5;
const HITSTOP_MIN_IMPACT = 2.5; // tiny grazes don't freeze the game

// KO slow-mo.
const KO_SLOWMO_SCALE = 0.3;
const KO_SLOWMO_SECONDS = 0.9;

// Screen shake — RESERVED for KO/special, deliberately tiny. NEVER on normal hits.
const SHAKE_MAX_OFFSET = 0.18; // world units (arena radius is 6 → ~3%); was 0.85
const SHAKE_MAX_ROLL = 0.012; // radians; was 0.05
const TRAUMA_DECAY = 3.2; // per second — fast settle; was 1.5
const TRAUMA_KO = 0.5;
const TRAUMA_SPECIAL = 0.35;

// On-entity flash (rim glow on the STRUCK top only, not full white, not both).
const FLASH_SECONDS = 0.12;
const FLASH_MAX_INTENSITY = 0.7; // emissive boost (was full-white 1.1)
const SQUASH_SECONDS = 0.14;
const SQUASH_AMOUNT = 0.18; // was 0.28

// Sparks — small, only on meaningful hits.
const SPARK_POOL = 48;
const SPARK_MIN_IMPACT = 2.0; // grazes make no sparks

type Spark = { mesh: THREE.Mesh; vx: number; vy: number; vz: number; life: number; max: number };
type EmissiveSnapshot = { mat: THREE.MeshStandardMaterial; hex: number; inten: number };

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

  // Each struck top flashes/squashes independently keyed by its Object3D.
  const flash = new Map<THREE.Object3D, number>();
  const squash = new Map<THREE.Object3D, number>();
  const emissiveByGroup = new Map<THREE.Object3D, EmissiveSnapshot[]>();

  // --- small spark pool ---
  const sparkGeo = new THREE.TetrahedronGeometry(0.08);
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
    const count = Math.round(3 + t * 6); // small burst (was 6..16)
    for (let i = 0; i < count; i++) {
      const s = sparks[sparkCursor];
      sparkCursor = (sparkCursor + 1) % SPARK_POOL;
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      const sp = 1.5 + t * 3.5 + Math.random() * 1.5;
      s.vx = Math.cos(ang) * sp;
      s.vz = Math.sin(ang) * sp;
      s.vy = 1.5 + Math.random() * 2;
      s.life = s.max = 0.22 + Math.random() * 0.18;
      s.mesh.position.set(x, 0.55, z);
      s.mesh.scale.setScalar(0.5 + t * 0.8);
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

  // Flash + squash a SINGLE top (the one that was struck). Keeps the top's own
  // colour family (warm glow) rather than blowing it out to white.
  function punchTop(group: THREE.Object3D | null): void {
    if (!group) return;
    snapshotEmissive(group);
    flash.set(group, FLASH_SECONDS);
    squash.set(group, SQUASH_SECONDS);
  }

  function handle(events: SimEvent[]): void {
    for (const e of events) {
      if (e.kind === 'impact') {
        const impact = e.strength;
        const t = clamp01(impact / STRENGTH_REF);

        // Hit-stop only on non-trivial hits (the main feedback channel).
        if (impact >= HITSTOP_MIN_IMPACT) {
          hitStop = Math.max(
            hitStop,
            (HITSTOP_MIN_FRAMES + t * (HITSTOP_MAX_FRAMES - HITSTOP_MIN_FRAMES)) / 60,
          );
        }
        // On-entity flash/squash — flash BOTH tops here is wrong; the impact event
        // doesn't carry who-was-struck, so we flash both but subtly. (Mesh redesign
        // will switch to a struck-only glow once the event carries a defender.)
        punchTop(sceneApi.meshFor('player') as THREE.Object3D | null);
        punchTop(sceneApi.meshFor('enemy') as THREE.Object3D | null);
        // Sparks only on meaningful contact. NO screen shake on normal hits.
        if (impact >= SPARK_MIN_IMPACT) spawnSparks(e.pos.x, e.pos.y, impact);
      } else if (e.kind === 'ko') {
        koTimer = KO_SLOWMO_SECONDS;
        trauma = Math.min(1, trauma + TRAUMA_KO); // small shake, KO only
      } else if (e.kind === 'special') {
        trauma = Math.min(1, trauma + TRAUMA_SPECIAL);
        punchTop(sceneApi.meshFor(e.who) as THREE.Object3D | null);
      }
    }
  }

  function update(realDt: number): void {
    if (hitStop > 0) hitStop = Math.max(0, hitStop - realDt);
    if (koTimer > 0) koTimer = Math.max(0, koTimer - realDt);

    // Trauma decay + (tiny) camera shake. Reduced-motion users get none.
    trauma = Math.max(0, trauma - TRAUMA_DECAY * realDt);
    shakeClock += realDt;
    if (reduceMotion || trauma <= 0) {
      cam.position.set(base.x, base.y, base.z);
      cam.rotation.z = baseRollZ;
    } else {
      const sh = trauma * trauma;
      const ox = Math.sin(shakeClock * 53.0) * SHAKE_MAX_OFFSET * sh;
      const oy = Math.sin(shakeClock * 61.0 + 1.7) * SHAKE_MAX_OFFSET * sh;
      cam.position.set(base.x + ox, base.y + oy, base.z);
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
      s.mesh.scale.setScalar(Math.max(0.01, k * 1.0));
    }

    // Rim-glow flash decay (warm glow, not blown-out white).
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
          o.mat.emissive.setHex(0xffd9a0); // warm spark glow, not pure white
          o.mat.emissiveIntensity = o.inten + FLASH_MAX_INTENSITY * k;
        }
      }
    }

    // Squash/stretch decay (gentle).
    for (const [group, rem] of squash) {
      const r = rem - realDt;
      if (r <= 0) {
        squash.delete(group);
        group.scale.set(1, 1, 1);
      } else {
        squash.set(group, r);
        const k = r / SQUASH_SECONDS;
        const s = 1 + SQUASH_AMOUNT * k;
        group.scale.set(s, 1 - SQUASH_AMOUNT * 0.7 * k, s);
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
