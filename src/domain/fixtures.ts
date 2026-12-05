import type {
  FixtureCheckReport,
  FixtureCollision,
  HolderConfig,
  MotionSegment,
  ToolPreset,
  ViseConfig,
} from './types';

export interface ViseJawBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Computes the two physical vise jaw AABBs gripping the stock along Y=0 and Y=height. */
export function getViseJawBoxes(
  width: number,
  height: number,
  stockHeight: number,
  vise: ViseConfig,
): [ViseJawBox, ViseJawBox] {
  const topZ = -stockHeight + vise.clampDepth;
  const bottomZ = topZ - vise.jawHeight;
  const overhangX = 8;

  const frontJaw: ViseJawBox = {
    minX: -overhangX,
    maxX: width + overhangX,
    minY: -vise.jawThickness,
    maxY: 0,
    minZ: bottomZ,
    maxZ: topZ,
  };
  const backJaw: ViseJawBox = {
    minX: -overhangX,
    maxX: width + overhangX,
    minY: height,
    maxY: height + vise.jawThickness,
    minZ: bottomZ,
    maxZ: topZ,
  };
  return [frontJaw, backJaw];
}

function cylinderIntersectsBox(
  cx: number,
  cy: number,
  zMin: number,
  zMax: number,
  radius: number,
  box: ViseJawBox,
): boolean {
  if (zMax <= box.minZ + 1e-4 || zMin >= box.maxZ - 1e-4) return false;
  const clampedX = Math.max(box.minX, Math.min(cx, box.maxX));
  const clampedY = Math.max(box.minY, Math.min(cy, box.maxY));
  const dx = cx - clampedX;
  const dy = cy - clampedY;
  return dx * dx + dy * dy < (radius - 0.05) * (radius - 0.05);
}

/**
 * Deterministic geometric collision check for:
 * 1. Tool + holder cylinder against vise jaws
 * 2. Tool holder cylinder (above stickout) colliding with stock top (Z <= 0)
 * 3. Cutting depth exceeding flute length (non-cutting shank rub)
 */
export function checkFixtureAndHolderCollisions(
  motions: MotionSegment[],
  width: number,
  height: number,
  stockHeight: number,
  vise: ViseConfig,
  holder: HolderConfig,
  defaultTool: ToolPreset,
  toolsByNumber: Map<number, ToolPreset>,
): FixtureCheckReport {
  const collisions: FixtureCollision[] = [];
  let viseHits = 0;
  let holderHits = 0;
  let fluteDepthWarnings = 0;
  const jaws = vise.enabled ? getViseJawBoxes(width, height, stockHeight, vise) : null;

  for (let i = 0; i < motions.length; i++) {
    const m = motions[i];
    const tool = (m.toolNumber ? toolsByNumber.get(m.toolNumber) : undefined) ?? defaultTool;
    const toolR = (m.toolDiameter ?? tool.diameter) / 2;
    const holderR = holder.holderDiameter / 2;

    const dx = m.to[0] - m.from[0];
    const dy = m.to[1] - m.from[1];
    const dz = m.to[2] - m.from[2];
    const dist = Math.hypot(dx, dy, dz);
    const steps = Math.max(1, Math.min(40, Math.ceil(dist / 3)));

    let segViseHit = false;
    let segHolderHit = false;
    let segFluteWarn = false;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = m.from[0] + dx * t;
      const py = m.from[1] + dy * t;
      const pz = m.from[2] + dz * t;
      const holderBottomZ = pz + holder.stickout;

      // 1. Check vise jaw collision (both tool and holder)
      if (jaws && !segViseHit) {
        for (const jaw of jaws) {
          const hitTool = cylinderIntersectsBox(px, py, pz, holderBottomZ, toolR, jaw);
          const hitHolder = cylinderIntersectsBox(px, py, holderBottomZ, holderBottomZ + 40, holderR, jaw);
          if (hitTool || hitHolder) {
            segViseHit = true;
            viseHits++;
            if (collisions.length < 30) {
              collisions.push({
                kind: 'vise-jaw',
                segmentIndex: i,
                point: [px, py, pz],
                message: hitHolder
                  ? `Werkzeughalter kollidiert mit Schraubstockbacke bei Z=${pz.toFixed(1)} mm.`
                  : `Werkzeug kollidiert mit Schraubstockbacke bei Z=${pz.toFixed(1)} mm.`,
              });
            }
            break;
          }
        }
      }

      // 2. Check holder crash into stock top (Z <= 0) when holder XY overlaps stock
      if (!segHolderHit && holderBottomZ <= 0.5) {
        const overStock =
          px + holderR > 0 && px - holderR < width && py + holderR > 0 && py - holderR < height;
        if (overStock) {
          segHolderHit = true;
          holderHits++;
          if (collisions.length < 30) {
            collisions.push({
              kind: 'holder-stock',
              segmentIndex: i,
              point: [px, py, pz],
              message: `Auskraglänge (${holder.stickout} mm) zu gering: Werkzeughalter berührt Rohteiloberseite bei Z=${pz.toFixed(1)} mm.`,
            });
          }
        }
      }

      // 3. Check cut depth > flute length
      if (!segFluteWarn && m.kind !== 'rapid' && -pz > tool.fluteLength + 0.1) {
        segFluteWarn = true;
        fluteDepthWarnings++;
        if (collisions.length < 30) {
          collisions.push({
            kind: 'flute-depth',
            segmentIndex: i,
            point: [px, py, pz],
            message: `Bearbeitungstiefe (${(-pz).toFixed(1)} mm) überschreitet Schneidenlänge (${tool.fluteLength} mm) von T${tool.toolNumber}.`,
          });
        }
      }
    }
  }

  return {
    collisions,
    viseHits,
    holderHits,
    fluteDepthWarnings,
  };
}
