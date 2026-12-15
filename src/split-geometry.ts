import * as THREE from 'three';

/**
 * Metades de uma geometria cortada pelo plano local y = 0 (plano XZ), com tampa no corte.
 * Gerado uma única vez no arranque: zero alocações durante o jogo.
 */
export interface SplitHalves {
  /** Parte com y >= 0. */
  top: THREE.BufferGeometry;
  /** Parte com y <= 0. */
  bottom: THREE.BufferGeometry;
  /** Polígono da secção de corte no plano XZ (usar com material DoubleSide). */
  cap: THREE.BufferGeometry;
}

const EPS = 1e-6;

/**
 * Corta um triângulo pelo plano y = 0 (Sutherland–Hodgman) e guarda o lado pedido.
 * `side = 1` mantém y >= 0, `side = -1` mantém y <= 0. Preserva a ordem dos vértices (winding).
 */
function clipTriangle(
  tri: readonly THREE.Vector3[],
  side: 1 | -1,
  out: number[],
  capPoints: THREE.Vector2[] | null,
): void {
  const poly: THREE.Vector3[] = [];
  for (let i = 0; i < 3; i++) {
    const a = tri[i];
    const b = tri[(i + 1) % 3];
    const da = side * a.y;
    const db = side * b.y;

    if (da >= -EPS) {
      poly.push(a.clone());
      if (capPoints && Math.abs(da) <= EPS) capPoints.push(new THREE.Vector2(a.x, a.z));
    }
    if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) {
      const p = a.clone().lerp(b, da / (da - db));
      p.y = 0;
      poly.push(p);
      if (capPoints) capPoints.push(new THREE.Vector2(p.x, p.z));
    }
  }

  // Triangulação em leque (o polígono recortado de um triângulo é sempre convexo)
  for (let k = 1; k + 1 < poly.length; k++) {
    for (const v of [poly[0], poly[k], poly[k + 1]]) {
      out.push(v.x, v.y, v.z);
    }
  }
}

/** Invólucro convexo 2D (monotone chain de Andrew). */
function convexHull(points: THREE.Vector2[]): THREE.Vector2[] {
  const unique = new Map<string, THREE.Vector2>();
  for (const p of points) {
    unique.set(`${p.x.toFixed(4)}|${p.y.toFixed(4)}`, p);
  }
  const pts = [...unique.values()].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;

  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: THREE.Vector2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: THREE.Vector2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function buildCap(points: THREE.Vector2[]): THREE.BufferGeometry {
  const hull = convexHull(points);
  const geo = new THREE.BufferGeometry();
  if (hull.length < 3) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    return geo;
  }
  let cx = 0;
  let cz = 0;
  for (const p of hull) {
    cx += p.x;
    cz += p.y;
  }
  cx /= hull.length;
  cz /= hull.length;

  const verts: number[] = [];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    verts.push(cx, 0, cz, a.x, 0, a.y, b.x, 0, b.y);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

function toGeometry(positions: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Corta qualquer geometria pelo plano local y = 0. A tampa usa o invólucro convexo da secção,
 * exato para sólidos convexos e uma boa aproximação para os restantes.
 */
export function splitGeometryByXZPlane(source: THREE.BufferGeometry): SplitHalves {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  const pos = geo.getAttribute('position');
  const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const top: number[] = [];
  const bottom: number[] = [];
  const capPoints: THREE.Vector2[] = [];

  for (let i = 0; i + 2 < pos.count; i += 3) {
    tri[0].fromBufferAttribute(pos, i);
    tri[1].fromBufferAttribute(pos, i + 1);
    tri[2].fromBufferAttribute(pos, i + 2);
    clipTriangle(tri, 1, top, capPoints);
    clipTriangle(tri, -1, bottom, null);
  }
  geo.dispose();

  return { top: toGeometry(top), bottom: toGeometry(bottom), cap: buildCap(capPoints) };
}
