import { sampleAlignedMeshZ } from './stl';
import type { MotionSegment, StlMesh, StockHeightfield, VerifyHeatmap } from './types';

/**
 * Deterministic 2.5D Heightfield (Z-Map) Material Removal Simulator.
 * Initializes stock top at Z = 0 (bottom at -stockHeight) and sweeps a flat-endmill
 * cylinder of diameter `toolDiameter` along all active cutting motions up to `visibleCount`.
 *
 * Honest scope: models 3-axis vertical flat-endmill material removal on a discrete XY grid;
 * does not model undercuts, ball-nose geometry, tool holders, or chip evacuation.
 */
export function simulateStockRemoval(
  width: number,
  height: number,
  stockHeight: number,
  toolDiameter: number,
  motions: MotionSegment[],
  visibleCount: number,
  maxCellsPerAxis = 84,
): StockHeightfield {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const safeZ = Math.max(1, stockHeight);
  const aspect = safeW / safeH;

  let nx: number;
  let ny: number;
  if (aspect >= 1) {
    nx = maxCellsPerAxis;
    ny = Math.max(16, Math.round(maxCellsPerAxis / aspect));
  } else {
    ny = maxCellsPerAxis;
    nx = Math.max(16, Math.round(maxCellsPerAxis * aspect));
  }

  const dx = safeW / nx;
  const dy = safeH / ny;
  const zValues = new Float32Array(nx * ny); // initialized to 0 (stock top)
  const defaultRadius = Math.max(0.1, toolDiameter / 2);
  const stepDist = Math.max(0.5, Math.min(dx, dy) * 0.65);

  const count = Math.min(motions.length, Math.max(0, visibleCount));

  for (let s = 0; s < count; s++) {
    const m = motions[s];
    if (m.kind === 'rapid') continue;
    // Skip moves completely above stock top
    if (m.from[2] >= 0 && m.to[2] >= 0) continue;

    const radius = m.toolDiameter && m.toolDiameter > 0 ? m.toolDiameter / 2 : defaultRadius;
    const rSq = radius * radius;

    const segDx = m.to[0] - m.from[0];
    const segDy = m.to[1] - m.from[1];
    const segDz = m.to[2] - m.from[2];
    const segLen = Math.hypot(segDx, segDy, segDz);
    const steps = Math.max(1, Math.min(240, Math.ceil(segLen / stepDist)));

    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const cx = m.from[0] + segDx * t;
      const cy = m.from[1] + segDy * t;
      const cz = Math.max(-safeZ, m.from[2] + segDz * t);
      if (cz >= 0) continue;

      const ix0 = Math.max(0, Math.floor((cx - radius) / dx));
      const ix1 = Math.min(nx - 1, Math.ceil((cx + radius) / dx));
      const iy0 = Math.max(0, Math.floor((cy - radius) / dy));
      const iy1 = Math.min(ny - 1, Math.ceil((cy + radius) / dy));

      for (let iy = iy0; iy <= iy1; iy++) {
        const py = (iy + 0.5) * dy;
        const ddy = py - cy;
        const ddy2 = ddy * ddy;
        const rowOffset = iy * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = (ix + 0.5) * dx;
          const ddx = px - cx;
          if (ddx * ddx + ddy2 <= rSq) {
            const idx = rowOffset + ix;
            if (cz < zValues[idx]) {
              zValues[idx] = cz;
            }
          }
        }
      }
    }
  }

  let removedMm3 = 0;
  const cellArea = dx * dy;
  for (let i = 0; i < zValues.length; i++) {
    if (zValues[i] < 0) {
      removedMm3 += -zValues[i] * cellArea;
    }
  }

  const initialVolumeCm3 = (safeW * safeH * safeZ) / 1000;
  const removedVolumeCm3 = removedMm3 / 1000;
  const removedPercent = initialVolumeCm3 > 0 ? (removedVolumeCm3 / initialVolumeCm3) * 100 : 0;

  return {
    nx,
    ny,
    width: safeW,
    height: safeH,
    stockHeight: safeZ,
    cellSizeMm: Math.max(dx, dy),
    zValues,
    removedVolumeCm3,
    initialVolumeCm3,
    removedPercent,
  };
}

/**
 * Soll/Ist Verify Heatmap: compares every cell of the simulated carved stock heightfield
 * against the aligned STL target surface.
 * - diff > +tol: excess stock remaining (blue)
 * - |diff| <= tol: on-target within tolerance (green)
 * - diff < -tol: overcut / gouge into STL target (red)
 */
export function compareStockAgainstStl(
  hf: StockHeightfield,
  mesh: StlMesh,
  toleranceMm = 0.08,
): VerifyHeatmap {
  const { nx, ny, width, height, zValues } = hf;
  const dx = width / nx;
  const dy = height / ny;
  const diffValues = new Float32Array(nx * ny);

  let validCells = 0;
  let onTarget = 0;
  let excess = 0;
  let gouge = 0;
  let maxExcessMm = 0;
  let maxGougeMm = 0;

  for (let iy = 0; iy < ny; iy++) {
    const py = (iy + 0.5) * dy;
    const row = iy * nx;
    for (let ix = 0; ix < nx; ix++) {
      const px = (ix + 0.5) * dx;
      const idx = row + ix;
      const meshZ = sampleAlignedMeshZ(mesh, px, py);
      if (meshZ === null) {
        diffValues[idx] = Number.NaN;
        continue;
      }
      validCells++;
      const diff = zValues[idx] - meshZ;
      diffValues[idx] = diff;
      if (diff > toleranceMm) {
        excess++;
        if (diff > maxExcessMm) maxExcessMm = diff;
      } else if (diff < -toleranceMm) {
        gouge++;
        const g = -diff;
        if (g > maxGougeMm) maxGougeMm = g;
      } else {
        onTarget++;
      }
    }
  }

  const denom = Math.max(1, validCells);
  return {
    diffValues,
    toleranceMm,
    onTargetPercent: (onTarget / denom) * 100,
    excessPercent: (excess / denom) * 100,
    gougePercent: (gouge / denom) * 100,
    maxExcessMm,
    maxGougeMm,
  };
}
