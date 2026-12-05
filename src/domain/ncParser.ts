import { TOOLS } from './presets';
import type { MotionSegment, NcParseResult, Vec3 } from './types';

const ALLOWED_G = new Set([0, 1, 2, 3, 17, 20, 21, 40, 43, 49, 54, 80, 90, 91, 94]);
const ALLOWED_M = new Set([0, 1, 2, 3, 5, 6, 8, 9, 30]);
const ALLOWED_LETTERS = 'NGMXYZIJFSTHO';
const UNIQUE_WORDS = ['X', 'Y', 'Z', 'I', 'J', 'F', 'S', 'T', 'H'];
const MODAL_CONFLICTS: number[][] = [
  [0, 1, 2, 3],
  [20, 21],
  [90, 91],
  [43, 49],
];

const ARC_CHORD_SEGMENTS = 12;

/**
 * Linearizes a validated G2 (CW) / G3 (CCW) planar XY arc (G17) into chord MotionSegments
 * for exact 3D/2D rendering and gouge/time evaluation while preserving original arc kind & line number.
 */
function expandArcToSegments(
  from: Vec3,
  to: Vec3,
  iOffset: number,
  jOffset: number,
  cw: boolean,
  feed: number,
  line: number,
): MotionSegment[] {
  const cx = from[0] + iOffset;
  const cy = from[1] + jOffset;
  const rStart = Math.hypot(from[0] - cx, from[1] - cy);
  const rEnd = Math.hypot(to[0] - cx, to[1] - cy);

  if (rStart < 1e-5) {
    throw new Error('Kreisbogen-Radius ist 0.');
  }
  if (Math.abs(rStart - rEnd) > 0.05) {
    throw new Error(
      `Kreisbogen-Radius weicht ab (Start ${rStart.toFixed(3)} mm vs. Ende ${rEnd.toFixed(3)} mm).`,
    );
  }

  const startAngle = Math.atan2(from[1] - cy, from[0] - cx);
  const endAngle = Math.atan2(to[1] - cy, to[0] - cx);
  let sweep = endAngle - startAngle;

  if (cw) {
    if (sweep >= -1e-9) sweep -= Math.PI * 2;
  } else {
    if (sweep <= 1e-9) sweep += Math.PI * 2;
  }

  const steps = Math.max(4, Math.min(48, Math.ceil((Math.abs(sweep) / (Math.PI / 2)) * ARC_CHORD_SEGMENTS)));
  const out: MotionSegment[] = [];
  let prev: Vec3 = [...from];

  for (let s = 1; s <= steps; s++) {
    const frac = s / steps;
    const angle = startAngle + sweep * frac;
    const next: Vec3 =
      s === steps
        ? [...to]
        : [cx + Math.cos(angle) * rStart, cy + Math.sin(angle) * rStart, from[2] + (to[2] - from[2]) * frac];

    out.push({
      from: prev,
      to: next,
      kind: cw ? 'arc_cw' : 'arc_ccw',
      feed,
      line,
    });
    prev = next;
  }

  return out;
}

/**
 * Strict, fail-closed G-code parser supporting G0, G1, and planar G2/G3 (I/J) in G17.
 */
