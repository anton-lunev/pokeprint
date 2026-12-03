import type { PrinterInfo, PrintSettings } from '@/shared/types';
import { getPaperPreset } from '@/features/sheets/presets';
import { inputSlotLabel, mediaTypeLabel } from './printer';

/** The settings that change with the paper and tray, so a profile remembers them. */
export const PROFILE_KEYS = [
  'paperPresetId',
  'flipEdge',
  'gapMm',
  'scalePercent',
  'frontBleedMm',
  'backBleedMm',
  'backOffsetXMm',
  'backOffsetYMm',
  'printerMediaType',
  'printerQuality',
  'printerInputSlot',
] as const satisfies ReadonlyArray<keyof PrintSettings>;

export type ProfileKey = (typeof PROFILE_KEYS)[number];
type ProfileValues = Pick<PrintSettings, ProfileKey>;

export interface PaperProfile {
  id: string;
  name: string;
  values: ProfileValues;
  /** ISO time of the last save. */
  updatedAt: string;
}

// Sliders and number fields can leave float noise (0.30000000000000004), which is not a real edit.
const TOLERANCE = 0.001;

export function pickProfileValues(settings: PrintSettings): ProfileValues {
  return Object.fromEntries(PROFILE_KEYS.map((key) => [key, settings[key]])) as ProfileValues;
}

/** Whether the current settings differ from what the profile saved. */
export function isProfileModified(profile: Pick<PaperProfile, 'values'>, settings: PrintSettings): boolean {
  return PROFILE_KEYS.some((key) => {
    const saved = profile.values[key];
    const current = settings[key];
    if (typeof saved === 'number' && typeof current === 'number') return Math.abs(saved - current) > TOLERANCE;
    return saved !== current;
  });
}

/** A printer option value worth naming: set, not a "let the printer decide" value, and offered by the printer. */
function meaningful(printer: PrinterInfo | null | undefined, option: string, value: string, skip: string): boolean {
  if (!value || value === skip) return false;
  const offered = printer?.options[option]?.values;
  return !printer || !offered || offered.includes(value);
}

/** A starting name for a new profile, e.g. "4×6 photo paper · rear tray". */
export function suggestProfileName(settings: PrintSettings, printer?: PrinterInfo | null): string {
  // '4"×6" · 2/sheet' → '4×6': the size is what people call the paper by.
  const paper = getPaperPreset(settings.paperPresetId).shortLabel.split(' · ')[0].replaceAll('"', '');
  const first = meaningful(printer, 'MediaType', settings.printerMediaType, 'any')
    ? `${paper} ${mediaTypeLabel(settings.printerMediaType).toLowerCase()}`
    : paper;
  return meaningful(printer, 'InputSlot', settings.printerInputSlot, 'auto')
    ? `${first} · ${inputSlotLabel(settings.printerInputSlot).toLowerCase()}`
    : first;
}
