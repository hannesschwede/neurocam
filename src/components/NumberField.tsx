interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit: string;
  step?: number;
  min?: number;
}

export function NumberField({
  label,
  value,
  onChange,
  unit,
  step = 1,
  min = 0.01,
}: NumberFieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-wrap">
        <input
          aria-label={label}
          type="number"
          inputMode="decimal"
          min={min}
          step={step}
          value={Number.isFinite(value) ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
        />
        <span>{unit}</span>
      </div>
    </label>
  );
}