export function parseNcCode(text: string): NcParseResult {
  const motions: MotionSegment[] = [];
  const issues: string[] = [];

  if (!text.trim() || text.length > 1_000_000) {
    return {
      motions,
      issues: ['NC-Text fehlt oder ist größer als 1 MB.'],
      complete: false,
      lineCount: 0,
      arcCount: 0,
    };
  }

  const lines = text.split(/\r?\n/);
  if (lines.length > 20_000) {
    return {
      motions,
      issues: ['Maximal 20.000 NC-Zeilen erlaubt.'],
      complete: false,
      lineCount: lines.length,
      arcCount: 0,
    };
  }

  let pos: Vec3 = [0, 0, 0];
  let unitScale = 1; // G21 = mm, G20 = inch (25.4)
  let absolute = true; // G90 = true, G91 = false
  let motionMode: 0 | 1 | 2 | 3 | null = null;
  let feed: number | null = null;
  let activeToolNumber: number | undefined;
  let activeToolDiameter: number | undefined;
  let activeRpm: number | undefined;
  let arcCount = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const fail = (msg: string) => {
      issues.push(`Zeile ${idx + 1}: ${msg} Vorschau hier gestoppt.`);
    };

    const cleaned = lines[idx]
      .replace(/\([^()]*\)/g, '')
      .split(';')[0]
      .trim()
      .toUpperCase();

    if (!cleaned || cleaned === '%') continue;

    const matches = [...cleaned.matchAll(/([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g)];
    if (!matches.length || cleaned.replace(/([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g, '').trim()) {
      fail('Nicht unterstützte Syntax.');
      break;
    }

    const words = matches.map((m) => ({ letter: m[1], value: Number(m[2]) }));
    const invalid = words.find(
      (w) =>
        !Number.isFinite(w.value) ||
        Math.abs(w.value) > 1e7 ||
        !ALLOWED_LETTERS.includes(w.letter) ||
        (w.letter === 'G' && !ALLOWED_G.has(w.value)) ||
        (w.letter === 'M' && !ALLOWED_M.has(w.value)),
    );
    if (invalid) {
      fail(`${invalid.letter}${invalid.value} wird nicht unterstützt.`);
      break;
    }

    if (UNIQUE_WORDS.some((letter) => words.filter((w) => w.letter === letter).length > 1)) {
      fail('Mehrdeutige doppelte Wörter.');
      break;
    }

    const gCodes = words.filter((w) => w.letter === 'G').map((w) => w.value);
    if (MODAL_CONFLICTS.some((group) => gCodes.filter((g) => group.includes(g)).length > 1)) {
      fail('Widersprüchliche modale Befehle.');
      break;
    }

    if (gCodes.includes(20)) unitScale = 25.4;
    if (gCodes.includes(21)) unitScale = 1;
    if (gCodes.includes(90)) absolute = true;
    if (gCodes.includes(91)) absolute = false;
    if (gCodes.includes(0)) motionMode = 0;
    if (gCodes.includes(1)) motionMode = 1;
    if (gCodes.includes(2)) motionMode = 2;
    if (gCodes.includes(3)) motionMode = 3;

    const tWord = words.find((w) => w.letter === 'T');
    if (tWord !== undefined) {
      activeToolNumber = Math.round(tWord.value);
      activeToolDiameter = TOOLS.find((t) => t.toolNumber === activeToolNumber)?.diameter;
    }

    const sWord = words.find((w) => w.letter === 'S');
    if (sWord !== undefined && sWord.value > 0) {
      activeRpm = sWord.value;
    }

    const fWord = words.find((w) => w.letter === 'F');
    if (fWord !== undefined) {
      if (fWord.value <= 0) {
        fail('Vorschub muss > 0 sein.');
        break;
      }
      feed = fWord.value * unitScale;
    }

    const axisWords = words.filter((w) => 'XYZ'.includes(w.letter));
    const ijWords = words.filter((w) => w.letter === 'I' || w.letter === 'J');

    if (axisWords.length || ijWords.length) {
      if (motionMode === null) {
        fail('Kein G0/G1/G2/G3-Bewegungsmodus gesetzt.');
        break;
      }
      if (motionMode !== 0 && (!feed || feed <= 0)) {
        fail('Schnitt ohne gültigen Vorschub.');
        break;
      }

      const next: Vec3 = [...pos];
      for (const w of axisWords) {
        const axisIdx = 'XYZ'.indexOf(w.letter);
        next[axisIdx] = w.value * unitScale + (absolute ? 0 : pos[axisIdx]);
      }

      if (next.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e7)) {
        fail('Koordinatenbereich überschritten.');
        break;
      }

      if (motionMode === 2 || motionMode === 3) {
        if (!ijWords.length) {
          fail('G2/G3 erfordert I/J-Mittelpunktversatz.');
          break;
        }
        const iVal = (words.find((w) => w.letter === 'I')?.value ?? 0) * unitScale;
        const jVal = (words.find((w) => w.letter === 'J')?.value ?? 0) * unitScale;
        try {
          const arcSegs = expandArcToSegments(pos, next, iVal, jVal, motionMode === 2, feed!, idx + 1);
          for (const seg of arcSegs) {
            if (activeToolNumber !== undefined) seg.toolNumber = activeToolNumber;
            if (activeToolDiameter !== undefined) seg.toolDiameter = activeToolDiameter;
            if (activeRpm !== undefined) seg.rpm = activeRpm;
          }
          motions.push(...arcSegs);
          arcCount++;
        } catch (err) {
          fail(err instanceof Error ? err.message : 'Ungültiger Kreisbogen.');
          break;
        }
      } else {
        if (next.some((v, axis) => Math.abs(v - pos[axis]) > 1e-10)) {
          motions.push({
            from: [...pos],
            to: next,
            kind: motionMode === 0 ? 'rapid' : 'cut',
            feed: motionMode === 0 ? null : feed,
            ...(activeToolNumber !== undefined ? { toolNumber: activeToolNumber } : {}),
            ...(activeToolDiameter !== undefined ? { toolDiameter: activeToolDiameter } : {}),
            ...(activeRpm !== undefined ? { rpm: activeRpm } : {}),
            line: idx + 1,
          });
        }
      }
      pos = next;
    }

    if (words.some((w) => w.letter === 'M' && (w.value === 2 || w.value === 30))) {
      break;
    }
  }

  if (!motions.length && !issues.length) {
    issues.push('Keine unterstützten Bewegungen gefunden.');
  }

  return {
    motions,
    issues,
    complete: issues.length === 0,
    lineCount: lines.length,
    arcCount,
  };
}
