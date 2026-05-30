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
const METAL_COLOR = 0xc8ccd2; // chrome — energy ring + driver (bright near-white steel)
const STEEL_COLOR = 0x8a9099; // gunmetal — weight disk (a visibly separate darker layer)
const BOWL_COLOR = 0x0a0a12; // near-black matte dish
const RIM_COLOR = 0xe01010; // bold saturated red rim band
const FLANGE_COLOR = 0x2a2d38; // mid-dark grey outer shelf
const PANEL_A = 0x141822; // stadium floor tile tone A
const PANEL_B = 0x1b2030; // stadium floor tile tone B
const GROOVE_COLOR = 0x20242e; // concentric ring detail on the bowl

const SPIN_SPEED = 24; // radians/sec at full spin
const TRAIL_LEN = 14; // trail sample count
const MOVE_TRAIL_THRESHOLD = 0.6; // min speed before trail brightens
const FLOOR_Y = 0.06; // disc bottom sits just above the bowl floor

const SPIRIT_DURATION = 1.0; // seconds: rise -> hold -> recede
const SPIRIT_PEAK = 4.2; // peak height (world units) the avatar rises to

const IDS: TopId[] = ['player', 'enemy'];

// A beyblade is assembled from THREE swappable parts (Crest / Core / Tip). The
// Crest owns the wide faceted Energy-Layer cap + rim blades + disc radius/facets
// + a default disc height & tip; the Core can OVERRIDE disc height/facets; the
// Tip can OVERRIDE the driver shape. A stock build keeps the type's iconic look.
interface ResolvedVisual {
  disc: number;
  discH: number;
  seg: number;
  blades: number;
  bladeKind: 'spike' | 'block' | 'fin';
  bladeLen: number;
  tip: 'sharp' | 'ball' | 'point';
}

// Merge crest defaults with core/tip overrides into a complete visual.
function resolveBuildVisual(build: Build): ResolvedVisual {
  const crest = (PARTS[build.crest]?.visual ?? {}) as PartVisual;
  const core = (PARTS[build.core]?.visual ?? {}) as PartVisual;
  const tip = (PARTS[build.tip]?.visual ?? {}) as PartVisual;
  const pick = <K extends keyof PartVisual>(k: K, fallback: NonNullable<PartVisual[K]>): NonNullable<PartVisual[K]> =>
    (tip[k] ?? core[k] ?? crest[k] ?? fallback) as NonNullable<PartVisual[K]>;
  return {
    disc: pick('disc', 0.5),
    discH: pick('discH', 0.34),
    seg: pick('seg', 10),
    blades: pick('blades', 6),
    bladeKind: pick('bladeKind', 'fin'),
    bladeLen: pick('bladeLen', 0.18),
    tip: pick('tip', 'point'),
  };
}

interface Assembled {
  group: THREE.Group; // the whole beyblade body for this build
  blur: THREE.Mesh; // translucent spin-blur halo (opacity driven by spin)
}

const spiritTypeOf = (b: Build): TopType => PARTS[b.crest]?.stats.type ?? 'balance';
const buildKeyOf = (b: Build): string => `${b.crest}|${b.core}|${b.tip}`;

/** Per-top render bookkeeping (interpolation + spin + trail + assembled build). */
interface TopRender {
  group: THREE.Group; // owns lean/squash/topple; juice flashes children
  spinPivot: THREE.Group; // child that we spin around Y (holds the assembled body)
  color: number;
  assembled: Assembled;
  buildKey: string; // crest|core|tip — reassemble only when this changes
  spirit: THREE.Group; // translucent beast avatar above the top (special VFX)
  spiritType: TopType;
  spiritTimer: number; // >0 while erupting (counts down)
  spiritCharge: number; // 0..1 charge at fire time → scales the avatar
  prevX: number;
  prevZ: number;
  curX: number;
  curZ: number;
  spinPhase: number;
  trail: THREE.Line;
  trailPos: Float32Array;
}

// --- part mesh builders ------------------------------------------------------
function makeCoreMesh(v: ResolvedVisual, metal: THREE.Material): THREE.Mesh {
  // Forge Disc / Core — the iconic wide faceted metallic weight ring.
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc, v.disc * 0.95, v.discH, v.seg),
    metal,
  );
  disc.position.y = FLOOR_Y + v.discH / 2;
  return disc;
}

