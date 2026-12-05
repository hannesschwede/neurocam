import type { JobSettings, MachineProfile, MaterialPreset, ToolPreset } from './types';

export const HARVEY_SOURCE_URL =
  'https://www.harveytool.com/resources/general-machining-guidelines';

export const SANDVIK_SOURCE_URL =
  'https://www.sandvik.coromant.com/en-gb/knowledge/machining-formulas-definitions/milling-formulas-definitions';

export const MATERIALS: MaterialPreset[] = [
  {
    id: 'al6061',
    name: 'Aluminium 6061',
    grade: 'T6 / T651',
    vcRange: [243.84, 457.2],
    vc: 250,
    fz: 0.06,
    kc: 700,
    note: 'Harvey: 800–1500 SFM, Vollhartmetall. fz = 0,06 und kc = 700 sind Modellannahmen.',
  },
  {
    id: 'al7075',
    name: 'Aluminium 7075',
    grade: 'T6',
    vcRange: [243.84, 457.2],
    vc: 250,
    fz: 0.06,
    kc: 800,
    note: 'Gleiche Harvey-Werkstoffgruppe. fz = 0,06 und kc = 800 sind Modellannahmen.',
  },
  {
    id: 'brass360',
    name: 'Messing CuZn39Pb3',
    grade: 'Automatenmessing (360)',
    vcRange: [152.4, 304.8],
    vc: 180,
    fz: 0.05,
    kc: 900,
    note: 'Harvey: 500–1000 SFM. fz = 0,05 und kc = 900 sind Modellannahmen.',
  },
  {
    id: 'pom',
    name: 'POM-C (Acetal)',
    grade: 'Technischer Kunststoff',
    vcRange: [182.88, 365.76],
    vc: 220,
    fz: 0.08,
    kc: 280,
    note: 'Richtwert für thermoplastische Kunststoffe mit scharfer VHM-Geometrie. Modellannahme.',
  },
  {
    id: 'steel1018',
    name: 'Stahl 1018',
    grade: 'unlegiert / weich',
    vcRange: [30.48, 91.44],
    vc: 60,
    fz: 0.04,
    kc: 1800,
    note: 'Harvey: Gruppe 10XX, 100–300 SFM. fz = 0,04 und kc = 1800 sind Modellannahmen.',
  },
  {
    id: 'ss304',
    name: 'Edelstahl 304',
    grade: 'austenitisch',
    vcRange: [30.48, 76.2],
    vc: 45,
    fz: 0.025,
    kc: 2400,
    note: 'Harvey: 304, 100–250 SFM. fz = 0,025 und kc = 2400 sind Modellannahmen.',
  },
];

export const MACHINES: MachineProfile[] = [
  {
    id: 'lab',
    name: '3-Achs-Labor · generisch',
    maxRpm: 12000,
    maxFeed: 6000,
    travel: [500, 400, 300],
    power: 7.5,
    rapid: 12000,
    defaultDialect: 'fanuc-haas',
  },
  {
    id: 'compact',
    name: 'Kompaktfräse · generisch',
    maxRpm: 8000,
    maxFeed: 3000,
    travel: [300, 200, 180],
    power: 2.2,
    rapid: 6000,
    defaultDialect: 'linuxcnc',
  },
  {
    id: 'portal',
    name: 'Portalfräse · GRBL-Profil',
    maxRpm: 24000,
    maxFeed: 4000,
    travel: [600, 400, 120],
    power: 1.5,
    rapid: 5000,
    defaultDialect: 'grbl',
  },
];

export const TOOLS: ToolPreset[] = [
  { id: 't1', toolNumber: 1, name: 'T1 · Ø10 Z3 VHM-Schaftfräser', diameter: 10, teeth: 3, fluteLength: 26, kind: 'endmill' },
  { id: 't2', toolNumber: 2, name: 'T2 · Ø6 Z3 VHM-Schaftfräser', diameter: 6, teeth: 3, fluteLength: 18, kind: 'endmill' },
  { id: 't3', toolNumber: 3, name: 'T3 · Ø16 Z4 Planfräser', diameter: 16, teeth: 4, fluteLength: 32, kind: 'facemill' },
  { id: 't4', toolNumber: 4, name: 'T4 · Ø4 Z2 Nutenfräser', diameter: 4, teeth: 2, fluteLength: 12, kind: 'endmill' },
  { id: 't5', toolNumber: 5, name: 'T5 · Ø6 Z2 Spiralbohrer', diameter: 6, teeth: 2, fluteLength: 30, kind: 'drill' },
];

