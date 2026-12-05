import { AlertCircle, Check, Gauge, Info, Settings2, ShieldAlert } from 'lucide-react';
import { MACHINES } from '../domain/presets';
import type {
  CuttingResult,
  MachineProfile,
  TimeEstimate,
  ValidationIssue,
} from '../domain/types';

const fmt = (v: number, digits = 0) =>
  Number.isFinite(v) ? v.toLocaleString('de-DE', { maximumFractionDigits: digits }) : '–';

interface ResultsPanelProps {
  cut: CuttingResult | null;
  time: TimeEstimate | null;
  machine: MachineProfile;
  machineId: string;
  issues: ValidationIssue[];
  onMachineChange: (id: string) => void;
}

export function ResultsPanel({
  cut,
  time,
  machine,
  machineId,
  issues,
  onMachineChange,
}: ResultsPanelProps) {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');

  return (
    <aside className="results-column">
      {/* Metrics */}
      <section className="metrics panel">
        <div className="section-title">
          <Gauge size={17} />
          <h3>Berechnet, nicht geschätzt*</h3>
        </div>

        <div className="metric big">
          <span>Drehzahl n</span>
          <strong>
            {fmt(cut?.rpm ?? Number.NaN)}
            <small> 1/min</small>
          </strong>
          <code>Vc × 1000 / (π × D)</code>
        </div>

        <div className="metric">
          <span>Bahnvorschub vf</span>
          <strong>
            {fmt(cut?.feed ?? Number.NaN)}
            <small> mm/min</small>
          </strong>
          <code>n × z × fz</code>
        </div>

        <div className="metric-grid">
          <div className="metric">
            <span>Zeitspanvolumen</span>
            <strong>
              {fmt(cut?.mrr ?? Number.NaN, 1)}
              <small> cm³/min</small>
            </strong>
          </div>
          <div className="metric">
            <span>Antriebsleistung*</span>
            <strong>
              {fmt(cut?.drivePower ?? Number.NaN, 2)}
              <small> kW</small>
            </strong>
          </div>
          <div className="metric">
            <span>Drehmoment Mc*</span>
            <strong>
              {fmt(cut?.torqueNm ?? Number.NaN, 2)}
              <small> Nm</small>
            </strong>
          </div>
          <div className="metric">
            <span>Spanungsdicke hm</span>
            <strong>
              {fmt(cut?.meanChipThickness ?? Number.NaN, 3)}
              <small> mm</small>
            </strong>
          </div>
        </div>

        <div className="time-metric">
          <span>Bewegungszeit*</span>
          <strong>
            {time ? fmt(time.minutes, 2) : '–'} <small>min</small>
          </strong>
          {time ? (
            <p>
              Vorschub: {fmt(time.cutDistance, 0)} mm ({fmt(time.cutMinutes, 2)} min) · Eilgang:{' '}
              {fmt(time.rapidDistance, 0)} mm ({fmt(time.rapidMinutes, 2)} min)
            </p>
          ) : (
            <p>Strecke / Vorschub. Ohne Beschleunigung, Werkzeugwechsel oder Spindelhochlauf.</p>
          )}
        </div>

        <p className="fine-print">
          * MRR, Leistung und Drehmoment: Nenn-Eingriff. Zeit und Leistung sind Näherungen, keine Prozesssimulation.
        </p>
      </section>

      {/* Machine Envelope */}
      <section className="machine-card panel">
        <div className="section-title">
          <Settings2 size={16} />
          <h3>Maschinenrahmen</h3>
        </div>

        <label className="field">
          <span>Generisches Lehrprofil</span>
          <select
            aria-label="Maschinenprofil"
            value={machineId}
            onChange={(e) => onMachineChange(e.target.value)}
          >
            {MACHINES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <dl>
          <div>
            <dt>Spindel</dt>
            <dd>≤ {fmt(machine.maxRpm)} 1/min</dd>
          </div>
          <div>
            <dt>Vorschub</dt>
            <dd>≤ {fmt(machine.maxFeed)} mm/min</dd>
          </div>
          <div>
            <dt>Verfahrweg</dt>
            <dd>{machine.travel.join(' × ')} mm</dd>
          </div>
          <div>
            <dt>Leistung / Eilgang</dt>
            <dd>
              {fmt(machine.power, 1)} kW / {fmt(machine.rapid)}
            </dd>
          </div>
        </dl>

        <p>Modellwerte, keine Herstellerspezifikation. Aufspannung und verfügbare Maschinenposition fehlen.</p>
      </section>

      {/* Rule Engine */}
      <section className="rules panel" data-testid="rule-panel">
        <div className="section-title">
          <ShieldAlert size={16} />
          <h3>Regelbasierte Hinweise</h3>
        </div>

        <div className={`rule-status ${errors.length ? 'bad' : ''}`}>
          {errors.length ? <AlertCircle size={17} /> : <Check size={17} />}
          <strong>
            {errors.length
              ? `${errors.length} Grenzverletzung(en)`
              : 'Lehrprofil: keine Grenzverletzung'}
          </strong>
        </div>

        {issues.map((issue) => (
          <div key={issue.code} className={`rule ${issue.severity}`}>
            <AlertCircle size={14} />
            <span>{issue.message}</span>
          </div>
        ))}

        {!errors.length && !warnings.length ? (
          <p className="rule good">
            <Check size={14} /> n, vf, Nennleistung und Wegspanne liegen im Profil. Das ist keine Sicherheitsfreigabe.
          </p>
        ) : null}

        <p className="rule">
          <Info size={14} /> Feste, nachvollziehbare Regeln. Kein KI-Agent, kein Safety-Score.
        </p>
      </section>
    </aside>
  );
}
