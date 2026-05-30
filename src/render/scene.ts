import * as THREE from 'three';
import type { GameState, SimEvent, Top, TopType } from '../sim/types';
import { PARTS, SPIRITS, stockBuild, type Build, type PartVisual, type SpiritDef } from '../sim/parts';

type TopId = 'player' | 'enemy';

/**
 * Public render contract. Integration wires juice + main against this.
 */
export interface SceneApi {
  camera: any;
  scene: any;
  renderer: any;
  render(): void;
  sync(state: GameState, alpha: number): void;
  meshFor(id: TopId): any;
  setBuild(id: TopId, build: Build): void; // re-assemble a top's 3 parts
  notify(events: SimEvent[]): void; // erupt the spirit avatar on 'special'
  resize(): void;
}

// ---- Flat-vector arcade palette --------------------------------------------
const CLEAR_COLOR = 0x0b0e1a; // deep navy
const PLAYER_COLOR = 0x33aaff; // bright blue
const ENEMY_COLOR = 0xff3b3b; // bold red
const BOWL_COLOR = 0x1c2240;
const RIM_COLOR = 0x4a5cff;
const GRID_COLOR = 0x2a3160;

const SPIN_SPEED = 24; // radians/sec at full spin
const TRAIL_LEN = 14; // trail sample count
const MOVE_TRAIL_THRESHOLD = 0.6; // min speed before trail brightens
const FLOOR_Y = 0.06; // disc bottom sits just above the bowl floor

const IDS: TopId[] = ['player', 'enemy'];
const TYPES: TopType[] = ['attack', 'defense', 'stamina', 'balance'];

// Show-accurate beyblade anatomy, low-poly: a WIDE faceted metallic Forge Disc
// (wider than tall), radial blades on the rim, an Energy Layer + emblem cap on
// top, and a Performance-Tip driver below. Each type reads at a glance:
//   attack  = jagged spikes, sharp tip, lighter/faceted
//   defense = wide heavy smooth ring, blocky bumps, ball tip (tank)
//   stamina = slim & tall, few smooth fins, fine point (outlasts)
//   balance = rounded all-rounder
interface TypeVisual {
  disc: number; // forge-disc radius
  discH: number; // forge-disc height
  seg: number; // facet count (low = chunky, high = smooth)
  blades: number;
  bladeKind: 'spike' | 'block' | 'fin';
  bladeLen: number;
  tip: 'sharp' | 'ball' | 'point';
}

const TYPE_VIS: Record<TopType, TypeVisual> = {
  attack: { disc: 0.5, discH: 0.18, seg: 6, blades: 4, bladeKind: 'spike', bladeLen: 0.3, tip: 'sharp' },
  defense: { disc: 0.62, discH: 0.3, seg: 16, blades: 8, bladeKind: 'block', bladeLen: 0.12, tip: 'ball' },
  stamina: { disc: 0.44, discH: 0.36, seg: 20, blades: 3, bladeKind: 'fin', bladeLen: 0.14, tip: 'point' },
  balance: { disc: 0.52, discH: 0.24, seg: 9, blades: 6, bladeKind: 'fin', bladeLen: 0.18, tip: 'point' },
};

interface Variant {
  group: THREE.Group; // the whole beyblade body for this type
  blur: THREE.Mesh; // translucent spin-blur halo (opacity driven by spin)
}

/** Per-top render bookkeeping (interpolation + spin + trail + per-type meshes). */
interface TopRender {
  group: THREE.Group; // owns lean/squash/topple; juice flashes children
  spinPivot: THREE.Group; // child that we spin around Y (holds all variants)
  variants: Map<TopType, Variant>;
  type: TopType | null; // currently-shown type
  prevX: number;
  prevZ: number;
  curX: number;
  curZ: number;
  spinPhase: number;
  trail: THREE.Line;
  trailPos: Float32Array;
}

