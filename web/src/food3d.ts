/** Cartoon food built from three.js primitives: flat toon shading with an ink outline, to match the page. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const ramp = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat);
ramp.needsUpdate = true;
const toon = new Map<number, THREE.MeshToonMaterial>();
const paint = (color: number) => toon.get(color) ?? toon.set(color, new THREE.MeshToonMaterial({ color, gradientMap: ramp, side: THREE.DoubleSide })).get(color)!;
const INK = new THREE.MeshBasicMaterial({ color: 0x1c1a16, side: THREE.BackSide });

const RED = 0xd9381e, CREAM = 0xfff0d6, GOLD = 0xf2b53a, BROWN = 0xc2782c, GREEN = 0x2f7d4f, PINK = 0xf26d8d, WOOD = 0xe0a861;

function part(g: THREE.BufferGeometry, color: number, outline = 0): THREE.Mesh {
  const m = new THREE.Mesh(g, paint(color));
  if (outline) { const o = new THREE.Mesh(g, INK); o.scale.setScalar(1 + outline); m.add(o); }
  return m;
}
const at = <T extends THREE.Object3D>(o: T, x: number, y: number, z = 0): T => { o.position.set(x, y, z); return o; };
const group = (...xs: THREE.Object3D[]) => new THREE.Group().add(...xs);

/** A wavy noodle lying across the top of the bowl. */
function noodle(i: number) {
  const pts = Array.from({ length: 9 }, (_, k) => {
    const x = -0.75 + k * 0.1875;
    return new THREE.Vector3(x, 0.02 + Math.sin(k * 1.9 + i) * 0.06, -0.45 + i * 0.18 + Math.sin(k * 1.3 + i * 2) * 0.1);
  });
  return part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.04, 6), 0xffd873);
}

export function ramen(): THREE.Group {
  const profile = [[0, -0.62], [0.42, -0.62], [0.5, -0.5], [0.86, -0.3], [1.02, 0.08], [1.05, 0.14]].map(([x, y]) => new THREE.Vector2(x, y));
  const bowl = part(new THREE.LatheGeometry(profile, 40), RED, 0.05);
  const rim = at(part(new THREE.TorusGeometry(1.05, 0.05, 8, 40), CREAM), 0, 0.14);
  const band = at(part(new THREE.TorusGeometry(0.95, 0.035, 8, 40), CREAM), 0, -0.13);
  rim.rotation.x = band.rotation.x = Math.PI / 2;
  const broth = at(part(new THREE.CircleGeometry(0.98, 32), 0xe8953a), 0, 0.02);
  broth.rotation.x = -Math.PI / 2;
  const noodles = group(...Array.from({ length: 6 }, (_, i) => noodle(i)));
  noodles.position.y = 0.04;

  const egg = group(part(new THREE.SphereGeometry(0.27, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0xffffff, 0.07), at(part(new THREE.SphereGeometry(0.12, 14, 10), 0xffa62b), 0, 0.22));
  at(egg, -0.45, 0.07, 0.25);
  const naruto = group(part(new THREE.CylinderGeometry(0.23, 0.23, 0.08, 20), 0xffffff, 0.08), at(part(new THREE.TorusGeometry(0.11, 0.035, 8, 20), PINK), 0, 0.05));
  (naruto.children[1] as THREE.Mesh).rotation.x = Math.PI / 2;
  at(naruto, 0.42, 0.13, 0.35).rotation.x = 0.3;
  const nori = at(part(new THREE.BoxGeometry(0.46, 0.62, 0.05), 0x24482f, 0.08), 0.35, 0.34, -0.55);
  nori.rotation.set(-0.3, -0.2, 0.15);

  const sticks = group(...[0, 0.2].map((dz) => {
    const s = part(new THREE.CylinderGeometry(0.045, 0.028, 2.1, 8), WOOD);
    at(s, 0.55, 0.6, -0.1 + dz).rotation.z = -0.95 - dz * 0.4;
    return s;
  }));
  sticks.name = 'sticks';
  return group(bowl, rim, band, broth, noodles, egg, naruto, nori, sticks);
}

function pizza() {
  const s = new THREE.Shape().moveTo(0, -1).lineTo(0.72, 0.55).quadraticCurveTo(0, 0.9, -0.72, 0.55).closePath();
  const base = part(new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: false }), GOLD, 0.06);
  const crust = part(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.72, 0.55, 0.1), new THREE.Vector3(0, 0.9, 0.1), new THREE.Vector3(-0.72, 0.55, 0.1)), 24, 0.14, 10), BROWN);
  const dots = [[0, 0.35], [-0.24, -0.05], [0.22, 0.02], [0.02, -0.45]].map(([x, y]) => {
    const p = at(part(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 16), RED), x, y, 0.18);
    p.rotation.x = Math.PI / 2;
    return p;
  });
  return group(base, crust, ...dots);
}

