import { PAPER_PRESETS } from '@/features/sheets/presets';
import type { UsageEntry } from './usage.store';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKS_SHOWN = 8;

export interface UsageTotals {
  runs: number;
  sheets: number;
  sides: number;
  cards: number;
  /** Time spent printing (ms). */
  ms: number;
  /** Estimated percent of each tank used, by tank name, in the order tanks were first seen. */
  ink: Record<string, number>;
}

export interface PaperUsage {
  paperPresetId: string;
  label: string;
  sheets: number;
  cards: number;
}

export interface WeekUsage {
  /** Monday 00:00 local time (ms). */
  start: number;
  sheets: number;
}

export interface UsageSummary {
  total: UsageTotals;
  last30Days: UsageTotals;
  /** Most used paper first. */
  byPaper: PaperUsage[];
  /** Average printing time per side (ms), or null before any timed side. */
  msPerSide: number | null;
  /** The last 8 weeks, oldest first; the last one is the current week. */
  weeks: WeekUsage[];
}

function stockUsed(entry: UsageEntry): number {
  return entry.physicalSheets ?? (entry.mode === 'backs' ? 0 : entry.sheets);
}

export function totals(entries: readonly UsageEntry[]): UsageTotals {
  const ink: Record<string, number> = {};
  let sheets = 0;
  let sides = 0;
  let cards = 0;
  let ms = 0;
  for (const e of entries) {
    sheets += stockUsed(e);
    sides += e.sheets;
    cards += e.cards;
    ms += Math.max(0, e.ms);
    for (const [name, use] of Object.entries(e.ink)) ink[name] = (ink[name] ?? 0) + use;
  }
  return { runs: entries.length, sheets, sides, cards, ms, ink };
}

/** Monday 00:00 local time of the week `time` falls in. */
export function weekStart(time: number): number {
  const d = new Date(time);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function paperLabel(id: string): string {
  // Not getPaperPreset: it falls back to the first preset, which would mislabel a removed one.
  return PAPER_PRESETS.find((p) => p.id === id)?.shortLabel ?? id;
}

export function byPaper(entries: readonly UsageEntry[]): PaperUsage[] {
  const map = new Map<string, PaperUsage>();
  for (const e of entries) {
    const row = map.get(e.paperPresetId) ?? {
      paperPresetId: e.paperPresetId,
      label: paperLabel(e.paperPresetId),
      sheets: 0,
      cards: 0,
    };
    map.set(e.paperPresetId, { ...row, sheets: row.sheets + stockUsed(e), cards: row.cards + e.cards });
  }
  return [...map.values()].sort((a, b) => b.sheets - a.sheets);
}

export function sheetsPerWeek(entries: readonly UsageEntry[], now: number, weeks = WEEKS_SHOWN): WeekUsage[] {
  const current = new Date(weekStart(now));
  // Built with calendar dates rather than 7-day steps, so daylight-saving weeks still start at midnight.
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const d = new Date(current);
    d.setDate(d.getDate() - 7 * (weeks - 1 - i));
    return { start: d.getTime(), sheets: 0 };
  });
  for (const e of entries) {
    const bucket = buckets.find((b) => b.start === weekStart(e.at));
    if (bucket) bucket.sheets += stockUsed(e);
  }
  return buckets;
}

export function summarizeUsage(entries: readonly UsageEntry[], now: number): UsageSummary {
  const total = totals(entries);
  // Only runs that recorded a time count towards the average, so untimed runs do not drag it down.
  const timed = entries.filter((e) => e.ms > 0);
  const timedSides = timed.reduce((sum, e) => sum + (e.timedSides ?? e.sheets), 0);
  return {
    total,
    last30Days: totals(entries.filter((e) => e.at > now - 30 * DAY_MS)),
    byPaper: byPaper(entries),
    msPerSide: timedSides > 0 ? timed.reduce((sum, e) => sum + e.ms, 0) / timedSides : null,
    weeks: sheetsPerWeek(entries, now),
  };
}

/** "45 s", "1 min 20 s", "12 min", "3 h 5 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  // Seconds still matter for short spans like the time per sheet.
  if (seconds < 600) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return s === 0 ? `${m} min` : `${m} min ${s} s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
