import { lazy, Suspense, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ChevronRight,
  Code2,
  Crosshair,
  Cuboid,
  Download,
  Eye,
  FolderOpen,
  Info,
  Layers,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  ScanEye,
  Scissors,
  ShieldAlert,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { calculateCuttingData } from './domain/cutting';
import { checkFixtureAndHolderCollisions } from './domain/fixtures';
import { parseNcCode } from './domain/ncParser';
import { postprocessToolpath } from './domain/postprocessor';
import {
  BUILTIN_FIXTURES,
  DEFAULT_SETTINGS,
  HARVEY_SOURCE_URL,
  MACHINES,
  MATERIALS,
  SANDVIK_SOURCE_URL,
  TOOLS,
} from './domain/presets';
import {
  generateSetupSheetMarkdown,
  parseProjectJson,
  serializeProject,
} from './domain/projectIo';
import { evaluateRules } from './domain/rules';
import { checkToolpathAgainstMesh, parseStl } from './domain/stl';
import { compareStockAgainstStl, simulateStockRemoval } from './domain/stockSim';
import { estimateMotionTime } from './domain/time';
import { generateJobToolpath } from './domain/toolpath';
import type {
  JobSettings,
  PostprocessorDialect,
  StlMesh,
  UnitSystem,
  Vec3,
} from './domain/types';
import { NcWorkbench } from './components/NcWorkbench';
import { ParameterPanel } from './components/ParameterPanel';
import { ResultsPanel } from './components/ResultsPanel';

const Viewer = lazy(() => import('./components/Viewer'));

const fmt = (v: number, digits = 0) =>
  Number.isFinite(v) ? v.toLocaleString('de-DE', { maximumFractionDigits: digits }) : '–';

function loadFixture(id: string): { mesh: StlMesh; raw: ArrayBuffer; name: string } {
  const fixture = BUILTIN_FIXTURES.find((f) => f.id === id) ?? BUILTIN_FIXTURES[0];
  const raw = new TextEncoder().encode(fixture.stlText).buffer;
  return { mesh: parseStl(raw, 1), raw, name: fixture.name };
}

export default function App() {
  const [settings, setSettings] = useState<JobSettings>(DEFAULT_SETTINGS);
  const [fixtureId, setFixtureId] = useState<string>(BUILTIN_FIXTURES[0].id);
  const [stlState, setStlState] = useState(() => loadFixture(BUILTIN_FIXTURES[0].id));
  const [materialId, setMaterialId] = useState<string>(MATERIALS[0].id);
  const [toolId, setToolId] = useState<string>(TOOLS[0].id);
  const [machineId, setMachineId] = useState<string>(MACHINES[0].id);
  const [dialect, setDialect] = useState<PostprocessorDialect>(MACHINES[0].defaultDialect);
  const [units, setUnits] = useState<UnitSystem>('mm');
  const [importedNc, setImportedNc] = useState<{ name: string; text: string } | null>(null);
  const [alertMsg, setAlertMsg] = useState<string>('');
  const [acknowledged, setAcknowledged] = useState<boolean>(false);

  // Viewer & Playback state
  const [topView, setTopView] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(100);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [partVisible, setPartVisible] = useState<boolean>(true);
  const [pathVisible, setPathVisible] = useState<boolean>(true);
  const [toolVisible, setToolVisible] = useState<boolean>(true);
  const [stockSimVisible, setStockSimVisible] = useState<boolean>(false);
  const [verifyMode, setVerifyMode] = useState<boolean>(false);
  const [clipPercent, setClipPercent] = useState<number>(100);
  const [measureMode, setMeasureMode] = useState<boolean>(false);
  const [measurePoints, setMeasurePoints] = useState<Vec3[]>([]);
  const [cameraKey, setCameraKey] = useState<number>(0);
  const [infoOpen, setInfoOpen] = useState<boolean>(false);

  const machine = MACHINES.find((m) => m.id === machineId) ?? MACHINES[0];
  const material = MATERIALS.find((m) => m.id === materialId) ?? MATERIALS[0];
  const { mesh } = stlState;

  const updateField = <K extends keyof JobSettings>(key: K, value: JobSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setImportedNc(null);
    setAcknowledged(false);
  };

  // Core CAM computation pipeline
  const plan = useMemo(() => {
    try {
      const activeAp = Math.max(
        settings.facing.enabled ? Math.min(settings.facing.stepDown, settings.facing.depth) : 0,
        settings.pocket.enabled ? Math.min(settings.pocket.stepDown, settings.pocket.depth) : 0,
        settings.trochoidal.enabled ? Math.min(settings.trochoidal.stepDown, settings.trochoidal.depth) : 0,
        settings.contour.enabled ? Math.min(settings.contour.stepDown, settings.contour.depth) : 0,
        settings.waterline.enabled ? Math.min(settings.waterline.stepDown, settings.waterline.depth) : 0,
        settings.drill.enabled ? Math.min(settings.drill.peckDepth, settings.drill.depth) : 0,
      );
      const activeAe = Math.max(
        settings.facing.enabled ? settings.facing.stepOver : 0,
        settings.pocket.enabled ? settings.pocket.stepOver : 0,
        settings.trochoidal.enabled ? settings.trochoidal.stepPitch : 0,
        settings.contour.enabled ? settings.diameter * 0.25 : 0,
        settings.waterline.enabled ? settings.diameter * 0.3 : 0,
        settings.drill.enabled ? settings.diameter : 0,
      );

      const cut = calculateCuttingData({
        diameter: settings.diameter,
        teeth: settings.teeth,
        vc: settings.vc,
        fz: settings.fz,
        ap: activeAp > 0 ? activeAp : 1,
        ae: Math.min(settings.diameter, activeAe > 0 ? activeAe : settings.diameter * 0.5),
        kc: settings.kc,
        efficiency: settings.efficiency,
      });

      const motions = generateJobToolpath(settings, cut.feed, mesh);
      const activeOps = settings.operationOrder
        .filter((op) => settings[op].enabled)
        .map((op) => op.toUpperCase());

      const rawNc = postprocessToolpath({
        motions,
        rpm: cut.rpm,
        safeZ: settings.safeZ,
        toolNumber: settings.toolNumber,
        dialect,
        activeOperations: activeOps,
      });

      const parsedForCheck = parseNcCode(rawNc);
      const gougeReport = checkToolpathAgainstMesh(
        mesh,
        parsedForCheck.motions,
        settings.diameter,
        2.5,
      );

      const toolsByNumber = new Map(TOOLS.map((t) => [t.toolNumber, t]));
      const activeDefaultTool = TOOLS.find((t) => t.toolNumber === settings.toolNumber) ?? TOOLS[0];
      const fixtureReport = checkFixtureAndHolderCollisions(
        parsedForCheck.motions,
        settings.width,
        settings.height,
        settings.stockHeight,
        settings.vise,
        settings.holder,
        activeDefaultTool,
        toolsByNumber,
      );

      const issues = evaluateRules(
        settings,
        cut,
        machine,
        material,
        mesh,
        parsedForCheck.motions,
        gougeReport,
        fixtureReport,
      );

      const hasErrors = issues.some((i) => i.severity === 'error');
      return {
        cut,
        nc: hasErrors ? '' : rawNc,
        issues,
        gougeReport,
      };
    } catch (err) {
      return {
        cut: null,
        nc: '',
        gougeReport: null,
        issues: [
          {
            severity: 'error' as const,
            code: 'input',
            message: err instanceof Error ? err.message : 'Ungültige Eingabe.',
          },
        ],
      };
    }
  }, [settings, machine, material, mesh, dialect]);

  const activeNcText = importedNc?.text ?? plan.nc;
  const parsedNc = useMemo(() => parseNcCode(activeNcText), [activeNcText]);
  const timeEstimate = useMemo(
    () => (parsedNc.complete ? estimateMotionTime(parsedNc.motions, machine.rapid) : null),
    [parsedNc, machine.rapid],
  );

  // Playback timer
  useEffect(() => {
    if (!isPlaying || !parsedNc.motions.length) return;
    const id = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + 0.8 * playbackSpeed;
        if (next >= 100) {
          setIsPlaying(false);
          return 100;
        }
        return next;
      });
    }, 40);
    return () => window.clearInterval(id);
  }, [isPlaying, playbackSpeed, parsedNc.motions.length]);

  const visibleCount = Math.ceil((progress / 100) * parsedNc.motions.length);
  const currentSeg = parsedNc.motions[Math.max(0, visibleCount - 1)];
  const currentTip = currentSeg?.to ?? [0, 0, settings.safeZ];
  const hasErrors = plan.issues.some((i) => i.severity === 'error');

  // Live 2.5D Heightfield Material Removal Simulation (computed up to visibleCount)
  const heightfield = useMemo(() => {
    if (!parsedNc.complete || !parsedNc.motions.length) return null;
    if (!Number.isFinite(settings.width) || !Number.isFinite(settings.height) || !Number.isFinite(settings.stockHeight)) {
      return null;
    }
    return simulateStockRemoval(
      settings.width,
      settings.height,
      settings.stockHeight,
      Number.isFinite(settings.diameter) && settings.diameter > 0 ? settings.diameter : 10,
      parsedNc.motions,
      visibleCount,
      stockSimVisible || verifyMode ? 76 : 48,
    );
  }, [
    parsedNc.complete,
    parsedNc.motions,
    visibleCount,
    settings.width,
    settings.height,
    settings.stockHeight,
    settings.diameter,
    stockSimVisible,
    verifyMode,
  ]);

  const verifyHeatmap = useMemo(() => {
    if (!verifyMode || !heightfield) return null;
    return compareStockAgainstStl(heightfield, mesh, 0.08);
  }, [verifyMode, heightfield, mesh]);

  const handleMeasureClick = (pt: Vec3) => {
    setMeasurePoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
  };

  const measureDelta =
    measurePoints.length === 2
      ? {
          dx: measurePoints[1][0] - measurePoints[0][0],
          dy: measurePoints[1][1] - measurePoints[0][1],
          dz: measurePoints[1][2] - measurePoints[0][2],
          dist: Math.hypot(
            measurePoints[1][0] - measurePoints[0][0],
            measurePoints[1][1] - measurePoints[0][1],
            measurePoints[1][2] - measurePoints[0][2],
          ),
        }
      : null;

  const applyStl = (raw: ArrayBuffer, name: string, unit: UnitSystem) => {
    const parsed = parseStl(raw, unit === 'inch' ? 25.4 : 1);
    setStlState({ raw, name, mesh: parsed });
    setSettings((prev) => ({
      ...prev,
      width: parsed.size[0],
      height: parsed.size[1],
      stockHeight: parsed.size[2],
      pocket: {
        ...prev.pocket,
        centerX: Number((parsed.size[0] / 2).toFixed(2)),
        centerY: Number((parsed.size[1] / 2).toFixed(2)),
      },
    }));
    setImportedNc(null);
    setAcknowledged(false);
    setAlertMsg('');
    setProgress(100);
    setIsPlaying(false);
  };

  const handleImportStl = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (!/\.stl$/i.test(file.name)) {
        throw new Error('Nur STL wird unterstützt; kein STEP oder IGES.');
      }
      if (file.size > 10 * 1024 * 1024) {
        throw new Error('STL maximal 10 MiB.');
      }
      applyStl(await file.arrayBuffer(), file.name, units);
    } catch (err) {
      setAlertMsg(err instanceof Error ? err.message : 'STL-Import fehlgeschlagen.');
    }
  };

  const handleImportNc = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error('NC maximal 1 MB.');
      setImportedNc({ name: file.name, text: await file.text() });
      setAcknowledged(false);
      setProgress(100);
      setIsPlaying(false);
      setAlertMsg('');
    } catch (err) {
      setAlertMsg(err instanceof Error ? err.message : 'NC-Import fehlgeschlagen.');
    }
  };

  const handleExportNc = () => {
    if (!acknowledged || !parsedNc.complete || !activeNcText) return;
    const url = URL.createObjectURL(new Blob([activeNcText], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `neurocam2-${dialect}.nc`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportSetupSheet = () => {
    const md = generateSetupSheetMarkdown({
      stlName: stlState.name,
      mesh,
      settings,
      material,
      machine,
      dialect,
      cut: plan.cut,
      time: timeEstimate,
      gougeReport: plan.gougeReport,
      issues: plan.issues,
      removedVolumeCm3: heightfield?.removedVolumeCm3 ?? null,
    });
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'neurocam2-einrichteblatt.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportProject = () => {
    const json = serializeProject({
      materialId,
      toolId,
      machineId,
      dialect,
      fixtureId,
      settings,
    });
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'neurocam2-projekt.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportProject = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const proj = parseProjectJson(await file.text());
      setMaterialId(proj.materialId);
      setToolId(proj.toolId);
      setMachineId(proj.machineId);
      setDialect(proj.dialect);
      setFixtureId(proj.fixtureId);
      setStlState(loadFixture(proj.fixtureId));
      setSettings({ ...DEFAULT_SETTINGS, ...proj.settings });
      setImportedNc(null);
      setAcknowledged(false);
      setAlertMsg('');
    } catch (err) {
      setAlertMsg(err instanceof Error ? err.message : 'Projekt-Import fehlgeschlagen.');
    }
  };

  const handleReset = () => {
    setSettings(DEFAULT_SETTINGS);
    setFixtureId(BUILTIN_FIXTURES[0].id);
    setStlState(loadFixture(BUILTIN_FIXTURES[0].id));
    setUnits('mm');
    setMaterialId(MATERIALS[0].id);
    setToolId(TOOLS[0].id);
    setMachineId(MACHINES[0].id);
    setDialect(MACHINES[0].defaultDialect);
    setImportedNc(null);
    setAlertMsg('');
    setAcknowledged(false);
    setProgress(100);
    setIsPlaying(false);
  };

  return (
    <>
      <header className="site-header">
        <a href="#" className="brand" aria-label="NeuroCAM 2.0 Start">
          <span className="brand-mark">
            <Workflow size={22} />
          </span>
          <span>
            neuro<span className="brand-light">cam</span>
            <small>2.0 · 3-ACHS / 2.5D CAM-LABOR</small>
          </span>
        </a>

        <nav aria-label="Hauptnavigation">
          <a className="nav-active" href="#workspace">
            Arbeitsraum
          </a>
          <a href="#nc">NC-Werkbank</a>
        </nav>

        <div className="header-right">
          <button
            type="button"
            className="icon-button"
            title="Projekt als JSON speichern"
            aria-label="Projekt als JSON speichern"
            onClick={handleExportProject}
          >
            <Download size={16} />
          </button>
          <label
            className="icon-button"
            title="Projekt-JSON laden"
            aria-label="Projekt-JSON laden"
            style={{ cursor: 'pointer' }}
          >
            <FolderOpen size={16} />
            <input
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleImportProject}
            />
          </label>
          <span className="local-badge">
            <span className="dot" /> Lokal im Browser
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Projektinformationen"
            onClick={() => setInfoOpen(true)}
          >
            <Info size={18} />
          </button>
        </div>
      </header>

      <main>
        <section className="hero">
          <div>
            <div className="eyebrow hero-eyebrow">
              <span className="tiny-line" /> VOM DREIECK ZUM WERKZEUGWEG
            </div>
            <h1>
              Vom Modell zur
              <br />
              <span>nachvollziehbaren Bahn.</span>
            </h1>
            <p>
              STL-Netz prüfen. Schnittdaten & Drehmoment berechnen. Mehrstufige 2.5D-Bahnen
              (Planfräsen, Tasche mit Rampe, Kontur mit G2/G3-Bögen, Bohrbild) deterministisch
              simulieren — ohne Blackbox, ohne KI-Versprechen.
            </p>
          </div>

          <div className="hero-meta">
            <span className="version">
              ENGINEERING STUDY <span>02.0</span>
            </span>
            <div className="hero-steps">
              <span>01</span> STL & Eintauchprüfung <ChevronRight size={13} />
              <span>02</span> 2.5D-Strategien <ChevronRight size={13} />
              <span>03</span> G0–G3 NC prüfen
            </div>
            <a href="#workspace" className="hero-link">
              Arbeitsraum entdecken <ArrowDown size={14} />
            </a>
          </div>
        </section>

        <div className="scope-banner">
          <ShieldAlert size={17} />
          <p>
            <strong>Ein Lernwerkzeug, keine Maschinenfreigabe.</strong> Deterministische
            2.5D-Bahnen mit stichprobenbasierter STL-Eintauchprüfung — ohne Werkzeughalter-,
            Spannmittel- oder Abtragssimulation. NC vor echtem Einsatz unabhängig prüfen.
          </p>
          <span className="scope-badge">STL · 2.5D · G0–G3</span>
        </div>

        {alertMsg ? (
          <div role="alert" className="alert">
            <AlertCircle size={18} />
            <span>{alertMsg}</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Fehlermeldung schließen"
              onClick={() => setAlertMsg('')}
            >
              <X size={16} />
            </button>
          </div>
        ) : null}

        <div className="workspace-heading" id="workspace">
          <h2>
            <span className="status-dot" /> Arbeitsraum
          </h2>
          <span>G54 · XY an Rohteilecke · Z0 an Oberseite · mm</span>
        </div>

        {importedNc ? (
          <div className="import-banner">
            <Info size={16} />
            <p>
              <strong>NC-Import aktiv: {importedNc.name}.</strong> Kennzahlen und Grenzprüfung
              rechts gehören weiterhin zum Formular, nicht zur importierten Datei.
            </p>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setImportedNc(null);
                setAcknowledged(false);
              }}
            >
              Zur Planung
            </button>
          </div>
        ) : null}

        <div className="workspace">
          <ParameterPanel
            settings={settings}
            updateField={updateField}
            material={material}
            materialId={materialId}
            toolId={toolId}
            fixtureId={fixtureId}
            units={units}
            onUnitsChange={(u) => {
              try {
                applyStl(stlState.raw, stlState.name, u);
                setUnits(u);
              } catch (err) {
                setAlertMsg(String(err));
              }
            }}
            onMaterialChange={(id) => {
              const m = MATERIALS.find((x) => x.id === id) ?? MATERIALS[0];
              setMaterialId(id);
              setSettings((prev) => ({ ...prev, vc: m.vc, fz: m.fz, kc: m.kc }));
              setImportedNc(null);
              setAcknowledged(false);
            }}
            onToolChange={(id) => {
              const t = TOOLS.find((x) => x.id === id) ?? TOOLS[0];
              setToolId(id);
              setSettings((prev) => ({
                ...prev,
                diameter: t.diameter,
                teeth: t.teeth,
                toolNumber: t.toolNumber,
                facing: {
                  ...prev.facing,
                  stepOver: Math.min(prev.facing.stepOver, t.diameter * 0.6),
                },
                pocket: {
                  ...prev.pocket,
                  stepOver: Math.min(prev.pocket.stepOver, t.diameter * 0.5),
                },
              }));
              setImportedNc(null);
              setAcknowledged(false);
            }}
            onFixtureChange={(id) => {
              setFixtureId(id);
              const loaded = loadFixture(id);
              applyStl(loaded.raw, loaded.name, units);
            }}
            onImportStl={handleImportStl}
            onReset={handleReset}
          />

          <section className="visual-column">
            <div className="viewer-panel panel">
              <div className="viewer-toolbar">
                <span>
                  <Cuboid size={16} /> Geometrie & Werkzeugbahn
                </span>
                <div className="view-tabs">
                  <button
                    type="button"
                    className={topView ? '' : 'selected'}
                    onClick={() => setTopView(false)}
                  >
                    3D
                  </button>
                  <button
                    type="button"
                    className={topView ? 'selected' : ''}
                    onClick={() => setTopView(true)}
                  >
                    Draufsicht
                  </button>
                  <button
                    type="button"
                    aria-label="Ansicht zurücksetzen"
                    onClick={() => setCameraKey((k) => k + 1)}
                  >
                    <Maximize2 size={14} />
                  </button>
                </div>
              </div>

              <div className="viewport" data-testid="viewport">
                <div className="view-corner">
                  <span className="eyebrow">
                    {importedNc ? 'NC-IMPORT' : '2.5D CAM / 3 ACHSEN'}
                  </span>
                  <strong>{stlState.name}</strong>
                  <span>
                    {fmt(mesh.triangles)} Dreiecke · {mesh.format}
                  </span>
                </div>

                <div className="dro-box" aria-label="Aktuelle Werkzeugposition">
                  <span>
                    <b>X</b>
                    {currentTip[0].toFixed(2)}
                  </span>
                  <span>
                    <b>Y</b>
                    {currentTip[1].toFixed(2)}
                  </span>
                  <span>
                    <b>Z</b>
                    {currentTip[2].toFixed(2)}
                  </span>
                </div>

                <Suspense fallback={<div className="loading">3D-Arbeitsraum wird geladen …</div>}>
                  <Viewer
                    key={cameraKey}
                    mesh={mesh}
                    width={Number.isFinite(settings.width) && settings.width > 0 ? settings.width : 80}
                    height={Number.isFinite(settings.height) && settings.height > 0 ? settings.height : 50}
                    stockHeight={
                      Number.isFinite(settings.stockHeight) && settings.stockHeight > 0
                        ? settings.stockHeight
                        : 24
                    }
                    toolDiameter={
                      Number.isFinite(settings.diameter) && settings.diameter > 0
                        ? settings.diameter
                        : 10
                    }
                    holder={settings.holder}
                    vise={settings.vise}
                    motions={parsedNc.motions}
                    visibleCount={visibleCount}
                    top={topView}
                    partVisible={partVisible}
                    pathVisible={pathVisible}
                    toolVisible={toolVisible}
                    stockSimVisible={stockSimVisible}
                    verifyMode={verifyMode}
                    heightfield={heightfield}
                    verifyHeatmap={verifyHeatmap}
                    gougeSamples={plan.gougeReport?.samples ?? []}
                    clipPercent={clipPercent}
                    measureMode={measureMode}
                    measurePoints={measurePoints}
                    onMeasureClick={handleMeasureClick}
                  />
                </Suspense>

                {measureMode ? (
                  <div className="measure-hud" data-testid="measure-hud">
                    <Crosshair size={13} />
                    {measureDelta ? (
                      <span>
                        <strong>L = {measureDelta.dist.toFixed(2)} mm</strong> (ΔX{' '}
                        {measureDelta.dx.toFixed(2)} · ΔY {measureDelta.dy.toFixed(2)} · ΔZ{' '}
                        {measureDelta.dz.toFixed(2)})
                      </span>
                    ) : (
                      <span>
                        {measurePoints.length === 0
                          ? 'Messmodus aktiv: 2 Punkte auf Modell/Abtrag anklicken'
                          : 'Punkt 1 gesetzt — 2. Punkt anklicken'}
                      </span>
                    )}
                    {measurePoints.length > 0 ? (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setMeasurePoints([])}
                      >
                        Löschen
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="axis-key">
                  <span>X</span>
                  <span>Y</span>
                  <span>Z</span>
                </div>

                <div className="view-controls">
                  <button
                    type="button"
                    className={partVisible ? 'active' : ''}
                    aria-pressed={partVisible}
                    onClick={() => setPartVisible((v) => !v)}
                  >
                    <Eye size={13} /> Modell
                  </button>
                  <button
                    type="button"
                    className={stockSimVisible && !verifyMode ? 'active' : ''}
                    aria-pressed={stockSimVisible}
                    onClick={() => {
                      setStockSimVisible((v) => !v);
                      setVerifyMode(false);
                    }}
                  >
                    <Layers size={13} /> Abtrag
                  </button>
                  <button
                    type="button"
                    className={verifyMode ? 'active' : ''}
                    aria-pressed={verifyMode}
                    onClick={() => {
                      setVerifyMode((v) => !v);
                      if (!verifyMode) setStockSimVisible(true);
                    }}
                  >
                    <ScanEye size={13} /> Verify
                  </button>
                  <button
                    type="button"
                    className={pathVisible ? 'active' : ''}
                    aria-pressed={pathVisible}
                    onClick={() => setPathVisible((v) => !v)}
                  >
                    <Workflow size={13} /> Bahn
                  </button>
                  <button
                    type="button"
                    className={toolVisible ? 'active' : ''}
                    aria-pressed={toolVisible}
                    onClick={() => setToolVisible((v) => !v)}
                  >
                    <Wrench size={13} /> Fräser
                  </button>
                  <button
                    type="button"
                    className={measureMode ? 'active' : ''}
                    aria-pressed={measureMode}
                    onClick={() => {
                      setMeasureMode((v) => !v);
                      setMeasurePoints([]);
                    }}
                  >
                    <Crosshair size={13} /> Messen
                  </button>
                </div>
              </div>

              {verifyMode && verifyHeatmap ? (
                <div className="verify-bar" data-testid="verify-bar">
                  <span className="v-ok">
                    ● Sollmaß (±{verifyHeatmap.toleranceMm} mm):{' '}
                    {verifyHeatmap.onTargetPercent.toFixed(1)} %
                  </span>
                  <span className="v-excess">
                    ● Restmaterial: {verifyHeatmap.excessPercent.toFixed(1)} % (max{' '}
                    {verifyHeatmap.maxExcessMm.toFixed(2)} mm)
                  </span>
                  <span className="v-gouge">
                    ● Überfräsung: {verifyHeatmap.gougePercent.toFixed(1)} % (max{' '}
                    {verifyHeatmap.maxGougeMm.toFixed(2)} mm)
                  </span>
                </div>
              ) : null}

              <div className="viewer-legend">
                <span>
                  <i className="legend-line cut" /> G1 Vorschub
                </span>
                <span>
                  <i className="legend-line arc" /> G2/G3 Bogen
                </span>
                <span>
                  <i className="legend-line rapid" /> G0 Eilgang
                </span>
                <span>
                  <i className="legend-box" /> Rohteil
                </span>
                {plan.gougeReport && plan.gougeReport.gougeCount > 0 ? (
                  <span>
                    <i className="legend-dot" /> STL-Eintauchpunkt
                  </span>
                ) : null}
                {!topView ? (
                  <label className="clip-control">
                    <Scissors size={12} /> Schnitt X: {clipPercent}%
                    <input
                      type="range"
                      aria-label="3D-Querschnitt X"
                      min={10}
                      max={100}
                      value={clipPercent}
                      onChange={(e) => setClipPercent(Number(e.target.value))}
                    />
                  </label>
                ) : (
                  <small>XY-Projektion · Z nicht dargestellt</small>
                )}
              </div>

              <div className="timeline">
                <div className="timeline-head">
                  <div className="playback-controls">
                    <button
                      type="button"
                      className={isPlaying ? 'playing' : ''}
                      onClick={() => {
                        if (!isPlaying && progress >= 100) setProgress(0);
                        setIsPlaying((p) => !p);
                      }}
                    >
                      {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                      {isPlaying ? 'Pause' : 'Simulieren'}
                    </button>
                    <button
                      type="button"
                      aria-label="Simulation zurücksetzen"
                      onClick={() => {
                        setIsPlaying(false);
                        setProgress(0);
                      }}
                    >
                      <RotateCcw size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPlaybackSpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2 : s === 2 ? 4 : 0.5))
                      }
                    >
                      {playbackSpeed}×
                    </button>
                  </div>
                  <label htmlFor="progress">
                    Segment {visibleCount} / {parsedNc.motions.length}
                    {currentSeg?.line ? ` · Zeile ${currentSeg.line}` : ''}
                  </label>
                </div>
                <input
                  id="progress"
                  type="range"
                  min={0}
                  max={100}
                  step={0.5}
                  value={progress}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setProgress(Number(e.target.value));
                  }}
                />
                <p>Geometrische Bahnvorschau, keine Abtrags- oder Spannmittel-Kollisionssimulation.</p>
              </div>
            </div>

            <div className="geometry-card panel">
              <div className="section-title">
                <Ruler size={16} />
                <h3>Was tatsächlich im Modell steckt</h3>
                <span className="label-tag">STL-ANALYSE</span>
              </div>

              <div className="geometry-stats">
                <div>
                  <span>Bounding Box</span>
                  <strong>
                    {mesh.size.map((v) => fmt(v, 1)).join(' × ')}
                    <small> mm</small>
                  </strong>
                </div>
                <div data-testid="mesh-volume">
                  <span>Volumen*</span>
                  <strong>
                    {mesh.volume === null ? 'nicht belastbar' : fmt(mesh.volume / 1000, 2)}
                    <small>{mesh.volume === null ? '' : ' cm³'}</small>
                  </strong>
                </div>
                <div>
                  <span>Netzprüfung</span>
                  <strong className={mesh.closed ? 'mint' : 'amber'}>
                    {mesh.closed ? 'Kanten geschlossen' : 'Netz offen'}
                  </strong>
                </div>
                <div>
                  <span>STL-Eintauchprobe</span>
                  <strong
                    className={
                      !plan.gougeReport
                        ? ''
                        : plan.gougeReport.gougeCount === 0
                          ? 'mint'
                          : 'coral'
                    }
                  >
                    {!plan.gougeReport
                      ? '–'
                      : plan.gougeReport.gougeCount === 0
                        ? '0 Treffer'
                        : `${plan.gougeReport.gougeCount} (max ${plan.gougeReport.maxPenetrationMm.toFixed(1)} mm)`}
                  </strong>
                </div>
                <div>
                  <span>Abtrag (Höhenfeld)</span>
                  <strong className="mint" data-testid="stock-removed">
                    {heightfield ? fmt(heightfield.removedVolumeCm3, 2) : '–'}
                    <small>
                      {heightfield ? ` cm³ (${fmt(heightfield.removedPercent, 1)} %)` : ''}
                    </small>
                  </strong>
                </div>
              </div>

              <p>
                * {mesh.warnings.join(' ')}{' '}
                {plan.gougeReport ? plan.gougeReport.note : ''}{' '}
                {heightfield
                  ? `Höhenfeld-Abtrag: 2.5D-Z-Map (~${heightfield.cellSizeMm.toFixed(1)} mm Raster, ohne Hinterschnitte).`
                  : ''}
              </p>
            </div>

            <div className="operation-note">
              <Info size={17} />
              <div>
                <strong>Parametrische 2.5D-Bahnen mit ehrlicher Abgrenzung.</strong>
                <p>
                  Alle aktivierten Operationen werden als kontinuierliche G54-Bahn mit geprüftem
                  Sicherheits-Z verkettet. Die STL-Eintauchprobe markiert Kollisionen des
                  Fräserbodens gegen das ausgerichtete Netz, ersetzt aber keine vollwertige
                  Maschinensimulation.
                </p>
              </div>
            </div>
          </section>

          <ResultsPanel
            cut={plan.cut}
            time={timeEstimate}
            machine={machine}
            machineId={machineId}
            issues={plan.issues}
            onMachineChange={(id) => {
              const m = MACHINES.find((x) => x.id === id) ?? MACHINES[0];
              setMachineId(id);
              setDialect(m.defaultDialect);
              setAcknowledged(false);
            }}
          />
        </div>

        <NcWorkbench
          code={activeNcText}
          name={importedNc?.name ?? `neurocam2-${dialect}.nc`}
          complete={parsedNc.complete}
          arcCount={parsedNc.arcCount}
          issues={parsedNc.issues}
          activeLine={currentSeg?.line}
          dialect={dialect}
          onDialectChange={(d) => {
            setDialect(d);
            setAcknowledged(false);
          }}
          onImport={handleImportNc}
          onExport={handleExportNc}
          onExportSetupSheet={handleExportSetupSheet}
          canExport={parsedNc.complete && !!activeNcText && (!!importedNc || !hasErrors)}
          acknowledged={acknowledged}
          onAck={setAcknowledged}
          onResetImport={() => {
            setImportedNc(null);
            setAcknowledged(false);
          }}
          isImported={!!importedNc}
        />

        <section className="principles">
          <div>
            <span>01 / ECHTE GEOMETRIE</span>
            <h3>Dreiecke & Eintauchprobe.</h3>
            <p>
              Binäre und ASCII-STL, exakte Halbkanten-Prüfung, orientiertes Tetraedervolumen und
              baryzentrische Z-Stichprobe gegen die Werkzeugbahn.
            </p>
          </div>
          <div>
            <span>02 / OFFENE ALGORITHMEN</span>
            <h3>2.5D-Strategien & G2/G3-Parser.</h3>
            <p>
              Planfräsen, Rampen-Taschenfräsen, Außenkontur mit Kreisbögen, Bohrbild und ein
              strenger, fehler-stoppender G-Code-Parser.
            </p>
          </div>
          <div>
            <span>03 / EHRLICHE GRENZEN</span>
            <h3>Präzision statt Show.</h3>
            <p>
              100 % lokal im Browser, zero Backend, deterministische Formeln und klare
              Sicherheitsgrenzen statt erfundener KI-Scores.
            </p>
          </div>
        </section>

        <footer>
          <span>
            neurocam 2.0 <span className="muted">/ Engineering Portfolio · Hannes Schwede</span>
          </span>
          <nav className="footer-links" aria-label="Rechtliches">
            <a href="https://www.hannesschwede.com/impressum" target="_blank" rel="noopener noreferrer">
              Impressum
            </a>
            <a href="https://www.hannesschwede.com/datenschutz" target="_blank" rel="noopener noreferrer">
              Datenschutz
            </a>
          </nav>
          <span>
            TypeScript · React · Three.js <span className="footer-square" />
          </span>
        </footer>
      </main>

      {infoOpen ? (
        <div className="modal-backdrop" onClick={() => setInfoOpen(false)}>
          <section
            className="info-modal panel"
            role="dialog"
            aria-modal="true"
            aria-label="Über NeuroCAM 2.0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="icon-button close-modal"
              aria-label="Projektinformationen schließen"
              onClick={() => setInfoOpen(false)}
            >
              <X size={20} />
            </button>
            <Code2 size={28} color="var(--mint)" />
            <span className="eyebrow">NEUROCAM 2.0 · OPEN ARCHITECTURE</span>
            <h2>CAM, nachvollziehbar.</h2>
            <p>
              Modulare TypeScript-Domäne für 2.5D-Frässtrategien, Schnittdaten,
              Multi-Dialekt-Postprozessor (Fanuc/Haas, LinuxCNC, GRBL 1.1), strengen
              G0/G1/G2/G3-Parser und baryzentrische STL-Eintauchprüfung.
            </p>
            <p>
              Alles läuft lokal im Browser — kein Backend, keine Telemetrie, keine dauerhafte
              Speicherung.
            </p>
            <p>
              <a href={SANDVIK_SOURCE_URL} target="_blank" rel="noopener noreferrer">
                Formeln: Sandvik Coromant ↗
              </a>
              <br />
              <a href={HARVEY_SOURCE_URL} target="_blank" rel="noopener noreferrer">
                Materialgruppen: Harvey Tool ↗
              </a>
            </p>
            <button
              type="button"
              className="button primary"
              onClick={() => setInfoOpen(false)}
            >
              Zurück zum Arbeitsraum
            </button>
          </section>
        </div>
      ) : null}
    </>
  );
}
