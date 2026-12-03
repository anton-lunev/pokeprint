import type { CardSizePreset, PaperPreset, PrintSettings } from '@/shared/types';

export const PAPER_PRESETS: PaperPreset[] = [
  {
    id: 'photo-4x6-2up',
    name: '4" × 6" Glossy (2 cards/sheet)',
    shortLabel: '4"×6" · 2/sheet',
    subtitle: 'UINKIT 4"×6" (102×152mm) · 300gsm 0.4mm Double-Sided',
    widthMm: 101.6,
    heightMm: 152.4,
    cols: 1,
    rows: 2,
    frontRotation: 90,
    defaultGapMm: 6,
    recommendedFlipEdge: 'long',
    printerPageSizes: ['4x6', 'na_index-4x6_4x6in', 'Photo4x6', 'w288h432'],
  },
  {
    id: 'photo-4x6-1up',
    name: '4" × 6" Glossy (1 card/sheet)',
    shortLabel: '4"×6" · 1/sheet',
    subtitle: 'UINKIT 4"×6" upright single card · extra wide margins',
    widthMm: 101.6,
    heightMm: 152.4,
    cols: 1,
    rows: 1,
    frontRotation: 0,
    defaultGapMm: 0,
    recommendedFlipEdge: 'long',
    printerPageSizes: ['4x6', 'na_index-4x6_4x6in', 'Photo4x6', 'w288h432'],
  },
  {
    id: 'photo-5x7-2up',
    name: '5" × 7" Photo (2 cards/sheet)',
    shortLabel: '5"×7" · 2/sheet',
    subtitle: '127×177.8mm photo paper · rotated 2-up',
    widthMm: 127.0,
    heightMm: 177.8,
    cols: 1,
    rows: 2,
    frontRotation: 90,
    defaultGapMm: 8,
    recommendedFlipEdge: 'long',
    printerPageSizes: ['5x7', 'na_5x7_5x7in', 'Photo5x7'],
  },
  {
    id: 'letter-9up',
    name: 'US Letter 8.5" × 11" (9 cards/sheet)',
    shortLabel: 'Letter · 9/sheet',
    subtitle: '215.9×279.4mm · 3×3 grid',
    widthMm: 215.9,
    heightMm: 279.4,
    cols: 3,
    rows: 3,
    frontRotation: 0,
    defaultGapMm: 2,
    recommendedFlipEdge: 'long',
    printerPageSizes: ['Letter', 'na_letter_8.5x11in'],
  },
  {
    id: 'a4-9up',
    name: 'A4 210 × 297 mm (9 cards/sheet)',
    shortLabel: 'A4 · 9/sheet',
    subtitle: '210×297mm · 3×3 grid',
    widthMm: 210.0,
    heightMm: 297.0,
    cols: 3,
    rows: 3,
    frontRotation: 0,
    defaultGapMm: 4,
    recommendedFlipEdge: 'long',
    printerPageSizes: ['A4', 'iso_a4_210x297mm'],
  },
];

export const CARD_SIZE_PRESETS: CardSizePreset[] = [
  {
    id: 'pokemon-official',
    name: 'Pokémon TCG Real Size (63 × 88 mm)',
    subtitle: 'Actual physical cut size · 2.48" × 3.46" · 3.0mm corners',
    widthMm: 63.0,
    heightMm: 88.0,
    cornerRadiusMm: 3.0,
  },
  {
    id: 'poker-standard',
    name: 'Nominal Poker / Imperial (63.5 × 88.9 mm)',
    subtitle: '2.5" × 3.5" nominal size · 3.18mm corners',
    widthMm: 63.5,
    heightMm: 88.9,
    cornerRadiusMm: 3.175,
  },
  {
    id: 'custom',
    name: 'Custom Size (mm)',
    subtitle: 'Enter exact width and height in millimeters',
    widthMm: 63.0,
    heightMm: 88.0,
    cornerRadiusMm: 3.0,
  },
];

export const DEFAULT_SETTINGS: PrintSettings = {
  paperPresetId: 'photo-4x6-2up',
  cardSizePresetId: 'pokemon-official',
  cardWidthMm: 63.0,
  cardHeightMm: 88.0,
  gapMm: 6.0,
  scalePercent: 100,
  flipEdge: 'long',
  imageFitMode: 'stretch',
  autoRotateLandscape: true,
  backBleedMm: 2.0,
  frontBleedMm: 0.0,
  backOffsetXMm: 0.0,
  backOffsetYMm: 0.0,
  cropMarks: 'corners',
  cropMarksOnBack: false,
  fillAllBackSlots: true,
  roundCornerGuides: false,
  showSheetFooter: true,
  directPrint: true,
  printerName: '',
  printerMediaType: 'photographic',
  printerQuality: 'High',
  printerInputSlot: 'rear',
  openQueueOnPrint: true,
};

/** Resets only layout and alignment fields, preserving the user's printer configuration. */
export function resetLayoutSettings(current: PrintSettings): PrintSettings {
  return {
    ...DEFAULT_SETTINGS,
    directPrint: current.directPrint,
    printerName: current.printerName,
    printerMediaType: current.printerMediaType,
    printerQuality: current.printerQuality,
    printerInputSlot: current.printerInputSlot,
    openQueueOnPrint: current.openQueueOnPrint,
  };
}

export function getPaperPreset(id: string): PaperPreset {
  return PAPER_PRESETS.find((p) => p.id === id) ?? PAPER_PRESETS[0];
}

export function getCardSizePreset(id: string): CardSizePreset {
  return CARD_SIZE_PRESETS.find((c) => c.id === id) ?? CARD_SIZE_PRESETS[0];
}
