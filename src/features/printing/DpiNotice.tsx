import { AlertTriangleIcon, ChevronRightIcon } from 'lucide-react';
import { cardDpi, isLowDpi, recommendedPixels } from '@/features/library/cardDpi';
import { useWorkspace } from '@/features/workspace/workspace';
import { plural } from '@/shared/format';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/** Warns when cards on the sheets are too low-res to print crisply. Renders nothing when all are fine. */
export function DpiNotice() {
  const { liveQueue, cardsById, back, settings, geometry } = useWorkspace();
  const { effCardWidthMm, effCardHeightMm } = geometry;

  const cards = liveQueue.filter((entry) => entry.quantity > 0).map((entry) => cardsById[entry.cardId]);
  if (cards.length > 0 && back) cards.push(back);
  const low = cards
    .flatMap((card) => {
      if (!card) return [];
      const { dpi, rating } = cardDpi(card, effCardWidthMm, effCardHeightMm, settings);
      return dpi !== null && isLowDpi(rating) ? [{ card, dpi }] : [];
    })
    .sort((a, b) => a.dpi - b.dpi);

  if (low.length === 0) return null;
  const target = recommendedPixels(effCardWidthMm, effCardHeightMm);

  return (
    <Collapsible className="pop-y rounded-xl border border-amber-500/25 bg-amber-500/10 text-[12px] leading-snug text-amber-800 dark:text-amber-300">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50">
        <AlertTriangleIcon className="size-3.5 shrink-0" />
        <span className="flex-1">{plural(low.length, 'image')} may print blurry</span>
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform duration-150 group-data-panel-open:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-150 ease-out data-ending-style:h-0 data-starting-style:h-0">
        <div className="grid gap-2 px-3 pb-2.5 pl-8.5">
          <ul className="grid gap-0.5">
            {low.map(({ card, dpi }) => (
              <li key={card.id} className="flex gap-1.5">
                <span className="min-w-0 truncate" title={card.displayName}>
                  {card.displayName}
                </span>
                <span className="shrink-0 tabular-nums opacity-80">· {dpi} dpi</span>
              </li>
            ))}
          </ul>
          <p className="opacity-80">
            Use a larger image, ideally {target.width} × {target.height} px or more (about 300 dpi).
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