// Build one fully-formed beyblade body for a given team colour + type.
function makeVariant(color: number, type: TopType): Variant {
  const v = TYPE_VIS[type];
  const g = new THREE.Group();

  // Matte, low-light-friendly: metalness 0 + high roughness so the gentle light
  // reads as even colour (high metalness with no envMap is what made it look hot).
  // A faint emissive tinted to the base colour keeps shadowed facets off pure
  // black without brightening the scene.
  const emissiveTint = new THREE.Color(color).multiplyScalar(0.16);
  const metal = new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    metalness: 0.0,
    roughness: 0.85,
    emissive: emissiveTint,
    emissiveIntensity: 1.0,
  });
  const accent = new THREE.MeshStandardMaterial({
    color: 0xc8d0e8,
    flatShading: true,
    metalness: 0.0,
    roughness: 0.8,
    emissive: new THREE.Color(0x1a2238),
    emissiveIntensity: 1.0,
  });

  const discMidY = FLOOR_Y + v.discH / 2;

  // Forge Disc — the iconic wide faceted metallic weight ring.
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc, v.disc * 0.95, v.discH, v.seg),
    metal,
  );
  disc.position.y = discMidY;
  g.add(disc);

  // Energy Layer — a smaller cap stacked on the disc.
  const elH = v.discH * 0.6;
  const el = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc * 0.62, v.disc * 0.72, elH, v.seg),
    metal,
  );
  el.position.y = FLOOR_Y + v.discH + elH / 2;
  g.add(el);

  // Emblem / face cap (contrasting), with a team-colour centre dot.
  const emH = 0.07;
  const em = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc * 0.42, v.disc * 0.5, emH, Math.min(v.seg, 12)),
    accent,
  );
  em.position.y = FLOOR_Y + v.discH + elH + emH / 2;
  g.add(em);
  const dot = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc * 0.18, v.disc * 0.18, emH * 1.3, 8),
    metal,
  );
  dot.position.y = em.position.y + emH * 0.4;
  g.add(dot);

  // Performance Tip / Driver — the point it spins on.
  let tip: THREE.Mesh;
  if (v.tip === 'ball') {
    tip = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), metal);
    tip.position.y = FLOOR_Y - 0.04;
  } else {
    const r = v.tip === 'sharp' ? 0.07 : 0.12;
    const h = v.tip === 'sharp' ? 0.46 : 0.3;
    const tg = new THREE.ConeGeometry(r, h, 8);
    tg.rotateX(Math.PI); // point downward
    tip = new THREE.Mesh(tg, metal);
    tip.position.y = FLOOR_Y - h / 2;
  }
  g.add(tip);

  // Radial blades on the disc rim — the per-type personality.
  for (let i = 0; i < v.blades; i++) {
    const a = (i / v.blades) * Math.PI * 2;
    let blade: THREE.Mesh;
    let outR: number;
    if (v.bladeKind === 'spike') {
      const bg = new THREE.ConeGeometry(0.09, v.bladeLen, 4);
      bg.rotateZ(-Math.PI / 2); // point along +x
      blade = new THREE.Mesh(bg, metal);
      outR = v.disc + v.bladeLen * 0.45;
    } else if (v.bladeKind === 'block') {
      blade = new THREE.Mesh(new THREE.BoxGeometry(v.bladeLen, v.discH * 0.95, 0.18), metal);
      outR = v.disc + v.bladeLen * 0.3;
    } else {
      blade = new THREE.Mesh(new THREE.BoxGeometry(v.bladeLen, v.discH * 0.7, 0.06), accent);
      outR = v.disc + v.bladeLen * 0.3;
    }
    blade.position.set(Math.cos(a) * outR, discMidY, Math.sin(a) * outR);
    blade.rotation.y = -a;
    g.add(blade);
  }

  // Spin-blur halo — a flat translucent ring that fades in with RPM so fast
  // spin reads as an afterimage rather than discrete blades. No emissive (juice
  // flash must not touch it).
  const blur = new THREE.Mesh(
    new THREE.TorusGeometry(v.disc * 1.04, v.disc * 0.16, 6, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
  );
  blur.rotation.x = Math.PI / 2;
  blur.position.y = discMidY;
  g.add(blur);

  return { group: g, blur };
}

