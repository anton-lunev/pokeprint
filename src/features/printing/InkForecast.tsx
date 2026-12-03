import { AlertTriangleIcon } from 'lucide-react';
import { cn } from '@/shared/utils';
import { useStore } from '@/shared/store';
import { inkShortLabel } from '@/features/printer/queue';
import { queueStore } from '@/features/printer/printQueue.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { batchStore } from './batch.store';
import { coverageStore, inkHistoryStore } from './inkData.store';
import { sheetInkCoverage } from './inkEstimate';
import { estimateInkUse, inkRisks, inkSwatch, sumCoverage } from './ink';

/** Tanks below this are left out of the line; they round to nothing and only add noise. */
const SHOWN_USE = 0.5;

function percent(value: number): string {
  return `${Math.max(1, Math.round(value))}%`;
}

/** "Black(BK)" reads better as "Black (BK)". */
function tankName(name: string): string {
  return name.replace(/\s*\(/, ' (');
}

/** How much ink the next print (fronts, or backs mid-batch) should use, and which tanks may not last. */
export function InkForecast() {
  const { sheets, cardsById, back, settings, queuePrinterName } = useWorkspace();
  const stage = useStore(batchStore, (s) => s.stage);
  const ink = useStore(queueStore, (s) => s.printQueue?.status.ink);
  const coverage = useStore(coverageStore);
  const history = useStore(inkHistoryStore, (h) => (queuePrinterName ? h[queuePrinterName] : undefined));

  if (sheets.length === 0 || !ink || ink.length === 0) return null;
  const side = stage === 'fronts-done' || stage === 'backs-printing' ? 'back' : 'front';
  const total = sumCoverage(
    sheets.map((sheet) => sheetInkCoverage(sheet.cardIds, side, settings, cardsById, back, coverage))
  );
  const uses = estimateInkUse(ink, total, history);
  const shown = uses.filter((u) => u.use >= SHOWN_USE);
  if (shown.length === 0) return null;
  const risks = inkRisks(uses);

  return (
    <div className="pop-y grid gap-1.5 text-[12px]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <span>{side === 'back' ? 'The backs use about:' : 'This print uses about:'}</span>
        {shown.map((u, i) => (
          <span key={u.name} className="inline-flex items-center gap-1 tabular-nums text-foreground">
            {i > 0 && (
              <span aria-hidden className="mr-1 text-muted-foreground">
                ·
              </span>
            )}
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ background: inkSwatch(u.name, u.color) }}
            />
            <span className="sr-only">{tankName(u.name)}</span>
            <span aria-hidden className="text-muted-foreground">
              {inkShortLabel(u.name)}
            </span>
            {percent(u.use)}
          </span>
        ))}
      </p>
      {risks.length > 0 && (
        <ul className="grid gap-1">
          {risks.map((r) => (
            <li
              key={r.name}
              className={cn(
                'flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 leading-snug',
                r.runsOut
                  ? 'border border-destructive/20 bg-destructive/10 text-destructive'
                  : 'border border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              )}
            >
              <AlertTriangleIcon className="mt-px size-3.5 shrink-0" />
              <span>
                {tankName(r.name)} {r.runsOut ? 'may run out' : 'will be nearly empty'}: this print needs about{' '}
                {percent(r.use)}, {Math.max(0, Math.round(r.level))}% left.
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">Rough estimate — it gets better as you print.</p>
    </div>
  );
}
