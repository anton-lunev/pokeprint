export type FlipEdge = 'long' | 'short';
export type CropMarkStyle = 'corners' | 'full' | 'none';
export type ImageFitMode = 'stretch' | 'contain-pad';
export type PdfExportMode = 'fronts' | 'backs' | 'duplex';

export interface CardAsset {
  id: string;
  filename: string;
  displayName: string;
  url: string;
  sizeBytes?: number;
  mtimeMs?: number;
  source: 'disk' | 'memory';
  naturalWidth?: number;
  naturalHeight?: number;
  borderColor?: string;
}

export interface QueueEntry {
  cardId: string;
  quantity: number;
}

export interface PaperPreset {
  id: string;
  name: string;
  shortLabel: string;
  subtitle: string;
  widthMm: number;
  heightMm: number;
  cols: number;
  rows: number;
  frontRotation: 0 | 90;
  defaultGapMm: number;
  recommendedFlipEdge: FlipEdge;
  /** Printer paper-size names to look for, in order of preference. */
  printerPageSizes: string[];
}

export interface CardSizePreset {
  id: string;
  name: string;
  subtitle: string;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
}

export interface PrintSettings {
  paperPresetId: string;
  cardSizePresetId: string;
  cardWidthMm: number;
  cardHeightMm: number;
  gapMm: number;
  scalePercent: number;
  flipEdge: FlipEdge;
  imageFitMode: ImageFitMode;
  autoRotateLandscape: boolean;
  backBleedMm: number;
  frontBleedMm: number;
  backOffsetXMm: number;
  backOffsetYMm: number;
  cropMarks: CropMarkStyle;
  cropMarksOnBack: boolean;
  fillAllBackSlots: boolean;
  roundCornerGuides: boolean;
  showSheetFooter: boolean;
  /** Send jobs straight to the printer instead of opening the browser's print dialog. */
  directPrint: boolean;
  /** Empty means the system default printer. */
  printerName: string;
  printerMediaType: string;
  printerQuality: string;
  printerInputSlot: string;
  /** Open the printer's macOS queue window whenever a job is sent. */
  openQueueOnPrint: boolean;
}

export interface RectMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedSlot {
  slotIndex: number;
  cardId: string;
  trimRect: RectMm;
  bleedRect: RectMm;
  rotationCW: 0 | 90 | 180 | 270;
}

export interface SheetPlan {
  sheetIndex: number;
  cardIds: string[];
}

export interface SheetGeometry {
  paperPreset: PaperPreset;
  paperWidthMm: number;
  paperHeightMm: number;
  effCardWidthMm: number;
  effCardHeightMm: number;
  slotWidthMm: number;
  slotHeightMm: number;
  marginXMm: number;
  marginYMm: number;
  effectiveBackBleedMm: number;
  effectiveFrontBleedMm: number;
  warnings: string[];
}

export interface ImageFitRect {
  rotated90: boolean;
  effectiveImgWidth: number;
  effectiveImgHeight: number;
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  aspectDiffPercent: number;
}

export interface PdfDrawOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  rotateDegrees: number;
}

export interface PrintRecord {
  count: number;
  lastPrintedAt: string;
}

/** Keyed by card id (its filename). */
export type PrintHistory = Record<string, PrintRecord>;

export interface PrinterOption {
  label: string;
  values: string[];
  defaultValue: string | null;
}

/** How close to each edge (mm) a printer can put ink on one paper size. */
export interface PaperMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
  state: string;
  options: Record<string, PrinterOption>;
  /** No-print margins per paper size (the printer's PageSize names); empty when unknown. */
  margins: Record<string, PaperMargins>;
}

export interface InkLevel {
  name: string;
  /** 0–100, or -1 when the printer does not know. */
  level: number;
  color: string | null;
}

export interface PrinterStatus {
  name: string;
  displayName: string;
  state: 'idle' | 'processing' | 'stopped' | 'unknown';
  message: string;
  reasons: string[];
  acceptingJobs: boolean;
  ink: InkLevel[];
}

export type JobState =
  | 'pending'
  | 'pending-held'
  | 'processing'
  | 'processing-stopped'
  | 'canceled'
  | 'aborted'
  | 'completed';

export interface QueueJob {
  id: number;
  name: string;
  state: JobState;
  reasons: string[];
  sheetsCompleted: number | null;
  /** Unix seconds. */
  createdAt: number | null;
  /** When the printer started on it (Unix seconds), if it has. */
  processingAt: number | null;
  /** When it left the printer (Unix seconds), if it has. */
  completedAt: number | null;
}

export interface PrintQueue {
  status: PrinterStatus;
  jobs: QueueJob[];
  watched: QueueJob[];
  /** Watched job IDs that could not be queried due to an IPP error (not confirmed missing). */
  watchErrors?: number[];
}