export const DEFAULT_SETTINGS: JobSettings = {
  width: 80,
  height: 50,
  stockHeight: 24,
  diameter: 10,
  teeth: 3,
  toolNumber: 1,
  vc: 250,
  fz: 0.06,
  kc: 700,
  efficiency: 0.8,
  safeZ: 8,
  plungeFeed: 250,
  operationOrder: ['facing', 'pocket', 'trochoidal', 'contour', 'waterline', 'drill'],
  operationTools: {
    facing: 't1',
    pocket: 't1',
    contour: 't1',
    waterline: 't2',
    trochoidal: 't4',
    drill: 't5',
  },
  vise: {
    enabled: true,
    jawHeight: 35,
    jawThickness: 16,
    clampDepth: 10,
  },
  holder: {
    stickout: 30,
    holderDiameter: 32,
  },
  facing: {
    enabled: true,
    pattern: 'zigzag',
    depth: 2,
    stepDown: 1,
    stepOver: 5,
  },
  pocket: {
    enabled: false,
    centerX: 40,
    centerY: 25,
    lengthX: 44,
    lengthY: 26,
    depth: 6,
    stepDown: 2,
    stepOver: 4.5,
    rampAngleDeg: 5,
    finishAllowance: 0.25,
  },
  contour: {
    enabled: false,
    marginX: 2,
    marginY: 2,
    depth: 4,
    stepDown: 2,
    direction: 'climb',
    cornerArcs: true,
    leadIn: 4,
  },
  drill: {
    enabled: false,
    insetX: 12,
    insetY: 10,
    depth: 8,
    peckDepth: 3,
    retractZ: 2,
  },
  waterline: {
    enabled: false,
    depth: 12,
    stepDown: 3,
    stockAllowance: 0.2,
  },
  trochoidal: {
    enabled: false,
    startX: 14,
    endX: 66,
    centerY: 25,
    slotWidth: 10,
    depth: 6,
    stepDown: 3,
    stepPitch: 1.5,
  },
};

export interface BuiltinFixture {
  id: string;
  name: string;
  label: string;
  description: string;
  stlText: string;
}

/** Watertight 20-triangle step block (80 x 50 x 24 mm, volume 81 cm^3). */
export const STEP_BLOCK_STL = `solid neurocam_step_block
facet normal 0 -1 0
outer loop
vertex 0 0 0
vertex 80 0 0
vertex 80 0 14
endloop
endfacet
facet normal 0 -1 0
outer loop
vertex 0 0 0
vertex 80 0 14
vertex 50 0 14
endloop
endfacet
facet normal 0 -1 0
outer loop
vertex 0 0 0
vertex 50 0 14
vertex 0 0 24
endloop
endfacet
facet normal 0 -1 0
outer loop
vertex 50 0 14
vertex 50 0 24
vertex 0 0 24
endloop
endfacet
facet normal 0 1 0
outer loop
vertex 80 50 14
vertex 80 50 0
vertex 0 50 0
endloop
endfacet
facet normal 0 1 0
outer loop
vertex 50 50 14
vertex 80 50 14
vertex 0 50 0
endloop
endfacet
facet normal 0 1 0
outer loop
vertex 0 50 24
vertex 50 50 14
vertex 0 50 0
endloop
endfacet
facet normal 0 1 0
outer loop
vertex 0 50 24
vertex 50 50 24
vertex 50 50 14
endloop
endfacet
facet normal 0 0 -1
outer loop
vertex 0 0 0
vertex 80 50 0
vertex 80 0 0
endloop
endfacet
facet normal 0 0 -1
outer loop
vertex 0 0 0
vertex 0 50 0
vertex 80 50 0
endloop
endfacet
facet normal 1 0 0
outer loop
vertex 80 0 0
vertex 80 50 14
vertex 80 0 14
endloop
endfacet
facet normal 1 0 0
outer loop
vertex 80 0 0
vertex 80 50 0
vertex 80 50 14
endloop
endfacet
facet normal 0 0 1
outer loop
vertex 80 0 14
vertex 50 50 14
vertex 50 0 14
endloop
endfacet
facet normal 0 0 1
outer loop
vertex 80 0 14
vertex 80 50 14
vertex 50 50 14
endloop
endfacet
facet normal 1 0 0
outer loop
vertex 50 0 14
vertex 50 50 24
vertex 50 0 24
endloop
endfacet
facet normal 1 0 0
outer loop
vertex 50 0 14
vertex 50 50 14
vertex 50 50 24
endloop
endfacet
facet normal 0 0 1
outer loop
vertex 50 0 24
vertex 0 50 24
vertex 0 0 24
endloop
endfacet
facet normal 0 0 1
outer loop
vertex 50 0 24
vertex 50 50 24
vertex 0 50 24
endloop
endfacet
facet normal -1 0 0
outer loop
vertex 0 0 24
vertex 0 50 0
vertex 0 0 0
endloop
endfacet
facet normal -1 0 0
outer loop
vertex 0 0 24
vertex 0 50 24
vertex 0 50 0
endloop
endfacet
endsolid neurocam_step_block
`;

