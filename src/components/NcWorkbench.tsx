import type { ChangeEvent } from 'react';
import { AlertCircle, Check, Download, FileCode2, FileText, Upload } from 'lucide-react';
import type { PostprocessorDialect } from '../domain/types';

interface NcWorkbenchProps {
  code: string;
  name: string;
  complete: boolean;
  arcCount: number;
  issues: string[];
  activeLine: number | undefined;
  dialect: PostprocessorDialect;
  onDialectChange: (d: PostprocessorDialect) => void;
  onImport: (e: ChangeEvent<HTMLInputElement>) => void;
  onExport: () => void;
  onExportSetupSheet: () => void;
  canExport: boolean;
  acknowledged: boolean;
  onAck: (v: boolean) => void;
  onResetImport: () => void;
  isImported: boolean;
}

export function NcWorkbench({
  code,
  name,
  complete,
  arcCount,
  issues,
  activeLine,
  dialect,
  onDialectChange,
  onImport,
  onExport,
  onExportSetupSheet,
  canExport,
  acknowledged,
  onAck,
  onResetImport,
  isImported,
}: NcWorkbenchProps) {
  const lines = code.split('\n');

  return (
    <section className="nc-panel panel" id="nc">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">04 / POSTPROZESSOR & PARSER</span>
          <h2>
            <FileCode2 size={18} /> NC-Werkbank
          </h2>
        </div>

        <div className="nc-actions">
          {!isImported ? (
            <select
              className="dialect-select"
              aria-label="Postprozessor-Dialekt"
              value={dialect}
              onChange={(e) => onDialectChange(e.target.value as PostprocessorDialect)}
            >
              <option value="fanuc-haas">Fanuc / Haas (G54 · T/H)</option>
              <option value="linuxcnc">LinuxCNC (G54 · T/H)</option>
              <option value="grbl">GRBL 1.1 (ohne M6/G43)</option>
            </select>
          ) : null}

          <label className="button secondary file-button">
            <Upload size={15} /> NC importieren
            <input
              type="file"
              aria-label="NC-Datei importieren"
              accept=".nc,.gcode,.tap,.txt"
              onChange={onImport}
            />
          </label>
        </div>
      </div>

      <div className="nc-layout">
        <div className="code-wrap">
          <div className="code-tab">
            <span className="dot" />
            <span className="nc-filename">{name}</span>
            <span>
              {lines.length} Zeilen{arcCount > 0 ? ` · ${arcCount} Bögen (G2/G3)` : ''}
            </span>
          </div>

          <div className="code-scroll" tabIndex={0} role="region" aria-label="NC-Quelltext">
            <ol data-testid="nc-code">
              {lines.slice(0, 500).map((line, idx) => {
                const lineNum = idx + 1;
                const isComment = line.trim().startsWith('(') || line.trim().startsWith(';');
                const isArc = /^G[23]\b/.test(line.trim());
                const isRapid = /^G0\b/.test(line.trim());
                const cls = isComment
                  ? 'comment'
                  : isArc
                    ? 'arc-code'
                    : isRapid
                      ? 'rapid-code'
                      : '';
                return (
                  <li key={idx} className={activeLine === lineNum ? 'active-line' : undefined}>
                    <code className={cls}>{line || ' '}</code>
                  </li>
                );
              })}
            </ol>
            {lines.length > 500 ? (
              <p style={{ padding: '8px 18px', color: 'var(--muted)', fontSize: 11 }}>
                Anzeige auf 500 Zeilen begrenzt; Export enthält den vollständigen Text.
              </p>
            ) : null}
          </div>
        </div>

        <div className="export-panel">
          <span className="eyebrow">NACHVOLLZIEHBAR, NICHT FREIGEGEBEN</span>
          <h3>
            Lesbarer Code.
            <br />
            Klare Verantwortung.
          </h3>

          <div
            className={`parser-status ${complete ? '' : 'invalid'}`}
            data-testid="parser-status"
          >
            {complete ? <Check size={16} /> : <AlertCircle size={16} />}
            <span>
              {complete
                ? `G0/G1/G2/G3-Vorschau vollständig${arcCount > 0 ? ` (${arcCount} Kreisbögen)` : ''}`
                : 'Vorschau gestoppt / nicht verfügbar'}
            </span>
          </div>

          {issues.map((err, idx) => (
            <p key={idx} className="parse-error">
              {err}
            </p>
          ))}

          <p>
            Dialekt: <strong>{dialect.toUpperCase()}</strong> · G54 · Werkstücknullpunkt an Rohteilecke, Z0 an Oberseite. Werkzeuglänge und Nullpunkt müssen auf der Maschine eingerichtet sein.
          </p>

          <p>
            {isImported
              ? 'Import: dokumentierte G0/G1/G2/G3-Teilmenge (G17 XY-Bögen mit I/J). Keine Prüfung gegen das gewählte Maschinenprofil.'
              : 'Der Export folgt exakt der dargestellten 2.5D-Werkzeugbahn. Kein Werkzeughalter- oder Spannmittelmodell.'}
          </p>

          <label className="ack">
            <input
              type="checkbox"
              aria-label="Sicherheitsgrenzen gelesen"
              checked={acknowledged}
              onChange={(e) => onAck(e.target.checked)}
            />
            <span>
              Sicherheitsgrenzen gelesen. Vor echtem Einsatz: unabhängig simulieren, Offsets prüfen und fachlich freigeben.
            </span>
          </label>

          <button
            type="button"
            className="button primary export-button"
            disabled={!canExport || !acknowledged}
            onClick={onExport}
          >
            <Download size={16} /> NC herunterladen
          </button>

          <button
            type="button"
            className="button secondary"
            onClick={onExportSetupSheet}
          >
            <FileText size={15} /> Einrichteblatt (.md)
          </button>

          {isImported ? (
            <button type="button" className="text-button" onClick={onResetImport}>
              Zur generierten Bahn zurück
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