function makeCrestMesh(v: ResolvedVisual, metal: THREE.Material, accent: THREE.Material): THREE.Group {
  // Energy Layer / Crest — cap + emblem + radial blades (the type personality).
  const g = new THREE.Group();
  const discMidY = FLOOR_Y + v.discH / 2;

  const elH = v.discH * 0.6;
  const el = new THREE.Mesh(
    new THREE.CylinderGeometry(v.disc * 0.62, v.disc * 0.72, elH, v.seg),
    metal,
  );
  el.position.y = FLOOR_Y + v.discH + elH / 2;
  g.add(el);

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

  for (let i = 0; i < v.blades; i++) {
    const a = (i / v.blades) * Math.PI * 2;
    let blade: THREE.Mesh;
    let outR: number;
    if (v.bladeKind === 'spike') {
      const bg = new THREE.ConeGeometry(0.09, v.bladeLen, 4);
      bg.rotateZ(-Math.PI / 2); // point along +x
      blade = new THREE.Mesh(bg, accent);
      outR = v.disc + v.bladeLen * 0.45;
    } else if (v.bladeKind === 'block') {
      blade = new THREE.Mesh(new THREE.BoxGeometry(v.bladeLen, v.discH * 0.95, 0.18), accent);
      outR = v.disc + v.bladeLen * 0.3;
    } else {
      blade = new THREE.Mesh(new THREE.BoxGeometry(v.bladeLen, v.discH * 0.7, 0.06), accent);
      outR = v.disc + v.bladeLen * 0.3;
    }
    blade.position.set(Math.cos(a) * outR, discMidY, Math.sin(a) * outR);
    blade.rotation.y = -a;
    g.add(blade);
  }
  return g;
}

function makeTipMesh(v: ResolvedVisual, metal: THREE.Material): THREE.Mesh {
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
  return tip;
}

// Assemble a full beyblade body from a Build: Crest + Core + Tip + spin-blur.
function assembleBuild(color: number, build: Build): Assembled {
  const v = resolveBuildVisual(build);
  const g = new THREE.Group();

  // Metal-Masters recipe: body is neutral chrome/steel; the SATURATED team color
  // lives only on the trim + blades. (Was: whole body = team color -> "coin" look.)
  const chrome = new THREE.MeshStandardMaterial({
    color: METAL_COLOR,
    flatShading: true,
    metalness: 0.0,
    roughness: 0.85,
    emissive: new THREE.Color(METAL_COLOR).multiplyScalar(0.12),
    emissiveIntensity: 1.0,
  });
  // Gunmetal weight disk — darker so the stacked metal rings read as separate.
  const steel = new THREE.MeshStandardMaterial({
    color: STEEL_COLOR,
    flatShading: true,
    metalness: 0.0,
    roughness: 0.9,
    emissive: new THREE.Color(STEEL_COLOR).multiplyScalar(0.1),
    emissiveIntensity: 1.0,
  });
  // Team color = the one saturated accent (emblem + blades), emissive-boosted so
  // it reads under the single flat ambient with no directional light.
  const accent = new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    metalness: 0.0,
    roughness: 0.8,
    emissive: new THREE.Color(color).multiplyScalar(0.3),
    emissiveIntensity: 1.0,
  });

  g.add(makeCoreMesh(v, steel)); // mid: gunmetal weight disk
  g.add(makeCrestMesh(v, chrome, accent)); // top: chrome energy ring + team-color trim
  g.add(makeTipMesh(v, chrome)); // bottom: chrome driver

  // Spin-blur halo — fades in with RPM so fast spin reads as an afterimage.
  const blur = new THREE.Mesh(
    new THREE.TorusGeometry(v.disc * 1.04, v.disc * 0.16, 6, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
  );
  blur.rotation.x = Math.PI / 2;
  blur.position.y = FLOOR_Y + v.discH / 2;
  g.add(blur);

  return { group: g, blur };
}

// --- spirit avatar (translucent low-poly beast that erupts on the special) ---
function makeSpiritMesh(def: SpiritDef): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: def.color,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const add = (geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
  };

  if (def.beast === 'phoenix') {
    add(new THREE.ConeGeometry(0.35, 1.4, 6), 0, 0.2, 0); // body
    add(new THREE.ConeGeometry(0.22, 0.5, 6), 0, 1.05, 0); // head
    add(new THREE.ConeGeometry(0.5, 1.3, 4), -0.7, 0.35, 0, 0, 0, Math.PI / 2.2); // wing
    add(new THREE.ConeGeometry(0.5, 1.3, 4), 0.7, 0.35, 0, 0, 0, -Math.PI / 2.2); // wing
  } else if (def.beast === 'turtle') {
    add(new THREE.SphereGeometry(0.7, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.1, 0); // shell
    add(new THREE.SphereGeometry(0.28, 8, 6), 0, 0.15, 0.7); // head
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.45, 0.45]) add(new THREE.SphereGeometry(0.18, 6, 5), sx, 0, sz);
  } else if (def.beast === 'serpent') {
    for (let i = 0; i < 5; i++) {
      const r = 0.34 - i * 0.05;
      add(new THREE.SphereGeometry(r, 8, 6), Math.sin(i * 1.1) * 0.28, 0.1 + i * 0.34, Math.cos(i * 1.1) * 0.28);
    }
    add(new THREE.ConeGeometry(0.22, 0.5, 6), Math.sin(5 * 1.1) * 0.28, 0.1 + 5 * 0.34, Math.cos(5 * 1.1) * 0.28); // head
  } else {
    add(new THREE.BoxGeometry(0.7, 0.7, 1.1), 0, 0.4, 0); // body
    add(new THREE.BoxGeometry(0.6, 0.6, 0.6), 0, 0.75, 0.7); // head
    add(new THREE.ConeGeometry(0.14, 0.28, 4), -0.2, 1.1, 0.7); // ear
    add(new THREE.ConeGeometry(0.14, 0.28, 4), 0.2, 1.1, 0.7); // ear
  }

  g.visible = false;
  return g;
}

