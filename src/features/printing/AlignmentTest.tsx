import { useId, useState, type ReactNode } from 'react';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  FlipHorizontal2Icon,
  FlipVertical2Icon,
  Loader2Icon,
  RulerIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/shared/utils';
import { useStore } from '@/shared/store';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { settingsStore, updateSettings } from '@/features/workspace/workspace.store';
import { MEASURE_LINE_MM, backEdges, correctedBackOffsets, type Measurements, type SheetEdge } from './alignment';
import { outputStore, printTestSide } from './output.store';

type Field = keyof Measurements;

const FIELDS: Array<{ key: Field; label: string }> = [
  { key: 'frontA', label: 'Front A' },
  { key: 'backA', label: 'Back A' },
  { key: 'frontB', label: 'Front B' },
  { key: 'backB', label: 'Back B' },
];

const EMPTY: Record<Field, string> = { frontA: '', backA: '', frontB: '', backB: '' };

// Same limits as the Back shift fields in Setup.
const MAX_SHIFT_MM = 10;
// A reading this far from the printed distance almost certainly came from the wrong edge.
const WRONG_EDGE_MM = 8;
// Beyond this a printer is unlikely to be off; worth a second look before applying.
const BIG_SHIFT_MM = 3;

function parseMeasurements(values: Record<Field, string>): Measurements | null {
  const out = {} as Measurements;
  for (const { key } of FIELDS) {
    const raw = values[key].trim();
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < 0) return null;
    out[key] = n;
  }
  return out;
}

/** "0.4", "−0.25": tenths unless the value needs hundredths, with a real minus sign. */
function formatShift(mm: number): string {
  const r = Math.round(mm * 100) / 100 || 0;
  const tenths = Math.abs(r * 10 - Math.round(r * 10)) < 1e-9;
  return r.toFixed(tenths ? 1 : 2).replace('-', '−');
}

const clampShift = (mm: number) => Math.max(-MAX_SHIFT_MM, Math.min(MAX_SHIFT_MM, mm));

function measurementWarning(measured: Measurements | null, maxDelta: number | null): string | null {
  if (measured && Object.values(measured).some((v) => Math.abs(v - MEASURE_LINE_MM) > WRONG_EDGE_MM)) {
    return `Each reading should be close to ${MEASURE_LINE_MM} mm. Check you measured from the marked edges.`;
  }
  if (maxDelta !== null && maxDelta > BIG_SHIFT_MM) {
    return 'That is a big shift. Check the readings before applying.';
  }
  return null;
}

function TestSideButton({ side, busy }: { side: 'front' | 'back'; busy: string | null }) {
  return (
    <Button
      variant="outline"
      size="xs"
      className="w-fit rounded-lg"
      onClick={() => printTestSide(side)}
      disabled={busy !== null}
    >
      {busy === `cal-${side}` && <Loader2Icon className="size-3 animate-spin" />}
      {`Print test ${side}`}
    </Button>
  );
}

function StepRow({ n, children }: { n: number; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="mt-px grid size-4.5 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground tabular-nums">
        {n}
      </span>
      <div className="grid min-w-0 flex-1 gap-2">{children}</div>
    </div>
  );
}