/** Helper to generate a watertight ASCII STL box with outward-facing normals. */
function buildBoxTriangles(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): [number, number, number][][] {
  const p000: [number, number, number] = [x0, y0, z0];
  const p100: [number, number, number] = [x1, y0, z0];
  const p110: [number, number, number] = [x1, y1, z0];
  const p010: [number, number, number] = [x0, y1, z0];
  const p001: [number, number, number] = [x0, y0, z1];
  const p101: [number, number, number] = [x1, y0, z1];
  const p111: [number, number, number] = [x1, y1, z1];
  const p011: [number, number, number] = [x0, y1, z1];
  return [
    // bottom (-Z)
    [p000, p110, p100],
    [p000, p010, p110],
    // top (+Z)
    [p001, p101, p111],
    [p001, p111, p011],
    // front (-Y)
    [p000, p100, p101],
    [p000, p101, p001],
    // back (+Y)
    [p110, p010, p011],
    [p110, p011, p111],
    // left (-X)
    [p010, p000, p001],
    [p010, p001, p011],
    // right (+X)
    [p100, p110, p111],
    [p100, p111, p101],
  ];
}

function trianglesToAsciiStl(name: string, tris: [number, number, number][][]): string {
  const lines = [`solid ${name}`];
  for (const [a, b, c] of tris) {
    lines.push('facet normal 0 0 0');
    lines.push('outer loop');
    lines.push(`vertex ${a[0]} ${a[1]} ${a[2]}`);
    lines.push(`vertex ${b[0]} ${b[1]} ${b[2]}`);
    lines.push(`vertex ${c[0]} ${c[1]} ${c[2]}`);
    lines.push('endloop');
    lines.push('endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}

/** Watertight 80 x 50 x 24 mm flat stock plate (12 triangles, 96 cm^3). */
export const FLAT_PLATE_STL = trianglesToAsciiStl(
  'neurocam_flat_plate',
  buildBoxTriangles(0, 0, 0, 80, 50, 24),
);

/**
 * Watertight 80 x 50 x 24 mm block with a central rectangular pocket (44 x 26 x 8 mm deep,
 * centered at X=40, Y=25). Every edge is shared by exactly 2 oppositely oriented triangles.
 */
function buildPocketBlockStl(): string {
  const W = 80;
  const H = 50;
  const Z = 24;
  const px0 = 18;
  const px1 = 62;
  const py0 = 12;
  const py1 = 38;
  const pz = 16; // 8 mm deep from Z=24

  const tris: [number, number, number][][] = [];
  const quad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    tris.push([a, b, c], [a, c, d]);
  };

  // Bottom face (Z=0, normal -Z)
  quad([0, 0, 0], [0, H, 0], [W, H, 0], [W, 0, 0]);
  // Outer walls
  quad([0, 0, 0], [W, 0, 0], [W, 0, Z], [0, 0, Z]); // front (-Y)
  quad([W, 0, 0], [W, H, 0], [W, H, Z], [W, 0, Z]); // right (+X)
  quad([W, H, 0], [0, H, 0], [0, H, Z], [W, H, Z]); // back (+Y)
  quad([0, H, 0], [0, 0, 0], [0, 0, Z], [0, H, Z]); // left (-X)

  // Top rim split cleanly into 4 corner-connected quads (normal +Z)
  // Front strip: y in [0, py0], x in [0, W] -> split into 3 quads so vertices match inner corners
  quad([0, 0, Z], [px0, 0, Z], [px0, py0, Z], [0, py0, Z]);
  quad([px0, 0, Z], [px1, 0, Z], [px1, py0, Z], [px0, py0, Z]);
  quad([px1, 0, Z], [W, 0, Z], [W, py0, Z], [px1, py0, Z]);
  // Wait: outer front edge has no vertices at px0/px1! To stay strictly 2-manifold without T-junctions,
  // connect outer corners directly to inner corners (4 trapezoids around the pocket):
  tris.length = 0;
  quad([0, 0, 0], [0, H, 0], [W, H, 0], [W, 0, 0]);
  quad([0, 0, 0], [W, 0, 0], [W, 0, Z], [0, 0, Z]);
  quad([W, 0, 0], [W, H, 0], [W, H, Z], [W, 0, Z]);
  quad([W, H, 0], [0, H, 0], [0, H, Z], [W, H, Z]);
  quad([0, H, 0], [0, 0, 0], [0, 0, Z], [0, H, Z]);

  // 4 top trapezoids (normal +Z, exact shared edges with outer walls and pocket rim!)
  quad([0, 0, Z], [W, 0, Z], [px1, py0, Z], [px0, py0, Z]); // front
  quad([W, 0, Z], [W, H, Z], [px1, py1, Z], [px1, py0, Z]); // right
  quad([W, H, Z], [0, H, Z], [px0, py1, Z], [px1, py1, Z]); // back
  quad([0, H, Z], [0, 0, Z], [px0, py0, Z], [px0, py1, Z]); // left

  // 4 pocket inner walls (inward normals into the cavity)
  quad([px0, py0, Z], [px1, py0, Z], [px1, py0, pz], [px0, py0, pz]); // front inner wall (+Y)
  quad([px1, py0, Z], [px1, py1, Z], [px1, py1, pz], [px1, py0, pz]); // right inner wall (-X)
  quad([px1, py1, Z], [px0, py1, Z], [px0, py1, pz], [px1, py1, pz]); // back inner wall (-Y)
  quad([px0, py1, Z], [px0, py0, Z], [px0, py0, pz], [px0, py1, pz]); // left inner wall (+X)

  // Pocket floor (normal +Z)
  quad([px0, py0, pz], [px1, py0, pz], [px1, py1, pz], [px0, py1, pz]);

  return trianglesToAsciiStl('neurocam_pocket_block', tris);
}

export const POCKET_BLOCK_STL = buildPocketBlockStl();

export const BUILTIN_FIXTURES: BuiltinFixture[] = [
  {
    id: 'stufenblock',
    name: 'stufenblock.stl',
    label: 'Stufenblock (80×50×24 mm)',
    description: '20 Dreiecke · 81 cm³ · Klassisches Referenzteil',
    stlText: STEP_BLOCK_STL,
  },
  {
    id: 'taschenblock',
    name: 'taschenblock.stl',
    label: 'Taschenblock (80×50×24 mm)',
    description: '28 Dreiecke · 86,85 cm³ · Mit 44×26×8 mm Rechtecktasche',
    stlText: POCKET_BLOCK_STL,
  },
  {
    id: 'platte',
    name: 'rohplatte.stl',
    label: 'Rohplatte (80×50×24 mm)',
    description: '12 Dreiecke · 96 cm³ · Reiner Quader',
    stlText: FLAT_PLATE_STL,
  },
];
