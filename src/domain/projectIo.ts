import {
  BUILTIN_FIXTURES,
  DEFAULT_SETTINGS,
  MACHINES,
  MATERIALS,
  TOOLS,
} from './presets';
import type {
  CuttingResult,
  GougeReport,
  JobSettings,
  MachineProfile,
  MaterialPreset,
  OperationKind,
  PostprocessorDialect,
  StlMesh,
  TimeEstimate,
  ValidationIssue,
} from './types';

const VALID_OPS = new Set<OperationKind>([
  'facing',
  'pocket',
  'contour',
  'waterline',
  'trochoidal',
  'drill',
]);
const VALID_DIALECTS = new Set<PostprocessorDialect>(['fanuc-haas', 'grbl', 'linuxcnc']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKeys(val: unknown, depth = 0): boolean {
  if (depth > 8 || !val || typeof val !== 'object') return false;
  for (const key of Object.keys(val as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys((val as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

export interface NeuroCamProjectFile {
  schema: 'neurocam-project/v2';
  exportedAt: string;
  materialId: string;
  toolId: string;
  machineId: string;
  dialect: PostprocessorDialect;
  fixtureId: string;
  settings: JobSettings;
}

export function serializeProject(data: Omit<NeuroCamProjectFile, 'schema' | 'exportedAt'>): string {
  const payload: NeuroCamProjectFile = {
    schema: 'neurocam-project/v2',
    exportedAt: new Date().toISOString(),
    ...data,
  };
  return JSON.stringify(payload, null, 2) + '\n';
}

export function parseProjectJson(text: string): NeuroCamProjectFile {
  if (!text.trim() || text.length > 256_000) {
    throw new Error('Projektdatei fehlt oder ist größer als 256 KB.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Ungültiges JSON in der Projektdatei.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Projektdatei muss ein JSON-Objekt sein.');
  }
  if (hasForbiddenKeys(parsed)) {
    throw new Error('Projektdatei enthält unzulässige Objekt-Schlüssel.');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schema !== 'neurocam-project/v2') {
    throw new Error('Nicht unterstütztes Projektschema (erwartet: neurocam-project/v2).');
  }
  if (!obj.settings || typeof obj.settings !== 'object' || Array.isArray(obj.settings)) {
    throw new Error('Projektdatei enthält keine gültigen Bearbeitungseinstellungen.');
  }
  const s = obj.settings as Record<string, unknown>;
  for (const numKey of ['width', 'height', 'stockHeight', 'diameter', 'teeth', 'vc', 'fz', 'safeZ']) {
    if (typeof s[numKey] !== 'number' || !Number.isFinite(s[numKey])) {
      throw new Error(`Ungültiger numerischer Wert für "${numKey}" in Projektdatei.`);
    }
  }

  const dialect = VALID_DIALECTS.has(obj.dialect as PostprocessorDialect)
    ? (obj.dialect as PostprocessorDialect)
    : 'fanuc-haas';
  const materialId = MATERIALS.some((m) => m.id === obj.materialId)
    ? (obj.materialId as string)
    : MATERIALS[0].id;
  const toolId = TOOLS.some((t) => t.id === obj.toolId) ? (obj.toolId as string) : TOOLS[0].id;
  const machineId = MACHINES.some((m) => m.id === obj.machineId)
    ? (obj.machineId as string)
    : MACHINES[0].id;
  const fixtureId = BUILTIN_FIXTURES.some((f) => f.id === obj.fixtureId)
    ? (obj.fixtureId as string)
    : BUILTIN_FIXTURES[0].id;

  // Strictly whitelist operationOrder and operationTools
  const rawOrder = Array.isArray(s.operationOrder)
    ? s.operationOrder.filter((op): op is OperationKind => VALID_OPS.has(op as OperationKind))
    : [];
  const dedupOrder = [...new Set(rawOrder)];
  for (const op of DEFAULT_SETTINGS.operationOrder) {
    if (!dedupOrder.includes(op)) dedupOrder.push(op);
  }

  const rawOpTools =
    s.operationTools && typeof s.operationTools === 'object'
      ? (s.operationTools as Record<string, unknown>)
      : {};
  const safeOpTools = { ...DEFAULT_SETTINGS.operationTools };
  for (const op of DEFAULT_SETTINGS.operationOrder) {
    const candidate = rawOpTools[op];
    if (typeof candidate === 'string' && TOOLS.some((t) => t.id === candidate)) {
      safeOpTools[op] = candidate;
    }
  }

  const mergedSettings: JobSettings = {
    ...DEFAULT_SETTINGS,
    ...(s as Partial<JobSettings>),
    operationOrder: dedupOrder,
    operationTools: safeOpTools,
    vise: { ...DEFAULT_SETTINGS.vise, ...((s.vise as Partial<JobSettings['vise']>) ?? {}) },
    holder: { ...DEFAULT_SETTINGS.holder, ...((s.holder as Partial<JobSettings['holder']>) ?? {}) },
    facing: { ...DEFAULT_SETTINGS.facing, ...((s.facing as Partial<JobSettings['facing']>) ?? {}) },
    pocket: { ...DEFAULT_SETTINGS.pocket, ...((s.pocket as Partial<JobSettings['pocket']>) ?? {}) },
    contour: { ...DEFAULT_SETTINGS.contour, ...((s.contour as Partial<JobSettings['contour']>) ?? {}) },
    drill: { ...DEFAULT_SETTINGS.drill, ...((s.drill as Partial<JobSettings['drill']>) ?? {}) },
    waterline: {
      ...DEFAULT_SETTINGS.waterline,
      ...((s.waterline as Partial<JobSettings['waterline']>) ?? {}),
    },
    trochoidal: {
      ...DEFAULT_SETTINGS.trochoidal,
      ...((s.trochoidal as Partial<JobSettings['trochoidal']>) ?? {}),
    },
  };

  return {
    schema: 'neurocam-project/v2',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    materialId,
    toolId,
    machineId,
    dialect,
    fixtureId,
    settings: mergedSettings,
  };
}

export interface SetupSheetInput {
  stlName: string;
  mesh: StlMesh;
  settings: JobSettings;
  material: MaterialPreset;
  machine: MachineProfile;
  dialect: PostprocessorDialect;
  cut: CuttingResult | null;
  time: TimeEstimate | null;
  gougeReport: GougeReport | null;
  issues: ValidationIssue[];
  removedVolumeCm3: number | null;
}

/** Generates a clear, printable Markdown Setup Sheet (Einrichteblatt) for workshop review. */
export function generateSetupSheetMarkdown(input: SetupSheetInput): string {
  const {
    stlName,
    mesh,
    settings,
    material,
    machine,
    dialect,
    cut,
    time,
    gougeReport,
    issues,
    removedVolumeCm3,
  } = input;

  const activeOps = [
    settings.facing.enabled ? `Planfräsen (${settings.facing.pattern}, Tiefe ${settings.facing.depth} mm)` : null,
    settings.pocket.enabled
      ? `Rechtecktasche (${settings.pocket.lengthX}×${settings.pocket.lengthY}×${settings.pocket.depth} mm, Rampe ${settings.pocket.rampAngleDeg}°)`
      : null,
    settings.contour.enabled
      ? `Außenkontur (${settings.contour.direction}, Tiefe ${settings.contour.depth} mm, ${settings.contour.cornerArcs ? 'G2/G3' : 'linear'})`
      : null,
    settings.drill.enabled
      ? `4-Ecken-Bohrbild (Tiefe ${settings.drill.depth} mm, Peck ${settings.drill.peckDepth} mm)`
      : null,
    settings.waterline.enabled
      ? `STL-Schichten / Waterline (Tiefe ${settings.waterline.depth} mm, ap ${settings.waterline.stepDown} mm)`
      : null,
  ].filter(Boolean);

  const lines: string[] = [
    '# NeuroCAM 2.0 — Einrichteblatt (Setup Sheet)',
    '',
    '> **Hinweis:** Lern- und Planungsdokument, keine automatische Maschinenfreigabe. Vor realer Bearbeitung Offsets, Aufspannung und Kollisionsfreiheit unabhängig prüfen.',
    '',
    '## 1. Werkstück & Nullpunkt',
    `- **Modell:** \`${stlName}\` (${mesh.triangles} Dreiecke, ${mesh.format}, ${mesh.closed ? 'Kanten geschlossen' : 'Netz offen'})`,
    `- **STL Bounding Box:** ${mesh.size.map((v) => v.toFixed(2)).join(' × ')} mm`,
    `- **Rohteil (X × Y × Z):** ${settings.width} × ${settings.height} × ${settings.stockHeight} mm`,
    `- **Werkstücknullpunkt:** \`G54\` · XY an Rohteilecke (Min X / Min Y) · Z0 an Rohteiloberseite`,
    `- **Sicherheits-Z:** ${settings.safeZ} mm`,
    '',
    '## 2. Maschine, Werkstoff & Werkzeug',
    `- **Maschinenprofil:** ${machine.name} (max. ${machine.maxRpm} 1/min, ${machine.maxFeed} mm/min, ${machine.power} kW)`,
    `- **Postprozessor-Dialekt:** \`${dialect}\``,
    `- **Werkstoff:** ${material.name} (${material.grade})`,
    `- **Werkzeug:** \`T${settings.toolNumber} / H${settings.toolNumber}\` · Ø ${settings.diameter} mm · z = ${settings.teeth}`,
    '',
    '## 3. Berechnete Schnittdaten',
    `- **Drehzahl n:** ${cut ? Math.round(cut.rpm) : '–'} 1/min (Vc = ${settings.vc} m/min)`,
    `- **Bahnvorschub vf:** ${cut ? Math.round(cut.feed) : '–'} mm/min (fz = ${settings.fz} mm)`,
    `- **Zustellvorschub:** ${settings.plungeFeed} mm/min`,
    `- **Zeitspanvolumen Q:** ${cut ? cut.mrr.toFixed(2) : '–'} cm³/min`,
    `- **Antriebsleistung / Drehmoment:** ${cut ? `${cut.drivePower.toFixed(2)} kW / ${cut.torqueNm.toFixed(2)} Nm` : '–'}`,
    `- **Bewegungszeit (kinematisch):** ${time ? `${time.minutes.toFixed(2)} min (Schnitt ${time.cutDistance.toFixed(0)} mm, Eilgang ${time.rapidDistance.toFixed(0)} mm)` : '–'}`,
    `- **Simuliertes Abtragsvolumen (Höhenfeld):** ${removedVolumeCm3 !== null ? `${removedVolumeCm3.toFixed(2)} cm³` : '–'}`,
    '',
    '## 4. Aktive 2.5D-Operationen',
    ...(activeOps.length ? activeOps.map((op, i) => `${i + 1}. ${op}`) : ['- Keine Operation aktiv']),
    '',
    '## 5. Prüfstatus & Hinweise',
    `- **STL-Eintauchprobe:** ${gougeReport ? `${gougeReport.gougeCount} Treffer (max. ${gougeReport.maxPenetrationMm.toFixed(2)} mm)` : 'nicht ausgeführt'}`,
    ...(issues.length
      ? issues.map((iss) => `- **[${iss.severity.toUpperCase()}]** ${iss.message}`)
      : ['- Keine Grenzverletzungen im gewählten Lehrprofil.']),
    '',
    '## 6. Bediener-Checkliste vor Zyklusstart',
    '- [ ] Werkstück sicher gespannt; Spannmittel außerhalb der Außenanfahrt & Verfahrwege',
    '- [ ] Werkstücknullpunkt G54 (X0/Y0 Ecke, Z0 Oberseite) angetastet und verifiziert',
    '- [ ] Werkzeuglänge H' + settings.toolNumber + ' vermessen und in Steuerung eingetragen',
    '- [ ] Trockenlauf / Einzelsatz (Single Block) mit reduziertem Eilgang geprüft',
  ];

  return lines.join('\n') + '\n';
}
