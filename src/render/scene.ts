import * as THREE from 'three';
import type { GameState, Top } from '../sim/types';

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
  resize(): void;
}

// ---- Flat-vector arcade palette --------------------------------------------
const CLEAR_COLOR = 0x0b0e1a; // deep navy
const PLAYER_COLOR = 0x33aaff; // bright blue
const ENEMY_COLOR = 0xff3b3b; // bold red
const BOWL_COLOR = 0x1c2240;
const RIM_COLOR = 0x4a5cff;
const GRID_COLOR = 0x2a3160;

const TOP_RADIUS = 0.45; // visual silhouette radius
const TOP_HEIGHT = 1.1; // total visual height (cone + cylinder)
const SPIN_SPEED = 24; // radians/sec at full spin
const TRAIL_LEN = 14; // trail sample count
const MOVE_TRAIL_THRESHOLD = 0.6; // min speed before trail brightens

const IDS: TopId[] = ['player', 'enemy'];

/** Per-top render bookkeeping (interpolation + spin + trail). */
interface TopRender {
  group: THREE.Group; // owns lean/squash/topple; juice flashes children
  spinPivot: THREE.Group; // child that we spin around Y
  // interpolation anchors (world x,z)
  prevX: number;
  prevZ: number;
  curX: number;
  curZ: number;
  spinPhase: number;
  trail: THREE.Line;
  trailPos: Float32Array;
}

function makeTopMesh(color: number): {
  group: THREE.Group;
  spinPivot: THREE.Group;
} {
  const group = new THREE.Group();
  const spinPivot = new THREE.Group();
  group.add(spinPivot);

  const mat = new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    metalness: 0.1,
    roughness: 0.55,
  });

  // Low-poly spinning-top silhouette: wide upper cylinder + inverted cone tip.
  const bodyGeo = new THREE.CylinderGeometry(
    TOP_RADIUS,
    TOP_RADIUS * 0.78,
    TOP_HEIGHT * 0.45,
    8,
  );
  const body = new THREE.Mesh(bodyGeo, mat);
  body.position.y = TOP_HEIGHT * 0.55;

  const tipGeo = new THREE.ConeGeometry(TOP_RADIUS * 0.78, TOP_HEIGHT * 0.55, 8);
  tipGeo.rotateX(Math.PI); // point downward toward the bowl floor
  const tip = new THREE.Mesh(tipGeo, mat);
  tip.position.y = TOP_HEIGHT * 0.275;

  // A flat accent crown so spin reads clearly.
  const crownGeo = new THREE.ConeGeometry(TOP_RADIUS * 1.05, TOP_HEIGHT * 0.3, 8);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    flatShading: true,
    metalness: 0.2,
    roughness: 0.4,
  });
  const crown = new THREE.Mesh(crownGeo, crownMat);
  crown.position.y = TOP_HEIGHT * 0.92;

  spinPivot.add(tip, body, crown);
  return { group, spinPivot };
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
  const hemi = new THREE.HemisphereLight(0x99bbff, 0x202030, 0.7);
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(0xffffff, 0.25);
  scene.add(ambient);

  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(6, 12, 6);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0x6688ff, 0.4);
  fill.position.set(-8, 6, -4);
  scene.add(fill);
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

  // Build both tops, indexed by id ('player' | 'enemy').
  const tops = new Map<TopId, TopRender>();
  for (const id of IDS) {
    const color = id === 'player' ? PLAYER_COLOR : ENEMY_COLOR;
    const { group, spinPivot } = makeTopMesh(color);
    scene.add(group);

    const { line, positions } = makeTrail(color);
    scene.add(line);

    tops.set(id, {
      group,
      spinPivot,
      prevX: 0,
      prevZ: 0,
      curX: 0,
      curZ: 0,
      spinPhase: 0,
      trail: line,
      trailPos: positions,
    });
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

    // Spin scales with remaining spin (0..maxSpin); dead tops stop spinning.
    const spinFrac = dead
      ? 0
      : Math.max(0.05, top.maxSpin > 0 ? top.spin / top.maxSpin : 0);
    tr.spinPhase += SPIN_SPEED * spinFrac * (1 / 60);
    tr.spinPivot.rotation.y = tr.spinPhase;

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

    // Motion trail: sample crown height; fade in only when moving fast.
    pushTrail(tr, x, TOP_HEIGHT * 0.6, z);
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

  return { camera, scene, renderer, render, sync, meshFor, resize };
}
