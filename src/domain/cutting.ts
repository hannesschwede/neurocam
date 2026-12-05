import type { CuttingInput, CuttingResult } from './types';

/**
 * Sandvik Coromant milling formulas (metric).
 * - n = (Vc * 1000) / (pi * D) [1/min]
 * - vf = n * z * fz [mm/min]
 * - MRR (Q) = (ae * ap * vf) / 1000 [cm^3/min]
 * - Pc = (kc * Q) / 60000 [kW]
 * - Pdrive = Pc / eta [kW]
 * - Mc = (9550 * Pdrive) / n [Nm]
 * - Radial chip thinning (when ae < D/2): hm = fz * sqrt(ae / D)
 */
export function calculateCuttingData(input: CuttingInput): CuttingResult {
  for (const [key, value] of Object.entries(input)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${key}: endlicher Wert > 0 erforderlich.`);
    }
  }

  const { diameter, teeth, vc, fz, ap, ae, kc, efficiency } = input;

  if (!Number.isInteger(teeth) || teeth > 100) {
    throw new Error('Schneidenzahl muss ganzzahlig zwischen 1 und 100 liegen.');
  }
  if (efficiency > 1) {
    throw new Error('Wirkungsgrad darf 1 nicht überschreiten.');
  }
  if (ae > diameter) {
    throw new Error('Eingriffsbreite darf den Werkzeugdurchmesser nicht überschreiten.');
  }

  const rpm = (vc * 1000) / (Math.PI * diameter);
  const feed = rpm * teeth * fz;
  const mrr = (ae * ap * feed) / 1000;
  const cuttingPower = (kc * mrr) / 60000;
  const drivePower = cuttingPower / efficiency;
  const torqueNm = (9550 * drivePower) / rpm;

  const ratio = ae / diameter;
  const meanChipThickness = ratio < 0.5 ? fz * Math.sqrt(ratio) : fz;
  const chipThinningFactor = ratio < 0.5 ? fz / meanChipThickness : 1;

  const result: CuttingResult = {
    rpm,
    feed,
    mrr,
    cuttingPower,
    drivePower,
    torqueNm,
    meanChipThickness,
    chipThinningFactor,
  };

  if (Object.values(result).some((v) => !Number.isFinite(v))) {
    throw new Error('Rechenbereich überschritten.');
  }

  return result;
}
