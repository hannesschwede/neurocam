import { describe, expect, it } from 'vitest';
import { calculateCuttingData } from './cutting';
import { checkFixtureAndHolderCollisions } from './fixtures';
import { parseNcCode } from './ncParser';
import { postprocessToolpath } from './postprocessor';
import {
  BUILTIN_FIXTURES,
  DEFAULT_SETTINGS,
  MACHINES,
  MATERIALS,
  TOOLS,
} from './presets';
import {
  generateSetupSheetMarkdown,
  parseProjectJson,
  serializeProject,
} from './projectIo';
import { evaluateRules } from './rules';
import { offsetClosedLoopOutward, sliceStlAtZ } from './slicer';
import { checkToolpathAgainstMesh, parseStl } from './stl';
import { compareStockAgainstStl, simulateStockRemoval } from './stockSim';
import { estimateMotionTime } from './time';
import { generateJobToolpath } from './toolpath';
import type { JobSettings, MotionSegment, PostprocessorDialect } from './types';

function encodeAscii(str: string): ArrayBuffer {
  return new TextEncoder().encode(str).buffer;
}

describe('Cutting Data Formulas (Sandvik Coromant)', () => {
  it('computes exact metric n, vf, MRR, Pc, Pdrive, torque, and chip thinning', () => {
    const res = calculateCuttingData({
      diameter: 10,
      teeth: 3,
      vc: 250,
      fz: 0.06,
      ap: 1,
      ae: 5,
      kc: 700,
      efficiency: 0.8,
    });
    const expectedRpm = (250 * 1000) / (Math.PI * 10);
    const expectedFeed = expectedRpm * 3 * 0.06;
    const expectedMrr = (5 * 1 * expectedFeed) / 1000;
    const expectedPc = (700 * expectedMrr) / 60000;
    const expectedPdrive = expectedPc / 0.8;
    const expectedTorque = (9550 * expectedPdrive) / expectedRpm;

    expect(res.rpm).toBeCloseTo(expectedRpm, 6);
    expect(res.feed).toBeCloseTo(expectedFeed, 6);
    expect(res.mrr).toBeCloseTo(expectedMrr, 6);
    expect(res.cuttingPower).toBeCloseTo(expectedPc, 6);
    expect(res.drivePower).toBeCloseTo(expectedPdrive, 6);
    expect(res.torqueNm).toBeCloseTo(expectedTorque, 6);
    // ae = 5 === D/2 -> no radial chip thinning
    expect(res.chipThinningFactor).toBe(1);
    expect(res.meanChipThickness).toBeCloseTo(0.06, 6);
  });

  it('computes radial chip thinning when ae < D/2', () => {
    const res = calculateCuttingData({
      diameter: 10,
      teeth: 3,
      vc: 250,
      fz: 0.06,
      ap: 1,
      ae: 2.5,
      kc: 700,
      efficiency: 0.8,
    });
    expect(res.meanChipThickness).toBeCloseTo(0.06 * Math.sqrt(0.25), 6);
    expect(res.chipThinningFactor).toBeCloseTo(2, 6);
  });

  it('rejects invalid physical parameters', () => {
    expect(() =>
      calculateCuttingData({
        diameter: 10,
        teeth: 3,
        vc: 250,
        fz: 0.06,
        ap: 1,
        ae: 12,
        kc: 700,
        efficiency: 0.8,
      }),
    ).toThrow(/Werkzeugdurchmesser/);

    expect(() =>
      calculateCuttingData({
        diameter: 10,
        teeth: 2.5,
        vc: 250,
        fz: 0.06,
        ap: 1,
        ae: 5,
        kc: 700,
        efficiency: 0.8,
      }),
    ).toThrow(/ganzzahlig/);

    expect(() =>
      calculateCuttingData({
        diameter: 10,
        teeth: 3,
        vc: 250,
        fz: 0.06,
        ap: 1,
        ae: 5,
        kc: 700,
        efficiency: 1.2,
      }),
    ).toThrow(/Wirkungsgrad/);
  });
});

