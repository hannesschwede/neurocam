import type { GougeReport, GougeSample, MotionSegment, StlMesh, Vec3 } from './types';

const MAX_TRIANGLES = 100_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FLOAT_RE = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';

export function parseStl(buffer: ArrayBuffer, scale = 1): StlMesh {
  if (!Number.isFinite(scale) || scale <= 0 || scale > 1000) {
    throw new Error('Skalierung muss > 0 und ≤ 1000 sein.');
  }
  if (!buffer.byteLength || buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error('STL muss zwischen 1 Byte und 10 MiB groß sein.');
  }

  let coords: number[] = [];
  let format: 'ASCII' | 'Binary' = 'ASCII';
  const view = new DataView(buffer);
  const triCount = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;

  if (triCount > 0 && 84 + triCount * 50 === buffer.byteLength) {
    if (triCount > MAX_TRIANGLES) {
      throw new Error('Maximal 100.000 Dreiecke erlaubt.');
    }
    format = 'Binary';
    coords = new Array<number>(triCount * 9);
    for (let i = 0; i < triCount; i++) {
      const base = 84 + i * 50 + 12;
      for (let j = 0; j < 9; j++) {
        coords[i * 9 + j] = view.getFloat32(base + j * 4, true) * scale;
      }
    }
  } else {
    const text = new TextDecoder().decode(buffer);
    const lower = text.toLowerCase();
    if (!lower.includes('solid') || !lower.includes('endsolid')) {
      throw new Error('Keine gültige ASCII-STL oder abgeschnittene Binär-STL.');
    }
    const match = /^\s*solid[^\r\n]*\r?\n([\s\S]*?)\bendsolid[^\r\n]*\s*$/i.exec(text);
    if (!match) {
      throw new Error('Keine gültige ASCII-STL oder abgeschnittene Binär-STL.');
    }
    const vertexRe = `vertex\\s+(${FLOAT_RE})\\s+(${FLOAT_RE})\\s+(${FLOAT_RE})`;
    const facetRe = new RegExp(
      `facet\\s+normal\\s+${FLOAT_RE}\\s+${FLOAT_RE}\\s+${FLOAT_RE}\\s+outer\\s+loop\\s+${vertexRe}\\s+${vertexRe}\\s+${vertexRe}\\s+endloop\\s+endfacet`,
      'gi',
    );
    const leftover = match[1].replace(facetRe, (_m, ...groups) => {
      if (coords.length >= MAX_TRIANGLES * 9) {
        throw new Error('Maximal 100.000 Dreiecke erlaubt.');
      }
      for (let i = 0; i < 9; i++) {
        coords.push(Number(groups[i]) * scale);
      }
      return '';
    });
    if (leftover.trim() || !coords.length) {
      throw new Error('Ungültige ASCII-STL: vollständige Dreiecke erwartet.');
    }
  }

  if (coords.some((c) => !Number.isFinite(c) || Math.abs(c) > 1e7)) {
    throw new Error('Nicht endliche oder zu große STL-Koordinate.');
  }

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < coords.length; i++) {
    const axis = i % 3;
    if (coords[i] < min[axis]) min[axis] = coords[i];
    if (coords[i] > max[axis]) max[axis] = coords[i];
  }
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];

  const edges = new Map<string, { count: number; balance: number }>();
  let signedVolume = 0;
  let degenerateTriangles = 0;

  for (let i = 0; i < coords.length; i += 9) {
    const v0: Vec3 = [coords[i], coords[i + 1], coords[i + 2]];
    const v1: Vec3 = [coords[i + 3], coords[i + 4], coords[i + 5]];
    const v2: Vec3 = [coords[i + 6], coords[i + 7], coords[i + 8]];

    const a: Vec3 = [v0[0] - min[0], v0[1] - min[1], v0[2] - min[2]];
    const b: Vec3 = [v1[0] - min[0], v1[1] - min[1], v1[2] - min[2]];
    const c: Vec3 = [v2[0] - min[0], v2[1] - min[1], v2[2] - min[2]];

    signedVolume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6;

    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const area2 = Math.hypot(
      aby * acz - abz * acy,
      abz * acx - abx * acz,
      abx * acy - aby * acx,
    );
    if (area2 < 1e-12) degenerateTriangles++;

    const keys = [v0, v1, v2].map((v) =>
      v.map((val) => (val === 0 ? 0 : val)).join(','),
    );
    for (let e = 0; e < 3; e++) {
      const k1 = keys[e];
      const k2 = keys[(e + 1) % 3];
      const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      const entry = edges.get(edgeKey) ?? { count: 0, balance: 0 };
      entry.count++;
      entry.balance += k1 < k2 ? 1 : -1;
      edges.set(edgeKey, entry);
    }
  }

  let closed = degenerateTriangles === 0;
  if (closed) {
    for (const edge of edges.values()) {
      if (edge.count !== 2 || edge.balance !== 0) {
        closed = false;
        break;
      }
    }
  }

  const warnings: string[] = closed
    ? ['Kanten geschlossen. Selbstüberschneidungen und überlappende Körper sind nicht geprüft.']
    : ['Offene, nicht-mannigfaltige, degenerierte oder inkonsistent orientierte Kanten: kein belastbares Volumen.'];

  return {
    positions: new Float32Array(coords),
    triangles: coords.length / 9,
    min,
    max,
    size,
    volume: closed ? Math.abs(signedVolume) : null,
    closed,
    degenerateTriangles,
    format,
    warnings,
  };
}

