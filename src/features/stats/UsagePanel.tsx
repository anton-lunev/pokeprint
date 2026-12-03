import { useState, type ReactNode } from 'react';
import { BarChart3Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { plural } from '@/shared/format';
import { useStore } from '@/shared/store';
import { cn } from '@/shared/utils';
import { inkShortLabel } from '@/features/printer/queue';
import { queueStore } from '@/features/printer/printQueue.store';
import { inkSwatch } from '@/features/printing/ink';
import { clearUsage, usageStore } from './usage.store';
import { formatDuration, summarizeUsage, type WeekUsage } from './usage';

const number = new Intl.NumberFormat();

function weekLabel(start: number): string {
  return new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="grid min-w-0 gap-0.5 rounded-xl bg-muted/60 px-2.5 py-2">
      <span className="truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="truncate text-[17px] leading-tight font-semibold">{value}</span>
      <span className="truncate text-[11px] text-muted-foreground">{sub}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-[12px] font-medium text-muted-foreground">{children}</h3>;
}

/** Single series, so no legend: the title names it. The current week is emphasised, the rest stay grey. */
function WeeksChart({ weeks }: { weeks: WeekUsage[] }) {
  const sheetCounts = weeks.map((w) => w.sheets);
  const max = Math.max(...sheetCounts);
  const peak = sheetCounts.lastIndexOf(max);
  const current = weeks.length - 1;
  return (
    <div className="grid gap-1.5">
      <SectionTitle>Sheets per week</SectionTitle>
      <ul aria-label="Sheets printed per week, last 8 weeks" className="grid h-24 grid-cols-8 gap-1 border-b">
        {weeks.map((week, i) => {
          const label = `Week of ${weekLabel(week.start)}: ${plural(week.sheets, 'sheet')}`;
          // Values only on the current week and the busiest one; the tooltip carries the rest.
          const showValue = week.sheets > 0 && (i === current || i === peak);
          return (
            <Tooltip key={week.start}>
              <TooltipTrigger
                render={
                  <li
                    tabIndex={0}
                    aria-label={label}
                    className="group/bar flex h-full flex-col items-center justify-end rounded-t-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                }
              >
                {showValue && (
                  <span aria-hidden className="mb-0.5 text-[10px] leading-none tabular-nums text-muted-foreground">
                    {week.sheets}
                  </span>
                )}
                {/* Height leaves room above the tallest bar for its value. */}
                <span
                  aria-hidden
                  className={cn(
                    'w-full max-w-6 rounded-t-[4px] transition-opacity group-hover/bar:opacity-80',
                    week.sheets === 0 && 'hidden'
                  )}
                  style={{
                    height: max > 0 ? `${(week.sheets / max) * 80}%` : 0,
                    background: i === current ? 'var(--chart-1)' : 'var(--chart-2)',
                  }}
                />
              </TooltipTrigger>
              <TooltipContent>
                <span className="font-semibold tabular-nums">{plural(week.sheets, 'sheet')}</span>
                <span className="text-background/70">week of {weekLabel(week.start)}</span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </ul>
      <div aria-hidden className="grid grid-cols-8 gap-1 text-center text-[10px] text-muted-foreground">
        {weeks.map((week, i) => (
          // Every other week, ending on this one, so the dates never touch.
          <span key={week.start} className={cn('truncate', (current - i) % 2 === 1 && 'invisible')}>
            {i === current ? 'Now' : weekLabel(week.start)}
          </span>
        ))}
      </div>
    </div>
  );
}

function formatTankUse(use: number): string {
  if (use >= 100) return `${(use / 100).toFixed(1)} tanks`;
  if (use < 1) return '<1% of a tank';
  return `${Math.round(use)}% of a tank`;
}

function Meter({ value, color }: { value: number; color: string }) {
  return (
    <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
      <span
        className="block h-full rounded-full"
        style={{ width: `${Math.min(100, Math.max(2, value * 100))}%`, background: color }}
      />
    </span>
  );
}

function ClearStats() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        className="justify-self-start rounded-lg text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        Clear stats…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid w-[min(92vw,360px)] gap-3 rounded-2xl bg-card p-5 shadow-xl ring-1 ring-border">
          <DialogTitle className="text-[15px] font-medium">Clear print stats?</DialogTitle>
          <DialogDescription className="text-[13px] text-muted-foreground">
            This removes the sheet, card, time and ink totals. What the app learned about your ink stays.
          </DialogDescription>
          <div className="mt-2 flex justify-end gap-2">
            <DialogClose render={<Button variant="outline" size="sm" className="rounded-lg" />}>Cancel</DialogClose>
            <Button
              variant="destructive"
              size="sm"
              className="rounded-lg"
              onClick={() => {
                setOpen(false);
                clearUsage();
              }}
            >
              Clear stats
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What this computer has printed: totals, the last 30 days, weekly sheets, paper and estimated ink. */
export function UsagePanel() {
  const entries = useStore(usageStore);
  const printerInk = useStore(queueStore, (s) => s.printQueue?.status.ink);
  // Mount time, pushed forward by any newer run, so a panel left open still counts new prints.
  const [mountedAt] = useState(() => Date.now());

  if (entries.length === 0) {
    return (
      <div className="grid justify-items-center gap-1.5 rounded-2xl border border-dashed px-4 py-8 text-center">
        <BarChart3Icon className="size-5 text-muted-foreground" />
        <p className="text-[13px] font-medium">Nothing printed yet</p>
        <p className="text-[12px] text-muted-foreground">Sheets, cards, time and ink show up here after a print.</p>
      </div>
    );
  }

  const now = Math.max(mountedAt, entries.at(-1)!.at);
  const { total, last30Days, byPaper, msPerSide, weeks } = summarizeUsage(entries, now);
  const paperMax = Math.max(...byPaper.map((p) => p.sheets));
  // The printer's own tank order when it is known; tanks only in the history follow.
  const tankOrder = printerInk?.map((t) => t.name) ?? [];
  const tankRank = (name: string) => {
    const index = tankOrder.indexOf(name);
    return index === -1 ? tankOrder.length : index;
  };
  const tanks = Object.entries(total.ink)
    .filter(([, use]) => use >= 0.05)
    .sort(([a], [b]) => tankRank(a) - tankRank(b))
    .map(([name, use]) => ({
      name,
      use,
      color: inkSwatch(name, printerInk?.find((t) => t.name === name)?.color ?? null),
    }));

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Sheets" value={number.format(total.sheets)} sub={`30 days: ${number.format(last30Days.sheets)}`} />
        <Tile
          label="Printed sides"
          value={number.format(total.sides)}
          sub={`30 days: ${number.format(last30Days.sides)}`}
        />
        <Tile label="Cards" value={number.format(total.cards)} sub={`30 days: ${number.format(last30Days.cards)}`} />
        <Tile
          label="Printing time"
          value={formatDuration(total.ms)}
          sub={`30 days: ${formatDuration(last30Days.ms)}`}
        />
      </div>
      {msPerSide !== null && (
        <p className="-mt-3 text-[12px] text-muted-foreground">
          About <span className="font-medium text-foreground">{formatDuration(msPerSide)}</span> per side
        </p>
      )}

      <WeeksChart weeks={weeks} />

      <div className="grid gap-2">
        <SectionTitle>By paper</SectionTitle>
        <ul className="grid gap-2">
          {byPaper.map((p) => (
            <li key={p.paperPresetId} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="truncate">{p.label}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{plural(p.sheets, 'sheet')}</span>
              </div>
              <Meter value={paperMax > 0 ? p.sheets / paperMax : 0} color="var(--chart-2)" />
            </li>
          ))}
        </ul>
      </div>

      {tanks.length > 0 && (
        <div className="grid gap-2">
          <SectionTitle>Estimated ink used</SectionTitle>
          <ul className="grid gap-1.5">
            {tanks.map((t) => (
              <li key={t.name} className="grid grid-cols-[44px_1fr_auto] items-center gap-2 text-[12px]">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: t.color }} />
                  <span aria-hidden>{inkShortLabel(t.name)}</span>
                  <span className="sr-only">{t.name}</span>
                </span>
                <Meter value={t.use / 100} color={t.color} />
                <span className="text-right tabular-nums">{formatTankUse(t.use)}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">Rough estimate from the printed images.</p>
        </div>
      )}

      <ClearStats />
    </div>
  );
}