describe('STL Parser, Manifold Closure, & Gouge Sampling', () => {
  it('verifies all 3 built-in STL fixtures are watertight 2-manifold with exact analytical volumes', () => {
    const expectedVolumesCm3: Record<string, number> = {
      stufenblock: 81.0, // 80*50*14 + 50*50*10 = 56000 + 25000 = 81000 mm^3
      taschenblock: 86.848, // 80*50*24 - 44*26*8 = 96000 - 9152 = 86848 mm^3
      platte: 96.0, // 80*50*24 = 96000 mm^3
    };

    for (const fixture of BUILTIN_FIXTURES) {
      const mesh = parseStl(encodeAscii(fixture.stlText), 1);
      expect(mesh.closed, `${fixture.name} must be watertight 2-manifold`).toBe(true);
      expect(mesh.degenerateTriangles).toBe(0);
      expect(mesh.size).toEqual([80, 50, 24]);
      expect(mesh.volume).not.toBeNull();
      expect(mesh.volume! / 1000).toBeCloseTo(expectedVolumesCm3[fixture.id], 3);
    }
  });

  it('parses Binary STL and scales inches to mm accurately', () => {
    // Minimal 1-triangle Binary STL (open mesh -> closed=false, volume=null)
    const buf = new ArrayBuffer(84 + 50);
    const dv = new DataView(buf);
    dv.setUint32(80, 1, true);
    // v0=(0,0,0), v1=(1,0,0), v2=(0,1,0)
    dv.setFloat32(84 + 12 + 12, 1, true);
    dv.setFloat32(84 + 12 + 28, 1, true);

    const mesh = parseStl(buf, 25.4);
    expect(mesh.format).toBe('Binary');
    expect(mesh.triangles).toBe(1);
    expect(mesh.closed).toBe(false);
    expect(mesh.volume).toBeNull();
    expect(mesh.size[0]).toBeCloseTo(25.4, 4);
    expect(mesh.size[1]).toBeCloseTo(25.4, 4);
  });

  it('detects real STL gouging when tool cuts into solid geometry and reports 0 when clearing air/pocket', () => {
    const pocketFixture = BUILTIN_FIXTURES.find((f) => f.id === 'taschenblock')!;
    const pocketMesh = parseStl(encodeAscii(pocketFixture.stlText), 1);

    // Pocket is X in [18, 62], Y in [12, 38], Z in [-8, 0] (aligned to Z max = 0).
    // Moving a Ø6 tool cleanly inside the pocket at Z = -5 should have 0 gouges!
    const safeInsidePocket: MotionSegment[] = [
      { from: [30, 25, -5], to: [50, 25, -5], kind: 'cut', feed: 1000 },
    ];
    const cleanReport = checkToolpathAgainstMesh(pocketMesh, safeInsidePocket, 6, 2);
    expect(cleanReport.gougeCount).toBe(0);

    // Moving at Z = -10 (2 mm below pocket floor at Z = -8) MUST report gouges of ~2 mm!
    const tooDeep: MotionSegment[] = [
      { from: [30, 25, -10], to: [50, 25, -10], kind: 'cut', feed: 1000 },
    ];
    const gougeReport = checkToolpathAgainstMesh(pocketMesh, tooDeep, 6, 2);
    expect(gougeReport.gougeCount).toBeGreaterThan(0);
    expect(gougeReport.maxPenetrationMm).toBeCloseTo(2.0, 2);
  });
});

