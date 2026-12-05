export type Vec3 = [number, number, number];

export type UnitSystem = 'mm' | 'inch';

export type OperationKind = 'facing' | 'pocket' | 'contour' | 'waterline' | 'trochoidal' | 'drill';

export type FacingPattern = 'zigzag' | 'oneway';

export type MillingDirection = 'climb' | 'conventional';

export type PostprocessorDialect = 'fanuc-haas' | 'grbl' | 'linuxcnc';

export interface MaterialPreset {
  id: string;
  name: string;
  grade: string;
  vcRange: [number, number];
  vc: number;
  fz: number;
  kc: number;
  note: string;
}

export interface MachineProfile {
  id: string;
  name: string;
  maxRpm: number;
  maxFeed: number;
  travel: [number, number, number];
  power: number;
  rapid: number;
  defaultDialect: PostprocessorDialect;
}

export interface ToolPreset {
  id: string;
  toolNumber: number;
  name: string;
  diameter: number;
  teeth: number;
  fluteLength: number;
  kind: 'endmill' | 'facemill' | 'drill';
}

export interface FacingConfig {
  enabled: boolean;
  pattern: FacingPattern;
  depth: number;
  stepDown: number;
  stepOver: number;
}

export interface PocketConfig {
  enabled: boolean;
  centerX: number;
  centerY: number;
  lengthX: number;
  lengthY: number;
  depth: number;
  stepDown: number;
  stepOver: number;
  rampAngleDeg: number;
  finishAllowance: number;
}

export interface ContourConfig {
  enabled: boolean;
  marginX: number;
  marginY: number;
  depth: number;
  stepDown: number;
  direction: MillingDirection;
  cornerArcs: boolean;
  leadIn: number;
}

export interface DrillConfig {
  enabled: boolean;
  insetX: number;
  insetY: number;
  depth: number;
  peckDepth: number;
  retractZ: number;
}

export interface WaterlineConfig {
  enabled: boolean;
  depth: number;
  stepDown: number;
  stockAllowance: number;
}

export interface TrochoidalConfig {
  enabled: boolean;
  startX: number;
  endX: number;
  centerY: number;
  slotWidth: number;
  depth: number;
  stepDown: number;
  stepPitch: number;
}

export interface ViseConfig {
  enabled: boolean;
  jawHeight: number;
  jawThickness: number;
  clampDepth: number;
}

export interface HolderConfig {
  stickout: number;
  holderDiameter: number;
}

export interface JobSettings {
  width: number;
  height: number;
  stockHeight: number;
  diameter: number;
  teeth: number;
  toolNumber: number;
  vc: number;
  fz: number;
  kc: number;
  efficiency: number;
  safeZ: number;
  plungeFeed: number;
  operationOrder: OperationKind[];
  operationTools: Record<OperationKind, string>;
  vise: ViseConfig;
  holder: HolderConfig;
  facing: FacingConfig;
  pocket: PocketConfig;
  contour: ContourConfig;
  drill: DrillConfig;
  waterline: WaterlineConfig;
  trochoidal: TrochoidalConfig;
}

export interface CuttingInput {
  diameter: number;
  teeth: number;
  vc: number;
  fz: number;
  ap: number;
  ae: number;
  kc: number;
  efficiency: number;
}

export interface CuttingResult {
  rpm: number;
  feed: number;
  mrr: number;
  cuttingPower: number;
  drivePower: number;
  torqueNm: number;
  meanChipThickness: number;
  chipThinningFactor: number;
}

export type MotionKind = 'rapid' | 'cut' | 'arc_cw' | 'arc_ccw';

export interface MotionSegment {
  from: Vec3;
  to: Vec3;
  kind: MotionKind;
  feed: number | null;
  /** Incremental arc center offset (I, J) from `from` in XY plane (G17). Present only for arc_cw / arc_ccw. */
  centerOffset?: [number, number];
  operation?: OperationKind;
  toolNumber?: number;
  toolDiameter?: number;
  rpm?: number;
  line?: number;
}

export interface StlMesh {
  positions: Float32Array;
  triangles: number;
  min: Vec3;
  max: Vec3;
  size: Vec3;
  volume: number | null;
  closed: boolean;
  degenerateTriangles: number;
  format: 'ASCII' | 'Binary';
  warnings: string[];
}

export interface GougeSample {
  point: Vec3;
  meshZ: number;
  toolBottomZ: number;
  penetrationMm: number;
  segmentIndex: number;
}

export interface GougeReport {
  checkedSamples: number;
  gougeCount: number;
  maxPenetrationMm: number;
  samples: GougeSample[];
  sampleStepMm: number;
  note: string;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface NcParseResult {
  motions: MotionSegment[];
  issues: string[];
  complete: boolean;
  lineCount: number;
  arcCount: number;
}

export interface TimeEstimate {
  minutes: number;
  cutMinutes: number;
  rapidMinutes: number;
  cutDistance: number;
  rapidDistance: number;
}

export interface SliceLoop {
  z: number;
  points: [number, number][];
  closed: boolean;
}

export interface StockHeightfield {
  nx: number;
  ny: number;
  width: number;
  height: number;
  stockHeight: number;
  cellSizeMm: number;
  /** Height per grid cell in G54 Z coordinates: 0 = untouched top, -stockHeight = bottom. */
  zValues: Float32Array;
  removedVolumeCm3: number;
  initialVolumeCm3: number;
  removedPercent: number;
}

export interface VerifyHeatmap {
  /** Signed difference per cell: stockZ - meshZ (> +tol excess, < -tol gouge, NaN outside STL). */
  diffValues: Float32Array;
  toleranceMm: number;
  onTargetPercent: number;
  excessPercent: number;
  gougePercent: number;
  maxExcessMm: number;
  maxGougeMm: number;
}

export interface FixtureCollision {
  kind: 'vise-jaw' | 'holder-stock' | 'flute-depth';
  segmentIndex: number;
  point: Vec3;
  message: string;
}

export interface FixtureCheckReport {
  collisions: FixtureCollision[];
  viseHits: number;
  holderHits: number;
  fluteDepthWarnings: number;
}
