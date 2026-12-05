import type { MotionSegment, PostprocessorDialect } from './types';

export interface PostprocessOptions {
  motions: MotionSegment[];
  rpm: number;
  safeZ: number;
  toolNumber: number;
  dialect: PostprocessorDialect;
  activeOperations: string[];
}

const DIALECT_LABELS: Record<PostprocessorDialect, string> = {
  'fanuc-haas': 'FANUC / HAAS',
  grbl: 'GRBL 1.1',
  linuxcnc: 'LINUXCNC',
};

/**
 * Deterministic multi-dialect G-code postprocessor with strict pre-emission safety invariants.
 */
export function postprocessToolpath(opts: PostprocessOptions): string {
  const { motions, rpm, safeZ, toolNumber, dialect, activeOperations } = opts;

  if (!motions.length || !Number.isFinite(rpm) || rpm < 1 || !Number.isFinite(safeZ) || safeZ <= 0) {
    throw new Error('Ungültiger NC-Auftrag.');
  }
  if (!Number.isInteger(toolNumber) || toolNumber < 1 || toolNumber > 99) {
    throw new Error('Werkzeugnummer muss ganzzahlig zwischen 1 und 99 liegen.');
  }

  const first = motions[0];
  if (
    first.kind !== 'rapid' ||
    first.from.some((v) => v !== 0) ||
    first.to[0] !== 0 ||
    first.to[1] !== 0 ||
    first.to[2] !== safeZ
  ) {
    throw new Error('Erste Bahnbewegung muss reiner Z-Rückzug aus dem Vorschau-Ursprung sein.');
  }

  for (let i = 0; i < motions.length; i++) {
    const seg = motions[i];
    if ([...seg.from, ...seg.to].some((v) => !Number.isFinite(v))) {
      throw new Error('Ungültige Bahnkoordinate.');
    }
    if (i > 0 && seg.from.some((v, axis) => Math.abs(v - motions[i - 1].to[axis]) > 1e-6)) {
      throw new Error('Bahn ist nicht kontinuierlich.');
    }
    if (
      seg.kind === 'rapid' &&
      (seg.from[0] !== seg.to[0] || seg.from[1] !== seg.to[1]) &&
      Math.min(seg.from[2], seg.to[2]) < safeZ - 1e-6
    ) {
      throw new Error('XY-Eilgang unter Sicherheits-Z.');
    }
    if (seg.kind !== 'rapid' && (!seg.feed || !Number.isFinite(seg.feed) || seg.feed <= 0)) {
      throw new Error('Schnittvorschub fehlt.');
    }
    if ((seg.kind === 'arc_cw' || seg.kind === 'arc_ccw') && !seg.centerOffset) {
      throw new Error('Kreisbogen ohne I/J-Mittelpunktversatz.');
    }
  }

  if (motions[motions.length - 1].to[2] < safeZ - 1e-6) {
    throw new Error('Bahn endet nicht auf Sicherheits-Z.');
  }

  const lines: string[] = [];
  const opsLabel = activeOperations.length ? activeOperations.join(' + ') : 'CAM STUDY';

  if (dialect !== 'grbl') {
    lines.push('%');
    lines.push(`O2001 (NEUROCAM 2.0 - ${DIALECT_LABELS[dialect]} - ${opsLabel})`);
  } else {
    lines.push(`(NEUROCAM 2.0 - ${DIALECT_LABELS[dialect]} - ${opsLabel})`);
  }

  lines.push('(NOT VERIFIED FOR MACHINING - CHECK OFFSETS AND CLEARANCE)');
  lines.push(`(G54: XY STOCK CORNER - Z0 STOCK TOP - TOOL T${toolNumber} H${toolNumber})`);
  lines.push('(FIRST POSITION ASSUMED XYZ0 FOR PREVIEW ONLY)');
  lines.push(`(SAFE Z ${safeZ.toFixed(3)} MM - CLEAR ALL FIXTURES)`);

  const initialTool = motions[0].toolNumber ?? toolNumber;
  const initialRpm = motions[0].rpm ?? rpm;

  if (dialect === 'grbl') {
    lines.push('G21 G90 G17 G94 G54');
    lines.push(`(TOOL T${initialTool})`);
    lines.push(`S${Math.round(initialRpm)} M3`);
  } else {
    lines.push('G21 G90 G17 G94 G40 G49 G80');
    lines.push('G54');
    lines.push(`T${initialTool} M6`);
    lines.push(`S${Math.round(initialRpm)} M3`);
    lines.push('M8');
  }

  let currentOp: string | undefined;
  let activeTool = initialTool;

  for (let i = 0; i < motions.length; i++) {
    const seg = motions[i];
    const segTool = seg.toolNumber ?? activeTool;
    const segRpm = seg.rpm ?? rpm;

    if (segTool !== activeTool) {
      activeTool = segTool;
      if (dialect === 'grbl') {
        lines.push('M5');
        lines.push(`G0 Z${safeZ.toFixed(3)}`);
        lines.push(`(MANUAL TOOL CHANGE: T${activeTool})`);
        lines.push('M0');
        lines.push(`S${Math.round(segRpm)} M3`);
      } else {
        lines.push('M9');
        lines.push('M5');
        lines.push(`G0 Z${safeZ.toFixed(3)}`);
        lines.push(`T${activeTool} M6`);
        lines.push(`S${Math.round(segRpm)} M3`);
        lines.push(`G0 G43 H${activeTool} Z${safeZ.toFixed(3)}`);
        lines.push('M8');
      }
    }

    if (seg.operation && seg.operation !== currentOp) {
      currentOp = seg.operation;
      lines.push(`(OP: ${currentOp.toUpperCase()} · T${activeTool})`);
    }

    const sameXY =
      i === 0 ||
      (Math.abs(seg.to[0] - seg.from[0]) < 1e-6 && Math.abs(seg.to[1] - seg.from[1]) < 1e-6);
    const xyPart = sameXY ? '' : ` X${seg.to[0].toFixed(3)} Y${seg.to[1].toFixed(3)}`;
    const zPart = ` Z${seg.to[2].toFixed(3)}`;
    const hComp = i === 0 && dialect !== 'grbl' ? ` G43 H${activeTool}` : '';

    if (seg.kind === 'rapid') {
      lines.push(`G0${hComp}${xyPart}${zPart}`);
    } else if (seg.kind === 'cut') {
      lines.push(`G1${xyPart}${zPart} F${seg.feed!.toFixed(3)}`);
    } else {
      const code = seg.kind === 'arc_cw' ? 'G2' : 'G3';
      const [ci, cj] = seg.centerOffset!;
      lines.push(
        `${code} X${seg.to[0].toFixed(3)} Y${seg.to[1].toFixed(3)}${zPart} I${ci.toFixed(3)} J${cj.toFixed(3)} F${seg.feed!.toFixed(3)}`,
      );
    }
  }

  if (dialect !== 'grbl') {
    lines.push('M9');
  }
  lines.push('M5');
  lines.push('M30');
  if (dialect !== 'grbl') {
    lines.push('%');
  }

  return lines.join('\n') + '\n';
}