describe('2.5D Toolpath Generation, Postprocessor & Strict NC Parser Round-Trip', () => {
  const allOpsSettings: JobSettings = {
    ...DEFAULT_SETTINGS,
    facing: { ...DEFAULT_SETTINGS.facing, enabled: true, pattern: 'zigzag' },
    pocket: { ...DEFAULT_SETTINGS.pocket, enabled: true },
    contour: { ...DEFAULT_SETTINGS.contour, enabled: true, cornerArcs: true, direction: 'climb' },
    drill: { ...DEFAULT_SETTINGS.drill, enabled: true },
  };

  it.each<PostprocessorDialect>(['fanuc-haas', 'linuxcnc', 'grbl'])(
    'generates continuous multi-op toolpath and round-trips cleanly through %s dialect & NC parser',
    (dialect) => {
      const cut = calculateCuttingData({
        diameter: allOpsSettings.diameter,
        teeth: allOpsSettings.teeth,
        vc: allOpsSettings.vc,
        fz: allOpsSettings.fz,
        ap: 2,
        ae: 5,
        kc: allOpsSettings.kc,
        efficiency: allOpsSettings.efficiency,
      });

      const motions = generateJobToolpath(allOpsSettings, cut.feed);
      expect(motions.length).toBeGreaterThan(30);

      // Continuity invariant
      for (let i = 1; i < motions.length; i++) {
        for (let axis = 0; axis < 3; axis++) {
          expect(motions[i].from[axis]).toBeCloseTo(motions[i - 1].to[axis], 6);
        }
      }

      const nc = postprocessToolpath({
        motions,
        rpm: cut.rpm,
        safeZ: allOpsSettings.safeZ,
        toolNumber: allOpsSettings.toolNumber,
        dialect,
        activeOperations: ['FACING', 'POCKET', 'CONTOUR', 'DRILL'],
      });

      if (dialect === 'grbl') {
        expect(nc).not.toContain('G43');
        expect(nc).not.toContain('M6');
      } else {
        expect(nc).toContain('G43 H1');
        expect(nc).toContain('T1 M6');
      }

      const parsed = parseNcCode(nc);
      expect(parsed.issues).toEqual([]);
      expect(parsed.complete).toBe(true);
      // Contour with 2 Z-layers × 4 corners = 8 G2 arcs
      expect(parsed.arcCount).toBe(8);

      const time = estimateMotionTime(parsed.motions, MACHINES[0].rapid);
      expect(time.minutes).toBeGreaterThan(0);
      expect(time.cutDistance).toBeGreaterThan(0);
      expect(time.rapidDistance).toBeGreaterThan(0);
    },
  );

  it('supports one-way facing and conventional CCW G3 contour arcs', () => {
    const cfg: JobSettings = {
      ...DEFAULT_SETTINGS,
      facing: { ...DEFAULT_SETTINGS.facing, enabled: true, pattern: 'oneway' },
      contour: { ...DEFAULT_SETTINGS.contour, enabled: true, direction: 'conventional', cornerArcs: true },
    };
    const motions = generateJobToolpath(cfg, 1200);
    const nc = postprocessToolpath({
      motions,
      rpm: 8000,
      safeZ: cfg.safeZ,
      toolNumber: 1,
      dialect: 'fanuc-haas',
      activeOperations: ['FACING', 'CONTOUR'],
    });
    expect(nc).toContain('G3 ');
    const parsed = parseNcCode(nc);
    expect(parsed.complete).toBe(true);
    expect(parsed.arcCount).toBeGreaterThan(0);
  });

  it('postprocessor rejects unsafe XY rapid below safeZ', () => {
    const unsafe: MotionSegment[] = [
      { from: [0, 0, 0], to: [0, 0, 8], kind: 'rapid', feed: null },
      { from: [0, 0, 8], to: [0, 0, -2], kind: 'cut', feed: 300 },
      { from: [0, 0, -2], to: [50, 0, -2], kind: 'rapid', feed: null }, // UNSAFE!
      { from: [50, 0, -2], to: [50, 0, 8], kind: 'rapid', feed: null },
    ];
    expect(() =>
      postprocessToolpath({
        motions: unsafe,
        rpm: 5000,
        safeZ: 8,
        toolNumber: 1,
        dialect: 'fanuc-haas',
        activeOperations: ['TEST'],
      }),
    ).toThrow(/XY-Eilgang unter Sicherheits-Z/);
  });

  it('strict NC parser fails closed on conflicting modals, unsupported codes, and bad arc radius', () => {
    expect(parseNcCode('G0 G1 X10 F100').complete).toBe(false);
    expect(parseNcCode('G99 X10').complete).toBe(false);
    expect(parseNcCode('G1 X10 X20 F100').complete).toBe(false);
    expect(parseNcCode('G1 X10').complete).toBe(false); // missing feed
    // Mismatched arc radius: start=(0,0), center=(5,0) -> rStart=5; end=(10,10) -> rEnd=11.18
    const badArc = parseNcCode('G21 G90\nG2 X10 Y10 I5 J0 F500');
    expect(badArc.complete).toBe(false);
    expect(badArc.issues[0]).toMatch(/Radius weicht ab/);
  });
});