/**
 * Evaluate the highest Z surface of the aligned STL mesh (XY min -> 0, Z max -> 0)
 * at a given (x, y) point using exact barycentric 2D point-in-triangle projection.
 */
export function sampleAlignedMeshZ(mesh: StlMesh, x: number, y: number): number | null {
  const pos = mesh.positions;
  const ox = mesh.min[0];
  const oy = mesh.min[1];
  const oz = mesh.max[2];
  let bestZ: number | null = null;

  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i] - ox;
    const ay = pos[i + 1] - oy;
    const bx = pos[i + 3] - ox;
    const by = pos[i + 4] - oy;
    const cx = pos[i + 6] - ox;
    const cy = pos[i + 7] - oy;

    // Fast AABB rejection
    if (
      x < Math.min(ax, bx, cx) - 1e-6 ||
      x > Math.max(ax, bx, cx) + 1e-6 ||
      y < Math.min(ay, by, cy) - 1e-6 ||
      y > Math.max(ay, by, cy) + 1e-6
    ) {
      continue;
    }

    const v0x = cx - ax;
    const v0y = cy - ay;
    const v1x = bx - ax;
    const v1y = by - ay;
    const v2x = x - ax;
    const v2y = y - ay;

    const denom = v0x * v1y - v1x * v0y;
    if (Math.abs(denom) < 1e-12) continue;

    const u = (v2x * v1y - v1x * v2y) / denom;
    const v = (v0x * v2y - v2x * v0y) / denom;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
      const az = pos[i + 2] - oz;
      const bz = pos[i + 5] - oz;
      const cz = pos[i + 8] - oz;
      const z = az + u * (cz - az) + v * (bz - az);
      if (bestZ === null || z > bestZ) {
        bestZ = z;
      }
    }
  }
  return bestZ;
}

/**
 * Sample tool-centerline & perimeter points along linearized toolpath motions against
 * the aligned STL mesh surface. Reports exact Z penetration where toolBottomZ < meshZ - tol.
 * Explicitly bounded: checks flat-endmill bottom disk against STL Z-surface only (no holder/fixture model).
 */
export function checkToolpathAgainstMesh(
  mesh: StlMesh,
  motions: MotionSegment[],
  toolDiameter: number,
  sampleStepMm = 2.0,
): GougeReport {
  const radius = toolDiameter / 2;
  const tol = 0.02; // 20 um numerical tolerance
  const offsets: [number, number][] = [
    [0, 0],
    [radius * 0.9, 0],
    [-radius * 0.9, 0],
    [0, radius * 0.9],
    [0, -radius * 0.9],
  ];

  let checkedSamples = 0;
  let gougeCount = 0;
  let maxPenetrationMm = 0;
  const samples: GougeSample[] = [];
  const maxStoredSamples = 80;

  for (let segIdx = 0; segIdx < motions.length; segIdx++) {
    const m = motions[segIdx];
    const dx = m.to[0] - m.from[0];
    const dy = m.to[1] - m.from[1];
    const dz = m.to[2] - m.from[2];
    const dist = Math.hypot(dx, dy, dz);
    const steps = Math.max(1, Math.min(60, Math.ceil(dist / sampleStepMm)));

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = m.from[0] + dx * t;
      const py = m.from[1] + dy * t;
      const pz = m.from[2] + dz * t;
      checkedSamples++;

      // Skip points clearly above Z=0 (top of aligned STL)
      if (pz >= -tol) continue;

      let worstMeshZ: number | null = null;
      for (const [ox, oy] of offsets) {
        const z = sampleAlignedMeshZ(mesh, px + ox, py + oy);
        if (z !== null && (worstMeshZ === null || z > worstMeshZ)) {
          worstMeshZ = z;
        }
      }

      if (worstMeshZ !== null && pz < worstMeshZ - tol) {
        const pen = worstMeshZ - pz;
        gougeCount++;
        if (pen > maxPenetrationMm) maxPenetrationMm = pen;
        if (samples.length < maxStoredSamples) {
          samples.push({
            point: [px, py, pz],
            meshZ: worstMeshZ,
            toolBottomZ: pz,
            penetrationMm: pen,
            segmentIndex: segIdx,
          });
        }
      }
    }
  }

  return {
    checkedSamples,
    gougeCount,
    maxPenetrationMm,
    samples,
    sampleStepMm,
    note: `Stichproben-Prüfung (Schrittweite ${sampleStepMm} mm, 5-Punkt-Fräserboden gegen ausgerichtete STL-Oberfläche). Kein Werkzeughalter-, Schaft- oder Spannmittelmodell.`,
  };
}
