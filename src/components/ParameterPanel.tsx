import { useState, type ChangeEvent } from 'react';
import { ArrowDown, ArrowUp, Box, FileUp, Layers, SlidersHorizontal } from 'lucide-react';
import {
  BUILTIN_FIXTURES,
  HARVEY_SOURCE_URL,
  MATERIALS,
  TOOLS,
} from '../domain/presets';
import type {
  JobSettings,
  MaterialPreset,
  OperationKind,
  UnitSystem,
} from '../domain/types';
import { NumberField } from './NumberField';

const fmt = (v: number, digits = 0) =>
  Number.isFinite(v) ? v.toLocaleString('de-DE', { maximumFractionDigits: digits }) : '–';

interface ParameterPanelProps {
  settings: JobSettings;
  updateField: <K extends keyof JobSettings>(key: K, value: JobSettings[K]) => void;
  material: MaterialPreset;
  materialId: string;
  toolId: string;
  fixtureId: string;
  units: UnitSystem;
  onUnitsChange: (u: UnitSystem) => void;
  onMaterialChange: (id: string) => void;
  onToolChange: (id: string) => void;
  onFixtureChange: (id: string) => void;
  onImportStl: (e: ChangeEvent<HTMLInputElement>) => void;
  onReset: () => void;
}

const OP_LABELS: Record<OperationKind, string> = {
  facing: 'Planfräsen',
  pocket: 'Tasche',
  trochoidal: 'Trochoidal',
  contour: 'Kontur',
  waterline: 'STL-Schichten',
  drill: 'Bohrbild',
};