// A top is a group -> spinPivot -> all four type variants (only one visible).
function makeTopMesh(color: number): {
  group: THREE.Group;
  spinPivot: THREE.Group;
  variants: Map<TopType, Variant>;
} {
  const group = new THREE.Group();
  const spinPivot = new THREE.Group();
  group.add(spinPivot);
  const variants = new Map<TopType, Variant>();
  for (const t of TYPES) {
    const variant = makeVariant(color, t);
    variant.group.visible = t === 'balance'; // default; sync() corrects to real type
    spinPivot.add(variant.group);
    variants.set(t, variant);
  }
  return { group, spinPivot, variants };
}

function makeTrail(color: number): { line: THREE.Line; positions: Float32Array } {
  const positions = new Float32Array(TRAIL_LEN * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.0,
  });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  return { line, positions };
}

function buildArena(scene: THREE.Scene, arenaRadius: number): void {
  // Shallow bowl floor: a wide, very flat cone (disc-like) giving a subtle dish.
  const floorGeo = new THREE.ConeGeometry(arenaRadius, 0.9, 48, 1, true);
  floorGeo.rotateX(Math.PI); // open side up -> shallow bowl
  const floorMat = new THREE.MeshStandardMaterial({
    color: BOWL_COLOR,
    flatShading: true,
    side: THREE.DoubleSide,
    metalness: 0.0,
    roughness: 0.9,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.y = -0.45;
  scene.add(floor);

  // Solid disc cap so the bowl isn't see-through from above.
  const capGeo = new THREE.CircleGeometry(arenaRadius, 48);
  capGeo.rotateX(-Math.PI / 2);
  const cap = new THREE.Mesh(
    capGeo,
    new THREE.MeshStandardMaterial({
      color: BOWL_COLOR,
      flatShading: true,
      metalness: 0.0,
      roughness: 0.95,
    }),
  );
  cap.position.y = -0.44;
  scene.add(cap);

  // Bright rim torus marks the ring-out boundary.
  const rimGeo = new THREE.TorusGeometry(arenaRadius, 0.18, 8, 64);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshStandardMaterial({
      color: RIM_COLOR,
      flatShading: true,
      emissive: RIM_COLOR,
      emissiveIntensity: 0.45,
      metalness: 0.3,
      roughness: 0.4,
    }),
  );
  rim.position.y = 0.0;
  scene.add(rim);

  // Subtle ground grid for depth read.
  const grid = new THREE.PolarGridHelper(
    arenaRadius,
    8,
    Math.max(1, Math.round(arenaRadius)),
    64,
    GRID_COLOR,
    GRID_COLOR,
  );
  grid.position.y = 0.02;
  const gridMat = grid.material as THREE.Material;
  gridMat.transparent = true;
  gridMat.opacity = 0.35;
  scene.add(grid);
}

function buildLights(scene: THREE.Scene): void {
  // NO lighting effect: a single flat AmbientLight illuminates every surface
  // equally — no direction, no highlight, no specular, no gradient. There is no
  // directional/point/spot/hemisphere light at all, so nothing casts shading.
  // (Ambient must stay: with MeshStandard materials and zero lights the scene
  // renders pure black. This is the flattest possible look while staying visible;
  // colour reads from the materials' flat base + faint emissive tint.)
  const ambient = new THREE.AmbientLight(0xffffff, 0.7);
  scene.add(ambient);
}

export function createScene(
  canvas: HTMLCanvasElement,
  arenaRadius: number,
): SceneApi {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(CLEAR_COLOR, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(CLEAR_COLOR, 18, 34);

  // Fixed angled 3/4 overhead camera; whole bowl visible.
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 11, 9);
  camera.lookAt(0, 0, 0);

  buildLights(scene);
  buildArena(scene, arenaRadius);

  // Desired build per top; defaults derived from type in syncTop until setBuild.
  const desiredBuild = new Map<TopId, Build>();

  // Build both tops, indexed by id ('player' | 'enemy').
  const tops = new Map<TopId, TopRender>();
  for (const id of IDS) {
    const color = id === 'player' ? PLAYER_COLOR : ENEMY_COLOR;
    const initBuild = stockBuild('balance');
    const { group, spinPivot, assembled } = makeTopMesh(color, initBuild);
    scene.add(group);

    const { line, positions } = makeTrail(color);
    scene.add(line);

    const spiritType = spiritTypeOf(initBuild);
    const spirit = makeSpiritMesh(SPIRITS[spiritType]);
    group.add(spirit); // sibling of spinPivot → follows position, does NOT spin

    tops.set(id, {
      group,
      spinPivot,
      color,
      assembled,
      buildKey: buildKeyOf(initBuild),
      spirit,
      spiritType,
      spiritTimer: 0,
      spiritCharge: 1,
      prevX: 0,
      prevZ: 0,
      curX: 0,
      curZ: 0,
      spinPhase: 0,
      trail: line,
      trailPos: positions,
    });
  }

  // Reassemble a top's body when its 3-part build changes (between fights only).
  function applyBuild(tr: TopRender, build: Build): void {
    const key = buildKeyOf(build);
    if (key === tr.buildKey) return;
    tr.spinPivot.remove(tr.assembled.group);
    disposeObject(tr.assembled.group);
    tr.assembled = assembleBuild(tr.color, build);
    tr.spinPivot.add(tr.assembled.group);
    tr.buildKey = key;
    // Rebuild the spirit avatar if the crest's type changed.
    const st = spiritTypeOf(build);
    if (st !== tr.spiritType) {
      tr.group.remove(tr.spirit);
      disposeObject(tr.spirit);
      tr.spirit = makeSpiritMesh(SPIRITS[st]);
      tr.group.add(tr.spirit);
      tr.spiritType = st;
    }
  }

  // Erupt the spirit avatar for whoever fired the special this tick.
  function notify(events: SimEvent[]): void {
    for (const e of events) {
      if (e.kind === 'special') {
        const tr = tops.get(e.who);
        if (tr) {
          tr.spiritTimer = SPIRIT_DURATION;
          tr.spiritCharge = e.charge;
        }
      }
    }
  }

  function setBuild(id: TopId, build: Build): void {
    desiredBuild.set(id, build);
    const tr = tops.get(id);
    if (tr) applyBuild(tr, build);
  }

  function setCanvasSize(): void {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  setCanvasSize();

  function pushTrail(tr: TopRender, x: number, y: number, z: number): void {
    const p = tr.trailPos;
    // shift back by one sample
    for (let i = TRAIL_LEN - 1; i > 0; i--) {
      p[i * 3] = p[(i - 1) * 3];
      p[i * 3 + 1] = p[(i - 1) * 3 + 1];
      p[i * 3 + 2] = p[(i - 1) * 3 + 2];
    }
    p[0] = x;
    p[1] = y;
    p[2] = z;
    const attr = tr.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  function syncTop(tr: TopRender, top: Top, alpha: number): void {
    // Gameplay plane is XY (Vec2 {x,y}); map to world X,Z.
    tr.prevX = tr.curX;
    tr.prevZ = tr.curZ;
    tr.curX = top.pos.x;
    tr.curZ = top.pos.y;

    const x = tr.prevX + (tr.curX - tr.prevX) * alpha;
    const z = tr.prevZ + (tr.curZ - tr.prevZ) * alpha;

    const dead = top.state === 'dead';
    const wobbling = top.state === 'wobbling';

    // Ensure the assembled body matches the desired build (default: stock for the
    // top's current type). Only reassembles when the build actually changes.
    const want = desiredBuild.get(top.id) ?? stockBuild(top.type);
    if (buildKeyOf(want) !== tr.buildKey) applyBuild(tr, want);

    // Spin scales with remaining spin (0..maxSpin); dead tops stop spinning.
    const spinFrac = dead
      ? 0
      : Math.max(0.05, top.maxSpin > 0 ? top.spin / top.maxSpin : 0);
    tr.spinPhase += SPIN_SPEED * spinFrac * (1 / 60);
    tr.spinPivot.rotation.y = tr.spinPhase;

    // Spin-blur halo: invisible at rest, fades in with RPM so fast spin reads.
    const blurMat = tr.assembled.blur.material as THREE.MeshBasicMaterial;
    blurMat.opacity = dead ? 0 : Math.min(0.4, spinFrac * 0.45);

    // Spirit avatar: erupt up (0→peak) with opacity rise, hold, then recede.
    if (tr.spiritTimer > 0) {
      tr.spiritTimer = Math.max(0, tr.spiritTimer - 1 / 60);
      const p = 1 - tr.spiritTimer / SPIRIT_DURATION; // 0..1 over the move
      // rise fast (0..0.35), hold (0.35..0.7), recede (0.7..1)
      const env = p < 0.35 ? p / 0.35 : p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
      const scale = (0.7 + 0.5 * tr.spiritCharge) * (0.4 + 0.6 * env);
      tr.spirit.visible = true;
      tr.spirit.position.y = 0.6 + SPIRIT_PEAK * env;
      tr.spirit.scale.setScalar(scale);
      tr.spirit.rotation.y = tr.spinPhase * 0.12; // slow majestic turn
      tr.spirit.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && 'opacity' in m) m.opacity = 0.45 * env;
      });
    } else if (tr.spirit.visible) {
      tr.spirit.visible = false;
    }

    tr.group.position.set(x, 0, z);

    // Visual lean: tilt in the velocity (facing) direction; wobble when WOBBLING.
    const speed = Math.hypot(top.vel.x, top.vel.y);
    const inv = speed > 1e-4 ? 1 / speed : 0;
    const fx = top.vel.x * inv; // world-X heading
    const fz = top.vel.y * inv; // world-Z heading
    const leanBase = Math.min(0.35, speed * 0.18);
    const wobbleAmp = wobbling ? 0.28 : 0.0;
    const wob = Math.sin(tr.spinPhase * 0.5) * wobbleAmp;
    // Lean forward: tilt the body toward the heading direction.
    tr.group.rotation.x = leanBase * fz + wob;
    tr.group.rotation.z = -leanBase * fx + wob * 0.7;

    if (dead) {
      // Topple: lay the top on its side and sink it into the floor.
      tr.group.rotation.x = Math.PI / 2;
      tr.group.position.y = -0.3;
      tr.group.visible = true;
      (tr.trail.material as THREE.LineBasicMaterial).opacity = 0;
      return;
    }

    tr.group.visible = true;
    tr.group.position.y = wobbling ? -0.05 : 0;

    // Motion trail: sample at disc height; fade in only when moving fast.
    pushTrail(tr, x, FLOOR_Y + 0.2, z);
    const targetOpacity =
      speed > MOVE_TRAIL_THRESHOLD ? Math.min(0.6, speed * 0.12) : 0.0;
    const mat = tr.trail.material as THREE.LineBasicMaterial;
    mat.opacity += (targetOpacity - mat.opacity) * 0.3;
  }

  function sync(state: GameState, alpha: number): void {
    for (const top of state.tops) {
      const tr = tops.get(top.id);
      if (tr) syncTop(tr, top, alpha);
    }
  }

  function meshFor(id: TopId): any {
    return tops.get(id)?.group ?? null;
  }

  function render(): void {
    renderer.render(scene, camera);
  }

  function resize(): void {
    setCanvasSize();
  }

  return { camera, scene, renderer, render, sync, meshFor, setBuild, notify, resize };
}