function donut() {
  const dough = part(new THREE.TorusGeometry(0.62, 0.3, 16, 32), BROWN, 0.05);
  const icing = at(part(new THREE.TorusGeometry(0.62, 0.27, 16, 32), PINK), 0, 0, 0.09);
  const bits = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    const b = at(part(new THREE.BoxGeometry(0.14, 0.04, 0.04), [CREAM, GOLD, GREEN][i % 3]), Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.36);
    b.rotation.z = i * 2.3;
    return b;
  });
  return group(dough, icing, ...bits);
}

function cone() {
  const wafer = at(part(new THREE.ConeGeometry(0.46, 1.1, 20), WOOD, 0.06), 0, -0.45);
  wafer.rotation.z = Math.PI;
  return group(wafer, at(part(new THREE.SphereGeometry(0.52, 20, 16), PINK, 0.06), 0, 0.28), at(part(new THREE.SphereGeometry(0.34, 20, 16), CREAM, 0.07), 0, 0.82), at(part(new THREE.SphereGeometry(0.13, 12, 10), RED, 0.12), 0, 1.2));
}

function chilli() {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.3, 0.75, 0), new THREE.Vector3(0.5, 0.1, 0), new THREE.Vector3(-0.45, -0.85, 0));
  const body = group(...Array.from({ length: 16 }, (_, i) => {
    const t = i / 15, p = curve.getPoint(t);
    return at(part(new THREE.SphereGeometry(0.26 * (1 - t * 0.82), 12, 10), RED), p.x, p.y);
  }));
  const stem = at(part(new THREE.CylinderGeometry(0.05, 0.11, 0.45, 8), GREEN, 0.12), -0.42, 0.98);
  stem.rotation.z = 0.6;
  return group(body, stem);
}

const samosa = () => group(part(new THREE.TetrahedronGeometry(0.95), GOLD, 0.08));

const DISHES = [ramen, pizza, donut, cone, chilli, samosa];
const baked: THREE.Group[] = [];

/**
 * A dish for the falling layer: its parts merged into one mesh per colour and shared by every copy,
 * so thirty dishes cost a few draw calls each instead of dozens.
 */
export function dish(kind: number): THREE.Object3D {
  const k = kind % DISHES.length;
  if (!baked[k]) {
    const source = DISHES[k]!();
    source.updateMatrixWorld(true);
    const byPaint = new Map<THREE.Material, THREE.BufferGeometry[]>();
    source.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g: THREE.BufferGeometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.deleteAttribute('uv');
      g.applyMatrix4(o.matrixWorld);
      const list = byPaint.get(o.material) ?? [];
      byPaint.set(o.material, [...list, g]);
    });
    baked[k] = new THREE.Group().add(...[...byPaint].map(([m, gs]) => new THREE.Mesh(mergeGeometries(gs), m)));
  }
  return baked[k]!.clone();
}

export function lights(scene: THREE.Scene) {
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun, new THREE.AmbientLight(0xfff2e0, 1.1));
}

/** A transparent renderer sized to the canvas, or null where WebGL is unavailable. */
export function makeRenderer(canvas: HTMLCanvasElement, maxRatio = 1.5): THREE.WebGLRenderer | null {
  try {
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, maxRatio));
    return r;
  } catch { return null; }
}

export function release(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  // materials are shared and reused; geometry is per model
  scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  renderer.dispose();
}