/** One side of the test sheet: the marked edges (thick) and the distance to measure to each line. */
function SheetSketch({ caption, edgeA, edgeB }: { caption: string; edgeA: SheetEdge; edgeB: SheetEdge }) {
  // useId output can hold characters that are not valid in url(#…).
  const markerId = `arrow${useId().replace(/[^\w-]/g, '')}`;
  const w = 34;
  const h = 48;
  const d = 10;
  const edgeX = edgeA === 'right' ? w : 0;
  const edgeY = edgeB === 'bottom' ? h : 0;
  const lineX = edgeA === 'right' ? w - d : d;
  const lineY = edgeB === 'bottom' ? h - d : d;
  // Dimension arrows sit past the other line so the two never cross.
  const arrowY = edgeB === 'bottom' ? h * 0.35 : h * 0.65;
  const arrowX = edgeA === 'right' ? w * 0.35 : w * 0.65;
  const marker = `url(#${markerId})`;

  return (
    <figure className="grid justify-items-center gap-1">
      <svg viewBox={`-3 -3 ${w + 6} ${h + 6}`} className="h-24 w-auto" aria-hidden="true">
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="4"
            markerHeight="4"
            orient="auto-start-reverse"
          >
            <path d="M0 0 L6 3 L0 6 Z" className="fill-primary" />
          </marker>
        </defs>
        <rect x={0} y={0} width={w} height={h} rx={1.5} className="fill-background stroke-border" strokeWidth={1} />
        <line x1={edgeX} y1={0} x2={edgeX} y2={h} className="stroke-primary" strokeWidth={2.5} />
        <line x1={0} y1={edgeY} x2={w} y2={edgeY} className="stroke-primary" strokeWidth={2.5} />
        <line x1={lineX} y1={3} x2={lineX} y2={h - 3} className="stroke-foreground" strokeWidth={0.8} />
        <line x1={3} y1={lineY} x2={w - 3} y2={lineY} className="stroke-foreground" strokeWidth={0.8} />
        <line
          x1={edgeX}
          y1={arrowY}
          x2={lineX}
          y2={arrowY}
          className="stroke-primary"
          strokeWidth={0.8}
          markerStart={marker}
          markerEnd={marker}
        />
        <line
          x1={arrowX}
          y1={edgeY}
          x2={arrowX}
          y2={lineY}
          className="stroke-primary"
          strokeWidth={0.8}
          markerStart={marker}
          markerEnd={marker}
        />
        <text
          x={(edgeX + lineX) / 2}
          y={arrowY - 2}
          textAnchor="middle"
          className="fill-foreground text-[7px] font-semibold"
        >
          A
        </text>
        <text x={arrowX + 2} y={(edgeY + lineY) / 2 + 2.5} className="fill-foreground text-[7px] font-semibold">
          B
        </text>
      </svg>
      <figcaption className="text-[11px] text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

/** Ruler-based back alignment: works on opaque card stock, where holding the sheet to a light does not. */
export function AlignmentTest() {
  const { flipEdge, backOffsetXMm, backOffsetYMm } = useStore(settingsStore);
  const { busy } = useStore(outputStore);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(EMPTY);
  const idPrefix = useId();

  const current = { x: backOffsetXMm, y: backOffsetYMm };
  const measured = parseMeasurements(values);
  const corrected = measured ? correctedBackOffsets(current, flipEdge, measured) : null;
  const next = corrected ? { x: clampShift(corrected.x), y: clampShift(corrected.y) } : null;
  const maxDelta = next ? Math.max(Math.abs(next.x - current.x), Math.abs(next.y - current.y)) : null;
  // Rounding alone can nudge a 0.25 shift to 0.3; that is not a real correction.
  const unchanged = maxDelta !== null && maxDelta < 0.05;
  const warning = measurementWarning(measured, maxDelta);
  const back = backEdges(flipEdge);

  const apply = () => {
    if (!next) return;
    updateSettings({ backOffsetXMm: next.x, backOffsetYMm: next.y });
    // The old readings were taken at the old shift, so they no longer apply.
    setValues(EMPTY);
    toast.success('Back shift saved', { description: 'Print the test again to check it.' });
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex items-center justify-between gap-2">
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-foreground/85 transition-colors hover:text-foreground"
            />
          }
        >
          <RulerIcon className="size-3.5 text-muted-foreground" />
          Alignment test
          <ChevronDownIcon
            className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="mt-3 grid gap-3.5 rounded-2xl border bg-card p-3">
        <p className="text-[12px] leading-snug text-muted-foreground">
          Uses one sheet of the paper you print on. You measure with a ruler, so it works on thick card stock too.
        </p>

        <StepRow n={1}>
          <TestSideButton side="front" busy={busy} />
        </StepRow>

        <StepRow n={2}>
          <p className="text-[12px] leading-snug text-muted-foreground">
            Turn the sheet over{' '}
            <span className="font-medium text-foreground">
              {flipEdge === 'long' ? 'sideways like a book' : 'end over end'}
            </span>
            {flipEdge === 'long' ? ', same edge going in first.' : ', so the other edge goes in first.'}
          </p>
          <TestSideButton side="back" busy={busy} />
        </StepRow>

        <StepRow n={3}>
          <p className="text-[12px] leading-snug text-muted-foreground">
            On each side, measure in mm from the marked edge (Edge A, Edge B) to its line. They should be about{' '}
            {MEASURE_LINE_MM} mm.
          </p>
          <div className="flex items-center justify-center gap-2 rounded-xl bg-muted/50 py-2">
            <SheetSketch caption="Front" edgeA="left" edgeB="top" />
            {flipEdge === 'long' ? (
              <FlipHorizontal2Icon className="size-4 text-muted-foreground" />
            ) : (
              <FlipVertical2Icon className="size-4 text-muted-foreground" />
            )}
            <SheetSketch caption="Back" edgeA={back.edgeA} edgeB={back.edgeB} />
          </div>

          <div className="grid grid-cols-2 gap-2">
            {FIELDS.map(({ key, label }) => (
              <div key={key} className="grid gap-1">
                <Label htmlFor={`${idPrefix}-${key}`} className="text-[12px] font-normal text-muted-foreground">
                  {label}
                </Label>
                <div className="relative">
                  <Input
                    id={`${idPrefix}-${key}`}
                    type="number"
                    inputMode="decimal"
                    step={0.1}
                    min={0}
                    placeholder={MEASURE_LINE_MM.toFixed(1)}
                    className="h-8 rounded-lg bg-background pr-8 text-[13px] tabular-nums"
                    value={values[key]}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setValues((prev) => ({ ...prev, [key]: raw }));
                    }}
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[11px] text-muted-foreground">
                    mm
                  </span>
                </div>
              </div>
            ))}
          </div>

          {next && (
            <p className="text-[12px] text-foreground tabular-nums">
              Back shift: X {formatShift(current.x)} → {formatShift(next.x)} mm, Y {formatShift(current.y)} →{' '}
              {formatShift(next.y)} mm
              {unchanged && <span className="text-muted-foreground"> · already lined up</span>}
            </p>
          )}

          {warning && (
            <p className="flex items-start gap-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-400">
              <AlertTriangleIcon className="mt-px size-3 shrink-0" />
              {warning}
            </p>
          )}

          <Button size="xs" className="w-fit rounded-full px-3" disabled={!next || unchanged} onClick={apply}>
            Apply back shift
          </Button>
        </StepRow>

        <p className="border-t pt-2.5 text-[11px] leading-snug text-muted-foreground">
          Thin paper? Hold the test sheet to a light, magenta side facing you. Magenta right of black: lower{' '}
          <span className="font-medium text-foreground">Back shift X</span> in Setup. Below: lower{' '}
          <span className="font-medium text-foreground">Y</span>.
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