describe('Rule-Based Machine Limit Engine', () => {
  it('flags RPM, power, and travel errors accurately against machine profile', () => {
    const compact = MACHINES.find((m) => m.id === 'compact')!; // maxRpm=8000, maxFeed=3000, power=2.2
    const steel = MATERIALS.find((m) => m.id === 'steel1018')!;
    const mesh = parseStl(encodeAscii(BUILTIN_FIXTURES[0].stlText), 1);

    const aggressive: JobSettings = {
      ...DEFAULT_SETTINGS,
      diameter: 6,
      vc: 300, // rpm ~ 15915 > 8000
      fz: 0.1,
      kc: 1800,
    };
    const cut = calculateCuttingData({
      diameter: aggressive.diameter,
      teeth: aggressive.teeth,
      vc: aggressive.vc,
      fz: aggressive.fz,
      ap: 4,
      ae: 5,
      kc: aggressive.kc,
      efficiency: aggressive.efficiency,
    });
    const motions = generateJobToolpath(aggressive, cut.feed);
    const issues = evaluateRules(aggressive, cut, compact, steel, mesh, motions, null);

    const codes = issues.map((i) => i.code);
    expect(codes).toContain('rpm');
    expect(codes).toContain('feed');
    expect(codes).toContain('power');
    expect(codes).toContain('vc-range');
  });
});

describe('STL Z-Plane Slicer & Waterline Operation', () => {
  it('slices stufenblock.stl accurately at upper step (50x50) and lower base (80x50)', () => {
    const mesh = parseStl(encodeAscii(BUILTIN_FIXTURES[0].stlText), 1);

    const upperLoops = sliceStlAtZ(mesh, -5);
    expect(upperLoops.length).toBe(1);
    expect(upperLoops[0].closed).toBe(true);
    const ux = upperLoops[0].points.map((p) => p[0]);
    const uy = upperLoops[0].points.map((p) => p[1]);
    expect(Math.max(...ux) - Math.min(...ux)).toBeCloseTo(50, 2);
    expect(Math.max(...uy) - Math.min(...uy)).toBeCloseTo(50, 2);

    const lowerLoops = sliceStlAtZ(mesh, -15);
    expect(lowerLoops.length).toBe(1);
    expect(lowerLoops[0].closed).toBe(true);
    const lx = lowerLoops[0].points.map((p) => p[0]);
    const ly = lowerLoops[0].points.map((p) => p[1]);
    expect(Math.max(...lx) - Math.min(...lx)).toBeCloseTo(80, 2);
    expect(Math.max(...ly) - Math.min(...ly)).toBeCloseTo(50, 2);

    // Outward offset by 5 mm expands 50x50 square to 60x60
    const offset = offsetClosedLoopOutward(upperLoops[0].points, 5);
    const ox = offset.map((p) => p[0]);
    const oy = offset.map((p) => p[1]);
    expect(Math.max(...ox) - Math.min(...ox)).toBeCloseTo(60, 2);
    expect(Math.max(...oy) - Math.min(...oy)).toBeCloseTo(60, 2);
  });

  it('generates valid waterline toolpath from STL slices and round-trips through postprocessor + NC parser', () => {
    const mesh = parseStl(encodeAscii(BUILTIN_FIXTURES[0].stlText), 1);
    const cfg: JobSettings = {
      ...DEFAULT_SETTINGS,
      facing: { ...DEFAULT_SETTINGS.facing, enabled: false },
      waterline: { enabled: true, depth: 15, stepDown: 5, stockAllowance: 0.2 },
    };
    const motions = generateJobToolpath(cfg, 1200, mesh);
    expect(motions.length).toBeGreaterThan(10);

    const nc = postprocessToolpath({
      motions,
      rpm: 7500,
      safeZ: cfg.safeZ,
      toolNumber: 1,
      dialect: 'fanuc-haas',
      activeOperations: ['WATERLINE'],
    });
    expect(nc).toContain('(OP: WATERLINE');
    const parsed = parseNcCode(nc);
    expect(parsed.complete).toBe(true);
    expect(parsed.issues).toEqual([]);
  });
});

