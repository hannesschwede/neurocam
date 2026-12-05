import type {
  CuttingResult,
  FixtureCheckReport,
  GougeReport,
  JobSettings,
  MachineProfile,
  MaterialPreset,
  MotionSegment,
  StlMesh,
  ValidationIssue,
} from './types';

/**
 * Deterministic rule-based validation against machine limits, cutting physics, fixtures, and STL bounds.
 * No AI heuristics, no fake safety scores.
 */
export function evaluateRules(
  settings: JobSettings,
  cut: CuttingResult,
  machine: MachineProfile,
  material: MaterialPreset,
  mesh: StlMesh,
  motions: MotionSegment[],
  gougeReport: GougeReport | null,
  fixtureReport: FixtureCheckReport | null = null,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (code: string, message: string) =>
    issues.push({ severity: 'error', code, message });
  const warn = (code: string, message: string) =>
    issues.push({ severity: 'warning', code, message });

  if (Object.values(cut).some((v) => !Number.isFinite(v) || v < 0)) {
    err('nonfinite', 'Schnittdaten sind nicht gültig.');
  }

  // Evaluate max RPM and Feed across ALL active tools in the multi-tool queue
  let maxMotionRpm = cut.rpm;
  let maxRpmTool: number | undefined = settings.toolNumber;
  let maxMotionFeed = Math.max(cut.feed, settings.plungeFeed);
  let maxFeedTool: number | undefined = settings.toolNumber;

  for (const m of motions) {
    if (m.rpm !== undefined && Number.isFinite(m.rpm) && m.rpm > maxMotionRpm) {
      maxMotionRpm = m.rpm;
      maxRpmTool = m.toolNumber;
    }
    if (m.feed !== null && Number.isFinite(m.feed) && m.feed > maxMotionFeed) {
      maxMotionFeed = m.feed;
      maxFeedTool = m.toolNumber;
    }
  }

  if (maxMotionRpm > machine.maxRpm) {
    const toolHint = maxRpmTool ? ` (T${maxRpmTool})` : '';
    err(
      'rpm',
      `Drehzahl${toolHint} (${Math.round(maxMotionRpm).toLocaleString('de-DE')} 1/min) überschreitet ${machine.maxRpm.toLocaleString('de-DE')} 1/min. Vc reduzieren oder größeres Werkzeug wählen.`,
    );
  }
  if (maxMotionFeed > machine.maxFeed) {
    const toolHint = maxFeedTool ? ` (T${maxFeedTool})` : '';
    err(
      'feed',
      `Vorschub${toolHint} (${Math.round(maxMotionFeed).toLocaleString('de-DE')} mm/min) überschreitet ${machine.maxFeed.toLocaleString('de-DE')} mm/min.`,
    );
  }
  if (cut.drivePower > machine.power) {
    err('power', `Geschätzte Antriebsleistung (${cut.drivePower.toFixed(2)} kW) überschreitet ${machine.power} kW.`);
  }

  // Check actual toolpath XY/Z travel span against machine envelope
  let minX = 0;
  let maxX = settings.width;
  let minY = 0;
  let maxY = settings.height;
  let minZ = -settings.stockHeight;
  let maxZ = settings.safeZ;
  for (const m of motions) {
    for (const p of [m.from, m.to]) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
    }
  }

  if (maxX - minX > machine.travel[0] || maxY - minY > machine.travel[1]) {
    err(
      'travel-xy',
      `Werkzeugweg-Spanne (${(maxX - minX).toFixed(1)} × ${(maxY - minY).toFixed(1)} mm) überschreitet X/Y-Verfahrweg (${machine.travel[0]} × ${machine.travel[1]} mm).`,
    );
  }
  if (maxZ - minZ > machine.travel[2]) {
    err(
      'travel-z',
      `Z-Spanne (${(maxZ - minZ).toFixed(1)} mm inkl. Sicherheits-Z) überschreitet Z-Verfahrweg (${machine.travel[2]} mm).`,
    );
  }

  // Process advisories (non-blocking warnings)
  const maxActiveAp = Math.max(
    settings.facing.enabled ? settings.facing.stepDown : 0,
    settings.pocket.enabled ? settings.pocket.stepDown : 0,
    settings.contour.enabled ? settings.contour.stepDown : 0,
    settings.waterline.enabled ? settings.waterline.stepDown : 0,
    settings.trochoidal.enabled ? settings.trochoidal.stepDown : 0,
  );
  if (maxActiveAp > settings.diameter * 0.5) {
    warn('ap', 'Zustellung ap > 50 % des Durchmessers. Werkzeugdaten und Stabilität prüfen.');
  }

  if (settings.vc < material.vcRange[0] || settings.vc > material.vcRange[1]) {
    warn('vc-range', 'Vc liegt außerhalb der allgemeinen Harvey-Werkstoffgruppe. Werkzeughersteller prüfen.');
  }

  if (cut.chipThinningFactor > 1.05) {
    warn(
      'chip-thinning',
      `Radiale Spanungsdicken-Reduktion (ae < 50 % D): mittlere Spanungsdicke hm ≈ ${cut.meanChipThickness.toFixed(3)} mm (Faktor ${cut.chipThinningFactor.toFixed(2)}×).`,
    );
  }

  if (
    mesh.size[0] > settings.width + 0.001 ||
    mesh.size[1] > settings.height + 0.001 ||
    mesh.size[2] > settings.stockHeight + 0.001
  ) {
    warn('mesh-stock', 'Das STL ist größer als das eingestellte Rohteil. Modell und Rohteil sind unabhängig.');
  }

  if (gougeReport && gougeReport.gougeCount > 0) {
    warn(
      'stl-gouge',
      `STL-Stichprobe: ${gougeReport.gougeCount} Eintauchpunkte in die ausgerichtete STL-Oberfläche (max. ${gougeReport.maxPenetrationMm.toFixed(2)} mm). Kontur wird nicht automatisch geschützt.`,
    );
  }

  if (fixtureReport) {
    if (fixtureReport.viseHits > 0) {
      err(
        'vise-collision',
        `Schraubstock-Kollision: ${fixtureReport.viseHits} Bahnsegment(e) treffen die Spannbacken! Einspanntiefe oder Bearbeitungstiefe anpassen.`,
      );
    }
    if (fixtureReport.holderHits > 0) {
      err(
        'holder-collision',
        `Halter-Kollision: ${fixtureReport.holderHits} Segment(e) unterschreiten die Auskraglänge (${settings.holder.stickout} mm) über dem Rohteil.`,
      );
    }
    if (fixtureReport.fluteDepthWarnings > 0) {
      warn(
        'flute-depth',
        `Schneidenlänge überschritten (${fixtureReport.fluteDepthWarnings} Segment(e)): Freischliff/Schaftreibung prüfen.`,
      );
    }
  }

  return issues;
}