// Dispose all geometries/materials under an object (when reassembling a build).
function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) mat.dispose();
  });
}

// A top = group -> spinPivot -> one assembled build body (+ a spirit sibling).
function makeTopMesh(color: number, build: Build): {
  group: THREE.Group;
  spinPivot: THREE.Group;
  assembled: Assembled;
} {
  const group = new THREE.Group();
  const spinPivot = new THREE.Group();
  group.add(spinPivot);
  const assembled = assembleBuild(color, build);
  spinPivot.add(assembled.group);
  return { group, spinPivot, assembled };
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

// Bowl-floor height at a given radius fraction (matches the lathe profile), so
// concentric groove decals sit ON the slope rather than floating.
function bowlHeightAt(rFrac: number): number {
  if (rFrac <= 0.3) return -0.5;
  if (rFrac >= 0.92) return 0.16;
  // saucer slope: rFrac 0.3..0.85 maps a=0..PI/2
  const a = Math.min(Math.PI / 2, ((rFrac - 0.3) / 0.55) * (Math.PI / 2));
  return -0.5 + (1 - Math.cos(a)) * 0.5;
}

function buildArena(scene: THREE.Scene, arenaRadius: number): void {
  const R = arenaRadius;

  // --- 1a. Concave BOWL via a single revolved LatheGeometry profile ---------
  // Sealed apex (starts at x=0) so it's not see-through from overhead. Encodes
  // flat center -> saucer slope -> rim wall -> lip overhang -> flat flange.
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.5),
    new THREE.Vector2(0.3 * R, -0.5),
  ];
  for (let i = 1; i <= 10; i++) {
    const a = (i / 10) * (Math.PI / 2);
    profile.push(new THREE.Vector2(0.3 * R + Math.sin(a) * 0.55 * R, -0.5 + (1 - Math.cos(a)) * 0.5));
  }
  profile.push(new THREE.Vector2(0.92 * R, 0.16)); // rim peak
  profile.push(new THREE.Vector2(0.96 * R, 0.18)); // lip overhang
  profile.push(new THREE.Vector2(0.985 * R, 0.14));
  profile.push(new THREE.Vector2(1.0 * R, 0.06)); // flange shelf
  profile.push(new THREE.Vector2(1.18 * R, 0.04));

  const bowlGeo = new THREE.LatheGeometry(profile, 64);
  bowlGeo.computeVertexNormals();
  // Bake center-darkening AO into vertex colours (fakes depth under flat ambient).
  const pos = bowlGeo.getAttribute('position');
  const dark = new THREE.Color(0x050507);
  const edge = new THREE.Color(0x14161f);
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const d = Math.hypot(pos.getX(i), pos.getZ(i));
    const t = Math.min(1, d / (0.92 * R));
    c.copy(dark).lerp(edge, t);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  bowlGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const bowl = new THREE.Mesh(
    bowlGeo,
    new THREE.MeshStandardMaterial({
      color: BOWL_COLOR,
      flatShading: true,
      side: THREE.DoubleSide,
      metalness: 0,
      roughness: 0.95,
      vertexColors: true,
    }),
  );
  bowl.position.y = 0;
  scene.add(bowl);

  // --- 1b. Bold RED rim band (the single most saturated element) ------------
  const rimGeo = new THREE.TorusGeometry(0.94 * R, 0.16, 10, 80);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshStandardMaterial({
      color: RIM_COLOR,
      flatShading: true,
      emissive: 0x330000, // faint ember so it reads painted, not neon
      emissiveIntensity: 1.0,
      metalness: 0,
      roughness: 0.5,
    }),
  );
  rim.position.y = 0.17;
  scene.add(rim);

  // --- 1c. Outer flat flange shelf (crisp tone around the lip) --------------
  const flangeGeo = new THREE.RingGeometry(1.0 * R, 1.18 * R, 64);
  flangeGeo.rotateX(-Math.PI / 2);
  const flange = new THREE.Mesh(
    flangeGeo,
    new THREE.MeshStandardMaterial({ color: FLANGE_COLOR, flatShading: true, metalness: 0, roughness: 0.9 }),
  );
  flange.position.y = 0.05;
  scene.add(flange);

  // --- 1d. SURROUNDING paneled stadium floor (so the dish isn't in void) ----
  const F = 3.5 * R;
  const floorGeo = new THREE.PlaneGeometry(F, F, 16, 16);
  floorGeo.rotateX(-Math.PI / 2);
  const fpos = floorGeo.getAttribute('position');
  const fcol = new Float32Array(fpos.count * 3);
  const pa = new THREE.Color(PANEL_A);
  const pb = new THREE.Color(PANEL_B);
  const cell = F / 16;
  const tmp = new THREE.Color();
  for (let i = 0; i < fpos.count; i++) {
    const x = fpos.getX(i);
    const z = fpos.getZ(i);
    const col = Math.floor((x + F / 2) / cell);
    const row = Math.floor((z + F / 2) / cell);
    tmp.copy((col + row) % 2 === 0 ? pa : pb);
    // fade toward the edges so the surround sinks into the fog (never out-shines the rim)
    const d = Math.hypot(x, z);
    const fade = 1 - 0.55 * Math.min(1, Math.max(0, (d - R) / (F / 2)));
    fcol[i * 3] = tmp.r * fade;
    fcol[i * 3 + 1] = tmp.g * fade;
    fcol[i * 3 + 2] = tmp.b * fade;
  }
  floorGeo.setAttribute('color', new THREE.BufferAttribute(fcol, 3));
  const floor = new THREE.Mesh(
    floorGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0, roughness: 1 }),
  );
  floor.position.y = -0.02;
  scene.add(floor);

  // --- 1e. Concentric groove rings on the bowl slope ------------------------
  const grooveMat = new THREE.MeshStandardMaterial({
    color: GROOVE_COLOR,
    flatShading: true,
    metalness: 0,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  for (const rf of [0.41, 0.63, 0.79]) {
    const g = new THREE.Mesh(new THREE.RingGeometry((rf - 0.01) * R, (rf + 0.01) * R, 64), grooveMat);
    g.rotateX(-Math.PI / 2);
    g.position.y = bowlHeightAt(rf) + 0.01;
    scene.add(g);
  }
}

function buildLights(scene: THREE.Scene): void {
  // NO lighting effect: a single flat AmbientLight illuminates every surface
  // equally — no direction, no highlight, no specular, no gradient.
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
  scene.fog = new THREE.Fog(CLEAR_COLOR, 22, 40); // push far so the back rim/floor don't fog out

  // Lower, dramatic 3/4 stadium camera; whole bowl + both tops still in frame.
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
  camera.position.set(0, 8.5, 11.5);
  camera.lookAt(0, -0.3, 0); // aim at the bowl floor for a more horizon-y read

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

  function setBuild(id: TopId, build: Build): void {
    desiredBuild.set(id, build);
    const tr = tops.get(id);
    if (tr) applyBuild(tr, build);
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

    tr.group.position.set(x, 0, z);

    // Visual lean: tilt in the velocity (facing) direction; wobble when WOBBLING.
    const speed = Math.hypot(top.vel.x, top.vel.y);
    const inv = speed > 1e-4 ? 1 / speed : 0;
    const fx = top.vel.x * inv; // world-X heading
    const fz = top.vel.y * inv; // world-Z heading
    const leanBase = Math.min(0.35, speed * 0.18);
    const wobbleAmp = wobbling ? 0.28 : 0.0;
    const wob = Math.sin(tr.spinPhase * 0.5) * wobbleAmp;
    tr.group.rotation.x = leanBase * fz + wob;
    tr.group.rotation.z = -leanBase * fx + wob * 0.7;

    // Spirit avatar: erupt up (0→peak) with opacity rise, hold, then recede.
    if (tr.spiritTimer > 0) {
      tr.spiritTimer = Math.max(0, tr.spiritTimer - 1 / 60);
      const p = 1 - tr.spiritTimer / SPIRIT_DURATION; // 0..1 over the move
      const env = p < 0.35 ? p / 0.35 : p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
      const scale = (0.7 + 0.5 * tr.spiritCharge) * (0.4 + 0.6 * env);
      tr.spirit.visible = true;
      tr.spirit.position.y = 1.0 + SPIRIT_PEAK * env;
      tr.spirit.scale.setScalar(scale);
      tr.spirit.rotation.y = tr.spinPhase * 0.12; // slow majestic turn
      tr.spirit.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && 'opacity' in m) m.opacity = 0.45 * env;
      });
    } else if (tr.spirit.visible) {
      tr.spirit.visible = false;
    }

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