describe('2.5D Heightfield Material Removal Simulation', () => {
  it('removes ~8.0 cm^3 for 80x50x2 mm full facing and increases monotonically over playback', () => {
    const motions = generateJobToolpath(DEFAULT_SETTINGS, 1400);
    const half = simulateStockRemoval(80, 50, 24, 10, motions, Math.floor(motions.length / 2), 80);
    const full = simulateStockRemoval(80, 50, 24, 10, motions, motions.length, 80);

    expect(half.removedVolumeCm3).toBeGreaterThan(0);
    expect(full.removedVolumeCm3).toBeGreaterThanOrEqual(half.removedVolumeCm3);
    // Exact analytical removal for 80 x 50 x 2 mm = 8.0 cm^3
    expect(full.removedVolumeCm3).toBeCloseTo(8.0, 1);
    expect(full.removedPercent).toBeCloseTo((8 / 96) * 100, 1);
  });
});

describe('Project JSON I/O & Setup Sheet', () => {
  it('round-trips project JSON and rejects malformed schema', () => {
    const json = serializeProject({
      materialId: 'al6061',
      toolId: 't1',
      machineId: 'lab',
      dialect: 'fanuc-haas',
      fixtureId: 'stufenblock',
      settings: DEFAULT_SETTINGS,
    });
    const parsed = parseProjectJson(json);
    expect(parsed.schema).toBe('neurocam-project/v2');
    expect(parsed.settings.width).toBe(80);
    expect(() => parseProjectJson('{"schema":"unknown"}')).toThrow(/Projektschema/);
  });

  it('generates a complete Markdown setup sheet with G54 and operator checklist', () => {
    const mesh = parseStl(encodeAscii(BUILTIN_FIXTURES[0].stlText), 1);
    const md = generateSetupSheetMarkdown({
      stlName: 'stufenblock.stl',
      mesh,
      settings: DEFAULT_SETTINGS,
      material: MATERIALS[0],
      machine: MACHINES[0],
      dialect: 'fanuc-haas',
      cut: null,
      time: null,
      gougeReport: null,
      issues: [],
      removedVolumeCm3: 8.0,
    });
    expect(md).toContain('Einrichteblatt');
    expect(md).toContain('G54');
    expect(md).toContain('8.00 cm³');
    expect(md).toContain('Bediener-Checkliste');
  });
});