export function ParameterPanel({
  settings,
  updateField,
  material,
  materialId,
  toolId,
  fixtureId,
  units,
  onUnitsChange,
  onMaterialChange,
  onToolChange,
  onFixtureChange,
  onImportStl,
  onReset,
}: ParameterPanelProps) {
  const [activeOpTab, setActiveOpTab] = useState<OperationKind>('facing');

  return (
    <aside className="parameters panel" aria-label="Bearbeitungsparameter">
      {/* 01 Werkstück */}
      <section className="config-section">
        <div className="section-title">
          <span>01</span>
          <h3>Werkstück & STL</h3>
          <Box size={16} />
        </div>

        <label className="upload-zone">
          <FileUp size={21} />
          <strong>STL öffnen</strong>
          <span>ASCII oder Binär · max. 10 MiB</span>
          <input
            type="file"
            aria-label="STL-Datei importieren"
            accept=".stl"
            onChange={onImportStl}
          />
        </label>

        <label className="field">
          <span>Referenzmodell laden</span>
          <select
            aria-label="Referenzmodell"
            value={fixtureId}
            onChange={(e) => onFixtureChange(e.target.value)}
          >
            {BUILTIN_FIXTURES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>

        <div className="sample-row">
          <button type="button" className="text-button" onClick={onReset}>
            Standardwerte wiederherstellen
          </button>
        </div>

        <label className="field">
          <span>Einheit der STL-Datei</span>
          <select
            aria-label="Einheit der STL-Datei"
            value={units}
            onChange={(e) => onUnitsChange(e.target.value as UnitSystem)}
          >
            <option value="mm">Millimeter (Annahme)</option>
            <option value="inch">Zoll → mm (× 25,4)</option>
          </select>
        </label>

        <div className="field-grid three">
          <NumberField
            label="Rohteil X"
            unit="mm"
            value={settings.width}
            onChange={(v) => updateField('width', v)}
          />
          <NumberField
            label="Rohteil Y"
            unit="mm"
            value={settings.height}
            onChange={(v) => updateField('height', v)}
          />
          <NumberField
            label="Rohteil Z"
            unit="mm"
            value={settings.stockHeight}
            onChange={(v) => updateField('stockHeight', v)}
          />
        </div>

        <details>
          <summary>Schraubstock & Werkzeughalter</summary>
          <label className="checkbox-row" style={{ marginBottom: 8 }}>
            <input
              type="checkbox"
              aria-label="Schraubstock-Prüfung aktivieren"
              checked={settings.vise.enabled}
              onChange={(e) =>
                updateField('vise', { ...settings.vise, enabled: e.target.checked })
              }
            />
            <span>Spannbacken einblenden & prüfen</span>
          </label>
          <div className="field-grid">
            <NumberField
              label="Einspanntiefe"
              unit="mm"
              min={1}
              value={settings.vise.clampDepth}
              onChange={(v) => updateField('vise', { ...settings.vise, clampDepth: v })}
            />
            <NumberField
              label="Backenhöhe"
              unit="mm"
              min={5}
              value={settings.vise.jawHeight}
              onChange={(v) => updateField('vise', { ...settings.vise, jawHeight: v })}
            />
            <NumberField
              label="Auskraglänge"
              unit="mm"
              min={5}
              value={settings.holder.stickout}
              onChange={(v) => updateField('holder', { ...settings.holder, stickout: v })}
            />
            <NumberField
              label="Halter-Ø"
              unit="mm"
              min={10}
              value={settings.holder.holderDiameter}
              onChange={(v) => updateField('holder', { ...settings.holder, holderDiameter: v })}
            />
          </div>
        </details>
      </section>

      {/* 02 Werkzeug & Schnittdaten */}
      <section className="config-section">
        <div className="section-title">
          <span>02</span>
          <h3>Werkzeug & Schnittdaten</h3>
          <SlidersHorizontal size={16} />
        </div>

        <label className="field">
          <span>Material · Vollhartmetall</span>
          <select
            aria-label="Material"
            value={materialId}
            onChange={(e) => onMaterialChange(e.target.value)}
          >
            {MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.grade}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Werkzeugbibliothek</span>
          <select
            aria-label="Werkzeug"
            value={toolId}
            onChange={(e) => onToolChange(e.target.value)}
          >
            {TOOLS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <div className="field-grid">
          <NumberField
            label="Durchmesser D"
            unit="mm"
            value={settings.diameter}
            onChange={(v) => updateField('diameter', v)}
          />
          <NumberField
            label="Schneiden z"
            unit="Z"
            min={1}
            value={settings.teeth}
            onChange={(v) => updateField('teeth', v)}
          />
          <NumberField
            label="Schnittgeschw. Vc"
            unit="m/min"
            value={settings.vc}
            onChange={(v) => updateField('vc', v)}
          />
          <NumberField
            label="Zahnvorschub fz"
            unit="mm"
            min={0.001}
            step={0.005}
            value={settings.fz}
            onChange={(v) => updateField('fz', v)}
          />
          <NumberField
            label="Sicherheits-Z"
            unit="mm"
            value={settings.safeZ}
            onChange={(v) => updateField('safeZ', v)}
          />
          <NumberField
            label="Zustellvorschub"
            unit="mm/min"
            value={settings.plungeFeed}
            onChange={(v) => updateField('plungeFeed', v)}
          />
        </div>

        <p className="source-note">
          Vc: {fmt(material.vcRange[0], 1)}–{fmt(material.vcRange[1], 1)} m/min ·{' '}
          <a href={HARVEY_SOURCE_URL} target="_blank" rel="noopener noreferrer">
            Harvey Tool ↗
          </a>
          <br />
          Allgemeine Gruppe, keine Werkzeugfreigabe.
        </p>

        <details>
          <summary>Leistungsmodell & Annahmen</summary>
          <NumberField
            label="Spezifische Schnittkraft kc"
            unit="N/mm²"
            value={settings.kc}
            onChange={(v) => updateField('kc', v)}
          />
          <NumberField
            label="Wirkungsgrad η"
            unit="0–1"
            step={0.05}
            value={settings.efficiency}
            onChange={(v) => updateField('efficiency', v)}
          />
          <p className="source-note" style={{ marginTop: 8 }}>
            {material.note} Antriebswirkungsgrad 0,8 ist ebenfalls eine Annahme.
          </p>
        </details>
      </section>

      {/* 03 Operationen & Strategien (2.0 Multi-Op) */}
      <section className="config-section">
        <div className="section-title">
          <span>03</span>
          <h3>2.5D-Operationen</h3>
          <Layers size={16} />
        </div>

        <div className="op-tabs" role="tablist" aria-label="Bearbeitungsoperationen">
          {settings.operationOrder.map((opId, idx) => {
            const enabled = settings[opId].enabled;
            const moveOp = (delta: number) => {
              const target = idx + delta;
              if (target < 0 || target >= settings.operationOrder.length) return;
              const next = [...settings.operationOrder];
              [next[idx], next[target]] = [next[target], next[idx]];
              updateField('operationOrder', next);
            };
            const opTool = TOOLS.find((t) => t.id === settings.operationTools[opId]);
            return (
              <div
                key={opId}
                role="tab"
                aria-selected={activeOpTab === opId}
                className={`op-tab ${activeOpTab === opId ? 'active' : ''}`}
                onClick={() => setActiveOpTab(opId)}
              >
                <div className="op-tab-left">
                  <span className="op-tab-label">{OP_LABELS[opId]}</span>
                  {opTool ? <small className="op-tool-tag">T{opTool.toolNumber}</small> : null}
                </div>
                <div className="op-tab-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="mini-btn"
                    aria-label={`${OP_LABELS[opId]} nach oben`}
                    disabled={idx === 0}
                    onClick={() => moveOp(-1)}
                  >
                    <ArrowUp size={11} />
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    aria-label={`${OP_LABELS[opId]} nach unten`}
                    disabled={idx === settings.operationOrder.length - 1}
                    onClick={() => moveOp(1)}
                  >
                    <ArrowDown size={11} />
                  </button>
                  <input
                    type="checkbox"
                    className="op-toggle"
                    aria-label={`${OP_LABELS[opId]} aktivieren`}
                    checked={enabled}
                    onChange={(e) =>
                      updateField(opId, { ...settings[opId], enabled: e.target.checked } as never)
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>

        <label className="field">
          <span>Werkzeug für „{OP_LABELS[activeOpTab]}“ (Multi-Tool)</span>
          <select
            aria-label={`Werkzeug für ${OP_LABELS[activeOpTab]}`}
            value={settings.operationTools[activeOpTab]}
            onChange={(e) =>
              updateField('operationTools', {
                ...settings.operationTools,
                [activeOpTab]: e.target.value,
              })
            }
          >
            {TOOLS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        {activeOpTab === 'facing' ? (
          <div className="op-body">
            <label className="field">
              <span>Planfräs-Muster</span>
              <select
                value={settings.facing.pattern}
                onChange={(e) =>
                  updateField('facing', {
                    ...settings.facing,
                    pattern: e.target.value as 'zigzag' | 'oneway',
                  })
                }
              >
                <option value="zigzag">Zickzack (bidirektional)</option>
                <option value="oneway">Einweg (+X gleichlauf-konsistent)</option>
              </select>
            </label>
            <div className="field-grid">
              <NumberField
                label="Gesamtabtrag"
                unit="mm"
                step={0.5}
                value={settings.facing.depth}
                onChange={(v) => updateField('facing', { ...settings.facing, depth: v })}
              />
              <NumberField
                label="Zustellung ap"
                unit="mm"
                step={0.5}
                value={settings.facing.stepDown}
                onChange={(v) => updateField('facing', { ...settings.facing, stepDown: v })}
              />
              <NumberField
                label="Bahnabstand ae"
                unit="mm"
                value={settings.facing.stepOver}
                onChange={(v) => updateField('facing', { ...settings.facing, stepOver: v })}
              />
            </div>
          </div>
        ) : null}

        {activeOpTab === 'pocket' ? (
          <div className="op-body">
            <div className="field-grid">
              <NumberField
                label="Mitte X"
                unit="mm"
                value={settings.pocket.centerX}
                onChange={(v) => updateField('pocket', { ...settings.pocket, centerX: v })}
              />
              <NumberField
                label="Mitte Y"
                unit="mm"
                value={settings.pocket.centerY}
                onChange={(v) => updateField('pocket', { ...settings.pocket, centerY: v })}
              />
              <NumberField
                label="Länge X"
                unit="mm"
                value={settings.pocket.lengthX}
                onChange={(v) => updateField('pocket', { ...settings.pocket, lengthX: v })}
              />
              <NumberField
                label="Länge Y"
                unit="mm"
                value={settings.pocket.lengthY}
                onChange={(v) => updateField('pocket', { ...settings.pocket, lengthY: v })}
              />
              <NumberField
                label="Tiefe"
                unit="mm"
                step={0.5}
                value={settings.pocket.depth}
                onChange={(v) => updateField('pocket', { ...settings.pocket, depth: v })}
              />
              <NumberField
                label="Zustellung ap"
                unit="mm"
                step={0.5}
                value={settings.pocket.stepDown}
                onChange={(v) => updateField('pocket', { ...settings.pocket, stepDown: v })}
              />
              <NumberField
                label="Bahnabstand ae"
                unit="mm"
                step={0.5}
                value={settings.pocket.stepOver}
                onChange={(v) => updateField('pocket', { ...settings.pocket, stepOver: v })}
              />
              <NumberField
                label="Rampenwinkel"
                unit="°"
                min={1}
                step={1}
                value={settings.pocket.rampAngleDeg}
                onChange={(v) => updateField('pocket', { ...settings.pocket, rampAngleDeg: v })}
              />
            </div>
            <NumberField
              label="Schlichtaufmaß Wand"
              unit="mm"
              min={0}
              step={0.05}
              value={settings.pocket.finishAllowance}
              onChange={(v) => updateField('pocket', { ...settings.pocket, finishAllowance: v })}
            />
          </div>
        ) : null}

        {activeOpTab === 'contour' ? (
          <div className="op-body">
            <label className="field">
              <span>Fräsrichtung (Außenkontur)</span>
              <select
                value={settings.contour.direction}
                onChange={(e) =>
                  updateField('contour', {
                    ...settings.contour,
                    direction: e.target.value as 'climb' | 'conventional',
                  })
                }
              >
                <option value="climb">Gleichlauf (CW / G2-Bögen)</option>
                <option value="conventional">Gegenlauf (CCW / G3-Bögen)</option>
              </select>
            </label>
            <div className="field-grid">
              <NumberField
                label="Randabstand X"
                unit="mm"
                min={0}
                step={0.5}
                value={settings.contour.marginX}
                onChange={(v) => updateField('contour', { ...settings.contour, marginX: v })}
              />
              <NumberField
                label="Randabstand Y"
                unit="mm"
                min={0}
                step={0.5}
                value={settings.contour.marginY}
                onChange={(v) => updateField('contour', { ...settings.contour, marginY: v })}
              />
              <NumberField
                label="Tiefe"
                unit="mm"
                step={0.5}
                value={settings.contour.depth}
                onChange={(v) => updateField('contour', { ...settings.contour, depth: v })}
              />
              <NumberField
                label="Zustellung ap"
                unit="mm"
                step={0.5}
                value={settings.contour.stepDown}
                onChange={(v) => updateField('contour', { ...settings.contour, stepDown: v })}
              />
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={settings.contour.cornerArcs}
                onChange={(e) =>
                  updateField('contour', { ...settings.contour, cornerArcs: e.target.checked })
                }
              />
              <span>Echte G2/G3-Eckenabrollbögen erzeugen</span>
            </label>
          </div>
        ) : null}

        {activeOpTab === 'waterline' ? (
          <div className="op-body">
            <div className="field-grid">
              <NumberField
                label="Slicetiefe"
                unit="mm"
                step={1}
                value={settings.waterline.depth}
                onChange={(v) => updateField('waterline', { ...settings.waterline, depth: v })}
              />
              <NumberField
                label="Zustellung ap"
                unit="mm"
                step={0.5}
                value={settings.waterline.stepDown}
                onChange={(v) => updateField('waterline', { ...settings.waterline, stepDown: v })}
              />
            </div>
            <NumberField
              label="Kontur-Aufmaß"
              unit="mm"
              min={0}
              step={0.1}
              value={settings.waterline.stockAllowance}
              onChange={(v) =>
                updateField('waterline', { ...settings.waterline, stockAllowance: v })
              }
            />
            <p className="source-note">
              Schneidet das geladene STL-Netz pro Z-Ebene exakt und versetzt geschlossene
              Außenkonturen um D/2 + Aufmaß.
            </p>
          </div>
        ) : null}

        {activeOpTab === 'trochoidal' ? (
          <div className="op-body">
            <div className="field-grid">
              <NumberField
                label="Start X"
                unit="mm"
                min={0}
                value={settings.trochoidal.startX}
                onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, startX: v })}
              />
              <NumberField
                label="Ende X"
                unit="mm"
                min={1}
                value={settings.trochoidal.endX}
                onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, endX: v })}
              />
              <NumberField
                label="Mitte Y"
                unit="mm"
                value={settings.trochoidal.centerY}
                onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, centerY: v })}
              />
              <NumberField
                label="Nutbreite"
                unit="mm"
                value={settings.trochoidal.slotWidth}
                onChange={(v) =>
                  updateField('trochoidal', { ...settings.trochoidal, slotWidth: v })
                }
              />
              <NumberField
                label="Tiefe"
                unit="mm"
                step={0.5}
                value={settings.trochoidal.depth}
                onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, depth: v })}
              />
              <NumberField
                label="Zustellung ap"
                unit="mm"
                step={0.5}
                value={settings.trochoidal.stepDown}
                onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, stepDown: v })}
              />
            </div>
            <NumberField
              label="Schrittweite / Schleife"
              unit="mm"
              min={0.2}
              step={0.25}
              value={settings.trochoidal.stepPitch}
              onChange={(v) => updateField('trochoidal', { ...settings.trochoidal, stepPitch: v })}
            />
            <p className="source-note">
              Kreisförmige Trochoiden-Schleifen begrenzen den Umschlingungswinkel im Vergleich zum
              Vollnutenfräsen.
            </p>
          </div>
        ) : null}

        {activeOpTab === 'drill' ? (
          <div className="op-body">
            <div className="field-grid">
              <NumberField
                label="Eckabstand X"
                unit="mm"
                value={settings.drill.insetX}
                onChange={(v) => updateField('drill', { ...settings.drill, insetX: v })}
              />
              <NumberField
                label="Eckabstand Y"
                unit="mm"
                value={settings.drill.insetY}
                onChange={(v) => updateField('drill', { ...settings.drill, insetY: v })}
              />
              <NumberField
                label="Bohrtiefe"
                unit="mm"
                step={0.5}
                value={settings.drill.depth}
                onChange={(v) => updateField('drill', { ...settings.drill, depth: v })}
              />
              <NumberField
                label="Spanbruch (Peck)"
                unit="mm"
                step={0.5}
                value={settings.drill.peckDepth}
                onChange={(v) => updateField('drill', { ...settings.drill, peckDepth: v })}
              />
            </div>
            <NumberField
              label="Rückzugs-Z (R-Ebene)"
              unit="mm"
              min={0.5}
              step={0.5}
              value={settings.drill.retractZ}
              onChange={(v) => updateField('drill', { ...settings.drill, retractZ: v })}
            />
          </div>
        ) : null}

        <div className="live-note">
          <span className="dot" /> Änderungen werden live & deterministisch berechnet
        </div>
      </section>
    </aside>
  );
}
