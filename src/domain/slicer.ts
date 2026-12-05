import type { SliceLoop, StlMesh } from './types';

type Pt2 = [number, number];

const KEY_SCALE = 1000; // 1 um quantization for chaining segments

function ptKey(p: Pt2): string {
  return `${Math.round(p[0] * KEY_SCALE)},${Math.round(p[1] * KEY_SCALE)}`;
}

/**
 * Exact triangle-plane intersection of the aligned STL mesh (XY min -> 0, Z max -> 0)
 * at horizontal plane `z` (in G54 coordinates, typically negative).
 * Returns chained 2D polylines (closed loops when watertight).
 */
export function sliceStlAtZ(mesh: StlMesh, z: number): SliceLoop[] {
  const pos = mesh.positions;
  const ox = mesh.min[0];
  const oy = mesh.min[1];
  const oz = mesh.max[2];
  // Slight epsilon shift avoids exact coplanar vertex ambiguity on flat horizontal steps
  const sliceZ = z - 1e-4;

  const segments: [Pt2, Pt2][] = [];

  for (let i = 0; i < pos.length; i += 9) {
    const v0: [number, number, number] = [pos[i] - ox, pos[i + 1] - oy, pos[i + 2] - oz];
    const v1: [number, number, number] = [pos[i + 3] - ox, pos[i + 4] - oy, pos[i + 5] - oz];
    const v2: [number, number, number] = [pos[i + 6] - ox, pos[i + 7] - oy, pos[i + 8] - oz];

    const zMin = Math.min(v0[2], v1[2], v2[2]);
    const zMax = Math.max(v0[2], v1[2], v2[2]);
    if (sliceZ < zMin || sliceZ > zMax) continue;

    const verts = [v0, v1, v2];
    const hits: Pt2[] = [];

    for (let e = 0; e < 3; e++) {
      const a = verts[e];
      const b = verts[(e + 1) % 3];
      const da = a[2] - sliceZ;
      const db = b[2] - sliceZ;
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
        const t = da / (da - db);
        hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }

    if (hits.length === 2) {
      const len = Math.hypot(hits[1][0] - hits[0][0], hits[1][1] - hits[0][1]);
      if (len > 1e-4) {
        segments.push([hits[0], hits[1]]);
      }
    }
  }

  if (!segments.length) return [];

  // Chain segments into polylines via quantized endpoint adjacency map
  const adj = new Map<string, number[]>();
  const addAdj = (k: string, idx: number) => {
    const list = adj.get(k);
    if (list) list.push(idx);
    else adj.set(k, [idx]);
  };
  for (let i = 0; i < segments.length; i++) {
    addAdj(ptKey(segments[i][0]), i);
    addAdj(ptKey(segments[i][1]), i);
  }

  const used = new Uint8Array(segments.length);
  const loops: SliceLoop[] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain: Pt2[] = [segments[i][0], segments[i][1]];

    // Extend forward
    let extended = true;
    while (extended) {
      extended = false;
      const tailKey = ptKey(chain[chain.length - 1]);
      const candidates = adj.get(tailKey) ?? [];
      for (const idx of candidates) {
        if (used[idx]) continue;
        used[idx] = 1;
        const [a, b] = segments[idx];
        const nextPt = ptKey(a) === tailKey ? b : a;
        chain.push(nextPt);
        extended = true;
        break;
      }
    }

    const first = chain[0];
    const last = chain[chain.length - 1];
    const closed = chain.length >= 4 && Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.05;
    if (closed) {
      chain.pop(); // remove duplicate closing vertex
    }

    // Simplify collinear consecutive points
    const simplified = simplifyPolyline(chain, closed);
    if (simplified.length >= 2) {
      loops.push({ z, points: simplified, closed });
    }
  }

  return loops;
}

function simplifyPolyline(pts: Pt2[], closed: boolean): Pt2[] {
  if (pts.length <= 3) return pts;
  const out: Pt2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(pts[i]);
      continue;
    }
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (mag > 1e-9 && cross / mag > 1e-3) {
      out.push(curr);
    }
  }
  return out.length >= 2 ? out : pts;
}

/** Signed area of a 2D polygon (>0 CCW, <0 CW). */
export function signedArea2D(pts: Pt2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

/**
 * Offsets a closed 2D polygon outward by `offset` mm (for external waterline profiling)
 * using clamped miter joins so sharp corners stay bounded.
 */
export function offsetClosedLoopOutward(pts: Pt2[], offset: number): Pt2[] {
  if (pts.length < 3 || Math.abs(offset) < 1e-6) return pts;
  // Normalize to CCW so outward normal is always right-hand (+dy, -dx)
  const ccw = signedArea2D(pts) >= 0 ? pts : [...pts].reverse();
  const n = ccw.length;
  const result: Pt2[] = [];

  for (let i = 0; i < n; i++) {
    const pPrev = ccw[(i - 1 + n) % n];
    const pCurr = ccw[i];
    const pNext = ccw[(i + 1) % n];

    const e1x = pCurr[0] - pPrev[0];
    const e1y = pCurr[1] - pPrev[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = e1y / l1;
    const n1y = -e1x / l1;

    const e2x = pNext[0] - pCurr[0];
    const e2y = pNext[1] - pCurr[1];
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = e2y / l2;
    const n2y = -e2x / l2;

    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bLen = Math.hypot(bx, by);
    if (bLen < 1e-6) {
      result.push([pCurr[0] + n1x * offset, pCurr[1] + n1y * offset]);
    } else {
      const ux = bx / bLen;
      const uy = by / bLen;
      const cosHalf = Math.max(0.35, ux * n1x + uy * n1y); // clamp miter ratio <= ~2.85
      const miterLen = offset / cosHalf;
      result.push([pCurr[0] + ux * miterLen, pCurr[1] + uy * miterLen]);
    }
  }

  return result;
}