describe('Soll/Ist Verify Heatmap, Multi-Tool Queue, Trochoidal & Vise/Holder Collisions', () => {
  it('computes accurate Soll/Ist Verify heatmap comparing carved stock to STL target', () => {
    const flatMesh = parseStl(encodeAscii(BUILTIN_FIXTURES[2].stlText), 1); // 80x50x24 flat plate
    const untouched = simulateStockRemoval(80, 50, 24, 10, [], 0, 50);
    const verifyUntouched = compareStockAgainstStl(untouched, flatMesh, 0.08);
    expect(verifyUntouched.onTargetPercent).toBeCloseTo(100, 1);
    expect(verifyUntouched.gougePercent).toBe(0);

    // Facing 2 mm into flat plate creates 2 mm overcut relative to full 24 mm plate
    const motions = generateJobToolpath(DEFAULT_SETTINGS, 1400);
    const faced = simulateStockRemoval(80, 50, 24, 10, motions, motions.length, 50);
    const verifyFaced = compareStockAgainstStl(faced, flatMesh, 0.08);
    expect(verifyFaced.gougePercent).toBeGreaterThan(95);
    expect(verifyFaced.maxGougeMm).toBeCloseTo(2.0, 2);
  });

  it('emits real multi-tool change blocks (T1 -> T5) and tracks tool numbers in NC parser', () => {
    const cfg: JobSettings = {
      ...DEFAULT_SETTINGS,
      facing: { ...DEFAULT_SETTINGS.facing, enabled: true },
      drill: { ...DEFAULT_SETTINGS.drill, enabled: true },
      operationTools: {
        ...DEFAULT_SETTINGS.operationTools,
        facing: 't1',
        drill: 't5',
      },
    };
    const motions = generateJobToolpath(cfg, 1400);
    const fanuc = postprocessToolpath({
      motions,
      rpm: 7500,
      safeZ: cfg.safeZ,
      toolNumber: 1,
      dialect: 'fanuc-haas',
      activeOperations: ['FACING', 'DRILL'],
    });
    expect(fanuc).toContain('T1 M6');
    expect(fanuc).toContain('T5 M6');
    expect(fanuc).toContain('G43 H5');

    const grbl = postprocessToolpath({
      motions,
      rpm: 7500,
      safeZ: cfg.safeZ,
      toolNumber: 1,
      dialect: 'grbl',
      activeOperations: ['FACING', 'DRILL'],
    });
    expect(grbl).toContain('(MANUAL TOOL CHANGE: T5)');
    expect(grbl).toContain('M0');

    const parsed = parseNcCode(fanuc);
    expect(parsed.complete).toBe(true);
    const toolNumbers = new Set(parsed.motions.map((m) => m.toolNumber).filter(Boolean));
    expect(toolNumbers.has(1)).toBe(true);
    expect(toolNumbers.has(5)).toBe(true);
  });

  it('generates valid trochoidal slot milling path and round-trips through NC parser', () => {
    const cfg: JobSettings = {
      ...DEFAULT_SETTINGS,
      facing: { ...DEFAULT_SETTINGS.facing, enabled: false },
      trochoidal: {
        enabled: true,
        startX: 14,
        endX: 66,
        centerY: 25,
        slotWidth: 10,
        depth: 4,
        stepDown: 2,
        stepPitch: 2,
      },
    };
    const motions = generateJobToolpath(cfg, 1200);
    expect(motions.length).toBeGreaterThan(100);
    const nc = postprocessToolpath({
      motions,
      rpm: 15000,
      safeZ: cfg.safeZ,
      toolNumber: 4,
      dialect: 'fanuc-haas',
      activeOperations: ['TROCHOIDAL'],
    });
    expect(nc).toContain('(OP: TROCHOIDAL');
    expect(parseNcCode(nc).complete).toBe(true);
  });

  it('detects vise jaw collision and short-stickout holder crash deterministically', () => {
    const toolsByNumber = new Map(TOOLS.map((t) => [t.toolNumber, t]));
    // Jaw top is at Z = -24 + 18 = -6 mm; cutting at Y = -2, Z = -10 hits front vise jaw!
    const crashPath: MotionSegment[] = [
      { from: [0, 0, 8], to: [10, -2, -10], kind: 'cut', feed: 500, toolNumber: 1, toolDiameter: 10 },
    ];
    const report = checkFixtureAndHolderCollisions(
      crashPath,
      80,
      50,
      24,
      { enabled: true, jawHeight: 35, jawThickness: 16, clampDepth: 18 },
      { stickout: 8, holderDiameter: 32 }, // stickout 8 mm at Z=-10 -> holderBottomZ = -2 <= 0!
      TOOLS[0],
      toolsByNumber,
    );
    expect(report.viseHits).toBeGreaterThan(0);
    expect(report.holderHits).toBeGreaterThan(0);
  });
});

