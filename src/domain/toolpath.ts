import { TOOLS } from './presets';
import { offsetClosedLoopOutward, sliceStlAtZ } from './slicer';
import type {
  ContourConfig,
  DrillConfig,
  FacingConfig,
  JobSettings,
  MotionKind,
  MotionSegment,
  OperationKind,
  PocketConfig,
  StlMesh,
  TrochoidalConfig,
  Vec3,
  WaterlineConfig,
} from './types';

const MAX_SEGMENTS = 20_000;
const EPS = 1e-9;

interface ActiveToolCtx {
  toolNumber: number;
  diameter: number;
  rpm: number;
  feed: number;
}

interface PathBuilder {
  segments: MotionSegment[];
  pos: Vec3;
  setTool: (ctx: ActiveToolCtx) => void;
  move: (
    to: Vec3,
    kind: MotionKind,
    feed?: number | null,
    op?: OperationKind,
    centerOffset?: [number, number],
  ) => void;
}

function createBuilder(initialTool: ActiveToolCtx): PathBuilder {
  const segments: MotionSegment[] = [];
  let pos: Vec3 = [0, 0, 0];
  let currentTool: ActiveToolCtx = initialTool;

  const move = (
    to: Vec3,
    kind: MotionKind,
    feed: number | null = null,
    op?: OperationKind,
    centerOffset?: [number, number],
  ) => {
    if (
      kind !== 'arc_cw' &&
      kind !== 'arc_ccw' &&
      Math.abs(to[0] - pos[0]) < EPS &&
      Math.abs(to[1] - pos[1]) < EPS &&
      Math.abs(to[2] - pos[2]) < EPS
    ) {
      return;
    }
    if (segments.length >= MAX_SEGMENTS) {
      throw new Error(`Zu viele Bahnsegmente (max. ${MAX_SEGMENTS.toLocaleString('de-DE')}). Bahnabstand oder Zustellung erhöhen.`);
    }
    segments.push({
      from: [...pos],
      to: [...to],
      kind,
      feed: kind === 'rapid' ? null : feed,
      toolNumber: currentTool.toolNumber,
      toolDiameter: currentTool.diameter,
      rpm: currentTool.rpm,
      ...(centerOffset ? { centerOffset } : {}),
      ...(op ? { operation: op } : {}),
    });
    pos = [...to];
  };

  return {
    segments,
    get pos() {
      return pos;
    },
    setTool: (ctx) => {
      currentTool = ctx;
    },
    move,
  };
}