describe('Security & Multi-Tool Safety Hardening (DD Regressions)', () => {
  it('catches multi-tool RPM exceedance when secondary tool (T4 Ø4) exceeds machine maxRpm', () => {
    const lab = MACHINES[0]; // maxRpm = 12,000
    const al = MATERIALS[0];
    const mesh = parseStl(encodeAscii(BUILTIN_FIXTURES[0].stlText), 1);

    const cfg: JobSettings = {
      ...DEFAULT_SETTINGS,
      facing: { ...DEFAULT_SETTINGS.facing, enabled: true }, // T1 Ø10 -> 7958 RPM (OK)
      trochoidal: { ...DEFAULT_SETTINGS.trochoidal, enabled: true }, // T4 Ø4 -> 19894 RPM (> 12000!)
    };
    const cut = calculateCuttingData({
      diameter: cfg.diameter,
      teeth: cfg.teeth,
      vc: cfg.vc,
      fz: cfg.fz,
      ap: 1,
      ae: 5,
      kc: cfg.kc,
      efficiency: cfg.efficiency,
    });
    const motions = generateJobToolpath(cfg, cut.feed, mesh);
    const nc = postprocessToolpath({
      motions,
      rpm: cut.rpm,
      safeZ: cfg.safeZ,
      toolNumber: 1,
      dialect: 'fanuc-haas',
      activeOperations: ['FACING', 'TROCHOIDAL'],
    });
    const parsed = parseNcCode(nc);
    const issues = evaluateRules(cfg, cut, lab, al, mesh, parsed.motions, null, null);
    const rpmErr = issues.find((i) => i.code === 'rpm' && i.severity === 'error');
    expect(rpmErr).toBeDefined();
    expect(rpmErr?.message).toContain('T4');
  });

  it('rejects prototype pollution payloads and sanitizes untrusted operationOrder in project JSON', () => {
    const protoPayload = '{"schema":"neurocam-project/v2","__proto__":{"polluted":true},"settings":{"width":80,"height":50,"stockHeight":24,"diameter":10,"teeth":3,"vc":250,"fz":0.06,"safeZ":8}}';
    expect(() => parseProjectJson(protoPayload)).toThrow(/unzulässige Objekt-Schlüssel/);

    const ctorPayload = '{"schema":"neurocam-project/v2","settings":{"constructor":{"x":1},"width":80,"height":50,"stockHeight":24,"diameter":10,"teeth":3,"vc":250,"fz":0.06,"safeZ":8}}';
    expect(() => parseProjectJson(ctorPayload)).toThrow(/unzulässige Objekt-Schlüssel/);

    const badOpsPayload = JSON.stringify({
      schema: 'neurocam-project/v2',
      dialect: 'unknown-dialect',
      materialId: 'nonexistent',
      settings: {
        ...DEFAULT_SETTINGS,
        operationOrder: ['evilOp', 'facing', 'facing'],
      },
    });
    const sanitized = parseProjectJson(badOpsPayload);
    expect(sanitized.dialect).toBe('fanuc-haas');
    expect(sanitized.materialId).toBe(MATERIALS[0].id);
    expect(sanitized.settings.operationOrder).not.toContain('evilOp');
    expect(sanitized.settings.operationOrder.length).toBe(6);
  });

  it('rejects malformed ASCII STL without endsolid quickly', () => {
    const bad = encodeAscii('solid broken\n' + 'facet normal 0 0 0\n'.repeat(500));
    expect(() => parseStl(bad, 1)).toThrow(/Keine gültige ASCII-STL/);
  });
});