function assertRange(name: string, value: number, min = 0.01, max = 1e6): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name}: Wert zwischen ${min} und ${max.toLocaleString('de-DE')} erforderlich.`);
  }
}

function appendFacing(
  b: PathBuilder,
  s: JobSettings,
  cfg: FacingConfig,
  feed: number,
): void {
  assertRange('Planfräsen Abtrag', cfg.depth);
  assertRange('Planfräsen ap', cfg.stepDown);
  assertRange('Planfräsen ae', cfg.stepOver);
  if (cfg.depth >= s.stockHeight) {
    throw new Error('Planfräsen: Abtrag muss kleiner als die Rohteilhöhe sein.');
  }
  if (cfg.stepOver > s.diameter) {
    throw new Error('Planfräsen: Bahnabstand ae darf den Werkzeugdurchmesser nicht überschreiten.');
  }

  const passes = Math.ceil(s.height / cfg.stepOver) + 1;
  const layers = Math.ceil(cfg.depth / cfg.stepDown);
  const xMin = -s.diameter / 2 - 2;
  const xMax = s.width + s.diameter / 2 + 2;

  for (let layer = 1; layer <= layers; layer++) {
    const z = -Math.min(cfg.depth, layer * cfg.stepDown);
    if (cfg.pattern === 'zigzag') {
      b.move([xMin, 0, s.safeZ], 'rapid', null, 'facing');
      b.move([xMin, 0, z], 'cut', s.plungeFeed, 'facing');
      for (let p = 0; p < passes; p++) {
        const y = Math.min(s.height, p * cfg.stepOver);
        const targetX = p % 2 === 0 ? xMax : xMin;
        if (p > 0) {
          b.move([b.pos[0], y, z], 'cut', feed, 'facing');
        }
        b.move([targetX, y, z], 'cut', feed, 'facing');
      }
      b.move([b.pos[0], b.pos[1], s.safeZ], 'rapid', null, 'facing');
    } else {
      // One-way (gleichlauf-konsistent in +X Richtung)
      for (let p = 0; p < passes; p++) {
        const y = Math.min(s.height, p * cfg.stepOver);
        b.move([xMin, y, s.safeZ], 'rapid', null, 'facing');
        b.move([xMin, y, z], 'cut', s.plungeFeed, 'facing');
        b.move([xMax, y, z], 'cut', feed, 'facing');
        b.move([xMax, y, s.safeZ], 'rapid', null, 'facing');
      }
    }
  }
}

function appendPocket(
  b: PathBuilder,
  s: JobSettings,
  cfg: PocketConfig,
  feed: number,
): void {
  assertRange('Tasche Länge X', cfg.lengthX);
  assertRange('Tasche Länge Y', cfg.lengthY);
  assertRange('Tasche Tiefe', cfg.depth);
  assertRange('Tasche ap', cfg.stepDown);
  assertRange('Tasche ae', cfg.stepOver);
  assertRange('Tasche Rampenwinkel', cfg.rampAngleDeg, 1, 45);
  if (!Number.isFinite(cfg.finishAllowance) || cfg.finishAllowance < 0 || cfg.finishAllowance > s.diameter) {
    throw new Error('Tasche: Schlichtaufmaß muss zwischen 0 und D liegen.');
  }
  if (cfg.depth >= s.stockHeight) {
    throw new Error('Tasche: Tiefe muss kleiner als die Rohteilhöhe sein.');
  }
  if (cfg.stepOver > s.diameter) {
    throw new Error('Tasche: Bahnabstand ae darf D nicht überschreiten.');
  }

  const r = s.diameter / 2;
  const roughHalfX = cfg.lengthX / 2 - r - cfg.finishAllowance;
  const roughHalfY = cfg.lengthY / 2 - r - cfg.finishAllowance;
  const finishHalfX = cfg.lengthX / 2 - r;
  const finishHalfY = cfg.lengthY / 2 - r;

  if (finishHalfX <= 0.05 || finishHalfY <= 0.05) {
    throw new Error('Tasche ist zu klein für den gewählten Werkzeugdurchmesser.');
  }

  const layers = Math.ceil(cfg.depth / cfg.stepDown);
  let prevZ = 0;

  for (let layer = 1; layer <= layers; layer++) {
    const z = -Math.min(cfg.depth, layer * cfg.stepDown);
    const dz = Math.abs(z - prevZ);
    const rampAngleRad = (cfg.rampAngleDeg * Math.PI) / 180;
    const idealRampLen = dz / Math.tan(rampAngleRad);
    const maxRampX = Math.max(0.5, Math.min(roughHalfX > 0 ? roughHalfX : finishHalfX, idealRampLen / 2));

    // Rapid to ramp start near pocket center
    const startX = cfg.centerX - maxRampX;
    const endX = cfg.centerX + maxRampX;
    b.move([startX, cfg.centerY, s.safeZ], 'rapid', null, 'pocket');
    b.move([startX, cfg.centerY, prevZ + 0.5], 'rapid', null, 'pocket');

    // Linear Z-ramp entry (back-and-forth if dz needs more horizontal travel)
    const zMid = prevZ - dz / 2;
    b.move([endX, cfg.centerY, zMid], 'cut', Math.min(feed, s.plungeFeed * 1.5), 'pocket');
    b.move([startX, cfg.centerY, z], 'cut', Math.min(feed, s.plungeFeed * 1.5), 'pocket');
    b.move([cfg.centerX, cfg.centerY, z], 'cut', feed, 'pocket');

    // Concentric outward rectangular rings (CCW = climb inside pocket)
    if (roughHalfX > 0 && roughHalfY > 0) {
      const rings = Math.max(1, Math.ceil(Math.max(roughHalfX, roughHalfY) / cfg.stepOver));
      for (let k = 1; k <= rings; k++) {
        const frac = k / rings;
        const hx = roughHalfX * frac;
        const hy = roughHalfY * frac;
        const x0 = cfg.centerX - hx;
        const x1 = cfg.centerX + hx;
        const y0 = cfg.centerY - hy;
        const y1 = cfg.centerY + hy;

        b.move([x0, y0, z], 'cut', feed, 'pocket');
        b.move([x1, y0, z], 'cut', feed, 'pocket');
        b.move([x1, y1, z], 'cut', feed, 'pocket');
        b.move([x0, y1, z], 'cut', feed, 'pocket');
        b.move([x0, y0, z], 'cut', feed, 'pocket');
      }
    }

    // Optional finishing wall pass
    if (cfg.finishAllowance > 0) {
      const x0 = cfg.centerX - finishHalfX;
      const x1 = cfg.centerX + finishHalfX;
      const y0 = cfg.centerY - finishHalfY;
      const y1 = cfg.centerY + finishHalfY;
      b.move([x0, y0, z], 'cut', feed * 0.85, 'pocket');
      b.move([x1, y0, z], 'cut', feed * 0.85, 'pocket');
      b.move([x1, y1, z], 'cut', feed * 0.85, 'pocket');
      b.move([x0, y1, z], 'cut', feed * 0.85, 'pocket');
      b.move([x0, y0, z], 'cut', feed * 0.85, 'pocket');
    }

    b.move([cfg.centerX, cfg.centerY, z], 'cut', feed, 'pocket');
    b.move([cfg.centerX, cfg.centerY, s.safeZ], 'rapid', null, 'pocket');
    prevZ = z;
  }
}

function appendContour(
  b: PathBuilder,
  s: JobSettings,
  cfg: ContourConfig,
  feed: number,
): void {
  assertRange('Kontur Tiefe', cfg.depth);
  assertRange('Kontur ap', cfg.stepDown);
  if (!Number.isFinite(cfg.marginX) || cfg.marginX < 0 || !Number.isFinite(cfg.marginY) || cfg.marginY < 0) {
    throw new Error('Kontur: Randabstand muss ≥ 0 sein.');
  }
  if (cfg.depth >= s.stockHeight) {
    throw new Error('Kontur: Tiefe muss kleiner als die Rohteilhöhe sein.');
  }
  const partX0 = cfg.marginX;
  const partX1 = s.width - cfg.marginX;
  const partY0 = cfg.marginY;
  const partY1 = s.height - cfg.marginY;
  if (partX1 - partX0 <= 1 || partY1 - partY0 <= 1) {
    throw new Error('Kontur: verbleibende Konturgröße muss > 1 mm sein.');
  }

  const r = s.diameter / 2;
  const lead = Math.max(1, cfg.leadIn);
  const layers = Math.ceil(cfg.depth / cfg.stepDown);
  const isClimb = cfg.direction === 'climb'; // External CW = climb, CCW = conventional

  for (let layer = 1; layer <= layers; layer++) {
    const z = -Math.min(cfg.depth, layer * cfg.stepDown);

    if (isClimb) {
      // Clockwise around external rectangle (partX0..partX1, partY0..partY1) with tool offset r
      // Start on bottom-left tangent, lead in from -X
      const leadStart: Vec3 = [partX0 - r - lead, partY0, s.safeZ];
      b.move(leadStart, 'rapid', null, 'contour');
      b.move([leadStart[0], leadStart[1], z], 'cut', s.plungeFeed, 'contour');
      // Approach to left edge at (partX0 - r, partY0)
      b.move([partX0 - r, partY0, z], 'cut', feed, 'contour');
      // Up left edge -> (partX0 - r, partY1)
      b.move([partX0 - r, partY1, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        // CW 90-deg arc around (partX0, partY1) -> (partX0, partY1 + r)
        b.move([partX0, partY1 + r, z], 'arc_cw', feed, 'contour', [r, 0]);
      } else {
        b.move([partX0 - r, partY1 + r, z], 'cut', feed, 'contour');
        b.move([partX0, partY1 + r, z], 'cut', feed, 'contour');
      }
      // Across top edge -> (partX1, partY1 + r)
      b.move([partX1, partY1 + r, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        // CW 90-deg arc around (partX1, partY1) -> (partX1 + r, partY1)
        b.move([partX1 + r, partY1, z], 'arc_cw', feed, 'contour', [0, -r]);
      } else {
        b.move([partX1 + r, partY1 + r, z], 'cut', feed, 'contour');
        b.move([partX1 + r, partY1, z], 'cut', feed, 'contour');
      }
      // Down right edge -> (partX1 + r, partY0)
      b.move([partX1 + r, partY0, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        // CW 90-deg arc around (partX1, partY0) -> (partX1, partY0 - r)
        b.move([partX1, partY0 - r, z], 'arc_cw', feed, 'contour', [-r, 0]);
      } else {
        b.move([partX1 + r, partY0 - r, z], 'cut', feed, 'contour');
        b.move([partX1, partY0 - r, z], 'cut', feed, 'contour');
      }
      // Across bottom edge -> (partX0, partY0 - r)
      b.move([partX0, partY0 - r, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        // CW 90-deg arc around (partX0, partY0) -> (partX0 - r, partY0)
        b.move([partX0 - r, partY0, z], 'arc_cw', feed, 'contour', [0, r]);
      } else {
        b.move([partX0 - r, partY0 - r, z], 'cut', feed, 'contour');
        b.move([partX0 - r, partY0, z], 'cut', feed, 'contour');
      }
      // Lead-out
      b.move([partX0 - r - lead, partY0, z], 'cut', feed, 'contour');
      b.move([partX0 - r - lead, partY0, s.safeZ], 'rapid', null, 'contour');
    } else {
      // Counter-clockwise (conventional) around external rectangle
      const leadStart: Vec3 = [partX0, partY0 - r - lead, s.safeZ];
      b.move(leadStart, 'rapid', null, 'contour');
      b.move([leadStart[0], leadStart[1], z], 'cut', s.plungeFeed, 'contour');
      b.move([partX0, partY0 - r, z], 'cut', feed, 'contour');
      b.move([partX1, partY0 - r, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        b.move([partX1 + r, partY0, z], 'arc_ccw', feed, 'contour', [0, r]);
      } else {
        b.move([partX1 + r, partY0 - r, z], 'cut', feed, 'contour');
        b.move([partX1 + r, partY0, z], 'cut', feed, 'contour');
      }
      b.move([partX1 + r, partY1, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        b.move([partX1, partY1 + r, z], 'arc_ccw', feed, 'contour', [-r, 0]);
      } else {
        b.move([partX1 + r, partY1 + r, z], 'cut', feed, 'contour');
        b.move([partX1, partY1 + r, z], 'cut', feed, 'contour');
      }
      b.move([partX0, partY1 + r, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        b.move([partX0 - r, partY1, z], 'arc_ccw', feed, 'contour', [0, -r]);
      } else {
        b.move([partX0 - r, partY1 + r, z], 'cut', feed, 'contour');
        b.move([partX0 - r, partY1, z], 'cut', feed, 'contour');
      }
      b.move([partX0 - r, partY0, z], 'cut', feed, 'contour');
      if (cfg.cornerArcs) {
        b.move([partX0, partY0 - r, z], 'arc_ccw', feed, 'contour', [r, 0]);
      } else {
        b.move([partX0 - r, partY0 - r, z], 'cut', feed, 'contour');
        b.move([partX0, partY0 - r, z], 'cut', feed, 'contour');
      }
      b.move([partX0, partY0 - r - lead, z], 'cut', feed, 'contour');
      b.move([partX0, partY0 - r - lead, s.safeZ], 'rapid', null, 'contour');
    }
  }
}

function appendDrill(b: PathBuilder, s: JobSettings, cfg: DrillConfig): void {
  assertRange('Bohren Tiefe', cfg.depth);
  assertRange('Bohren Zustellung (Peck)', cfg.peckDepth);
  assertRange('Bohren Rückzugs-Z', cfg.retractZ, 0.5, s.safeZ);
  if (cfg.depth >= s.stockHeight) {
    throw new Error('Bohren: Tiefe muss kleiner als die Rohteilhöhe sein.');
  }
  const x0 = cfg.insetX;
  const x1 = s.width - cfg.insetX;
  const y0 = cfg.insetY;
  const y1 = s.height - cfg.insetY;
  if (x0 <= 0 || y0 <= 0 || x1 <= x0 || y1 <= y0) {
    throw new Error('Bohrbild: Randabstände passen nicht in das Rohteil.');
  }

  const holes: [number, number][] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];

  const pecks = Math.ceil(cfg.depth / cfg.peckDepth);
  for (const [hx, hy] of holes) {
    b.move([hx, hy, s.safeZ], 'rapid', null, 'drill');
    b.move([hx, hy, cfg.retractZ], 'rapid', null, 'drill');
    for (let k = 1; k <= pecks; k++) {
      const z = -Math.min(cfg.depth, k * cfg.peckDepth);
      b.move([hx, hy, z], 'cut', s.plungeFeed, 'drill');
      b.move([hx, hy, cfg.retractZ], 'rapid', null, 'drill');
    }
    b.move([hx, hy, s.safeZ], 'rapid', null, 'drill');
  }
}

function appendWaterline(
  b: PathBuilder,
  s: JobSettings,
  cfg: WaterlineConfig,
  mesh: StlMesh | undefined,
  feed: number,
): void {
  assertRange('STL-Schichten Tiefe', cfg.depth);
  assertRange('STL-Schichten ap', cfg.stepDown);
  if (!Number.isFinite(cfg.stockAllowance) || cfg.stockAllowance < 0 || cfg.stockAllowance > 20) {
    throw new Error('STL-Schichten: Aufmaß muss zwischen 0 und 20 mm liegen.');
  }
  if (cfg.depth >= s.stockHeight) {
    throw new Error('STL-Schichten: Tiefe muss kleiner als die Rohteilhöhe sein.');
  }
  if (!mesh) {
    throw new Error('STL-Schichten: STL-Netz für Z-Ebenen-Schnitt erforderlich.');
  }

  const offset = s.diameter / 2 + cfg.stockAllowance;
  const layers = Math.ceil(cfg.depth / cfg.stepDown);

  for (let layer = 1; layer <= layers; layer++) {
    const z = -Math.min(cfg.depth, layer * cfg.stepDown);
    const loops = sliceStlAtZ(mesh, z);
    for (const loop of loops) {
      if (!loop.closed || loop.points.length < 3) continue;
      // Offset closed external contour outward by tool radius + stockAllowance
      const pathPts = offsetClosedLoopOutward(loop.points, offset);
      if (pathPts.length < 3) continue;

      const start = pathPts[0];
      b.move([start[0], start[1], s.safeZ], 'rapid', null, 'waterline');
      b.move([start[0], start[1], z], 'cut', s.plungeFeed, 'waterline');
      for (let i = 1; i < pathPts.length; i++) {
        b.move([pathPts[i][0], pathPts[i][1], z], 'cut', feed, 'waterline');
      }
      b.move([start[0], start[1], z], 'cut', feed, 'waterline');
      b.move([start[0], start[1], s.safeZ], 'rapid', null, 'waterline');
    }
  }
}

function appendTrochoidal(
  b: PathBuilder,
  s: JobSettings,
  cfg: TrochoidalConfig,
  toolDiameter: number,
  feed: number,
): void {
  assertRange('Trochoidal Start X', cfg.startX, 0, 1e6);
  assertRange('Trochoidal Ende X', cfg.endX, 0, 1e6);
  assertRange('Trochoidal Nutbreite', cfg.slotWidth);
  assertRange('Trochoidal Tiefe', cfg.depth);
  assertRange('Trochoidal ap', cfg.stepDown);
  assertRange('Trochoidal Schrittweite', cfg.stepPitch, 0.2, 50);

  if (cfg.endX <= cfg.startX + 1) {
    throw new Error('Trochoidal: Ende X muss größer als Start X sein.');
  }
  if (cfg.slotWidth <= toolDiameter + 0.5) {
    throw new Error(`Trochoidal: Nutbreite (${cfg.slotWidth} mm) muss größer als Werkzeug-Ø (${toolDiameter} mm) + 0,5 mm sein.`);
  }
  if (cfg.depth >= s.stockHeight) {
    throw new Error('Trochoidal: Tiefe muss kleiner als die Rohteilhöhe sein.');
  }

  const loopR = (cfg.slotWidth - toolDiameter) / 2;
  const xFirst = cfg.startX + toolDiameter / 2 + loopR;
  const xLast = cfg.endX - toolDiameter / 2 - loopR;
  if (xLast <= xFirst) {
    throw new Error('Trochoidal: Nutlänge ist zu kurz für die gewählte Nutbreite.');
  }

  const layers = Math.ceil(cfg.depth / cfg.stepDown);
  const stepsPerLoop = 16;

  for (let layer = 1; layer <= layers; layer++) {
    const z = -Math.min(cfg.depth, layer * cfg.stepDown);
    const totalAdvance = xLast - xFirst;
    const loops = Math.max(1, Math.ceil(totalAdvance / cfg.stepPitch));

    // Rapid to start of first trochoidal circle
    b.move([xFirst + loopR, cfg.centerY, s.safeZ], 'rapid', null, 'trochoidal');
    b.move([xFirst + loopR, cfg.centerY, z], 'cut', s.plungeFeed, 'trochoidal');

    for (let k = 0; k <= loops; k++) {
      const cxStart = xFirst + (k / loops) * totalAdvance;
      const cxEnd = xFirst + (Math.min(k + 1, loops) / loops) * totalAdvance;
      for (let st = 1; st <= stepsPerLoop; st++) {
        const frac = st / stepsPerLoop;
        const theta = frac * Math.PI * 2;
        const cx = cxStart + (cxEnd - cxStart) * frac;
        const px = cx + Math.cos(theta) * loopR;
        const py = cfg.centerY + Math.sin(theta) * loopR;
        b.move([px, py, z], 'cut', feed, 'trochoidal');
      }
    }

    b.move([b.pos[0], b.pos[1], s.safeZ], 'rapid', null, 'trochoidal');
  }
}

function resolveOpTool(
  op: OperationKind,
  settings: JobSettings,
  defaultFeed: number,
  defaultRpm: number,
): ActiveToolCtx {
  const presetId = settings.operationTools?.[op];
  const preset = TOOLS.find((t) => t.id === presetId);
  if (!preset || preset.toolNumber === settings.toolNumber) {
    return {
      toolNumber: settings.toolNumber,
      diameter: settings.diameter,
      rpm: defaultRpm,
      feed: defaultFeed,
    };
  }
  const rpm = (settings.vc * 1000) / (Math.PI * preset.diameter);
  const feed = rpm * preset.teeth * settings.fz;
  return {
    toolNumber: preset.toolNumber,
    diameter: preset.diameter,
    rpm,
    feed,
  };
}

/**
 * Generates a continuous, safety-invariant-respecting multi-operation 2.5D toolpath.
 * Always starts with a pure Z rapid from [0, 0, 0] to [0, 0, safeZ] and ends at [0, 0, safeZ].
 */
export function generateJobToolpath(
  settings: JobSettings,
  feed: number,
  mesh?: StlMesh,
): MotionSegment[] {
  assertRange('Rohteil X', settings.width);
  assertRange('Rohteil Y', settings.height);
  assertRange('Rohteil Z', settings.stockHeight);
  assertRange('Durchmesser D', settings.diameter);
  assertRange('Sicherheits-Z', settings.safeZ);
  assertRange('Bahnvorschub', feed);
  assertRange('Zustellvorschub', settings.plungeFeed);

  const order: OperationKind[] = settings.operationOrder?.length
    ? settings.operationOrder
    : ['facing', 'pocket', 'trochoidal', 'contour', 'waterline', 'drill'];

  const enabledOps = order.filter((op) => settings[op]?.enabled);
  if (!enabledOps.length) {
    throw new Error(
      'Mindestens eine Bearbeitung (Planfräsen, Tasche, Trochoidal, Kontur, STL-Schichten oder Bohrbild) aktivieren.',
    );
  }

  const defaultRpm = (settings.vc * 1000) / (Math.PI * settings.diameter);
  const firstTool = resolveOpTool(enabledOps[0], settings, feed, defaultRpm);
  const b = createBuilder(firstTool);
  b.move([0, 0, settings.safeZ], 'rapid');

  for (const op of enabledOps) {
    const toolCtx = resolveOpTool(op, settings, feed, defaultRpm);
    b.setTool(toolCtx);
    const opSettings: JobSettings = {
      ...settings,
      diameter: toolCtx.diameter,
      toolNumber: toolCtx.toolNumber,
    };

    if (op === 'facing') {
      appendFacing(b, opSettings, settings.facing, toolCtx.feed);
    } else if (op === 'pocket') {
      appendPocket(b, opSettings, settings.pocket, toolCtx.feed);
    } else if (op === 'trochoidal') {
      appendTrochoidal(b, opSettings, settings.trochoidal, toolCtx.diameter, toolCtx.feed);
    } else if (op === 'contour') {
      appendContour(b, opSettings, settings.contour, toolCtx.feed);
    } else if (op === 'waterline') {
      appendWaterline(b, opSettings, settings.waterline, mesh, toolCtx.feed);
    } else if (op === 'drill') {
      appendDrill(b, opSettings, settings.drill);
    }
  }

  b.move([0, 0, settings.safeZ], 'rapid');
  return b.segments;
}
