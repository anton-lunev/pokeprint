import { Fragment } from 'react';
import { ArrowLeftRightIcon, ArrowUpDownIcon, ChevronDownIcon, LayoutGridIcon, PlusIcon } from 'lucide-react';
import type { CardAsset, SheetPlan } from '@/shared/types';
import { formatMm, plural } from '@/shared/format';
import { useStore } from '@/shared/store';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { floatingScroll } from '@/shared/floatingBars';
import { historyStore } from '@/features/history/history.store';
import { getWorkspace, useWorkspace } from '@/features/workspace/workspace';
import { addCard, addMany, removeCard } from '@/features/workspace/workspace.store';
import { SheetPreview } from './SheetPreview';
import { PrintableAreaNotice } from './PrintableAreaNotice';
import { checkPrintableArea, targetMargins } from './printableArea';
import { TIGHT_MARGIN_WARNING } from './printLayout';

/** Menu for filling a sheet's empty slots: duplicate the last card, or add an unselected one. */
function EmptySlotMenu({ emptySlots }: { emptySlots: number }) {
  const { cards, sheets, cardsById, quantities } = useWorkspace();
  const history = useStore(historyStore);
  const lastId = sheets.at(-1)?.cardIds.at(-1);
  const lastCard = lastId !== undefined ? cardsById[lastId] : null;
  const unselected = cards.filter((c) => !quantities[c.id]);
  const unprinted = unselected.filter((c) => !history[c.id]);
  const printed = unselected.filter((c) => history[c.id]);
  const sections = [
    { label: 'Unprinted', items: unprinted },
    { label: 'Printed', items: printed },
  ].filter((section) => section.items.length > 0);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-amber-600 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400"
        title="Click to fill empty slot"
      >
        <span>{plural(emptySlots, 'empty slot')}</span>
        <ChevronDownIcon className="size-3 opacity-75" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-64 w-56 overflow-y-auto">
        {lastCard && (
          <DropdownMenuItem onClick={() => addCard(lastCard.id)}>
            <PlusIcon className="size-3.5" />
            <span className="truncate">Duplicate {lastCard.displayName}</span>
          </DropdownMenuItem>
        )}
        {sections.map(({ label, items }, index) => (
          <Fragment key={label}>
            {(lastCard || index > 0) && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">{label}</DropdownMenuLabel>
              {items.slice(0, 10).map((c) => (
                <DropdownMenuItem key={c.id} onClick={() => addCard(c.id)}>
                  <span className="truncate">{c.displayName}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One sheet: its header (empty slots, flip direction) and the front and back previews side by side. */
function SheetRow({ sheet, onInspect }: { sheet: SheetPlan; onInspect: (card: CardAsset) => void }) {
  const { sheets, slotsPerSheet, settings, cardsById, back, directTarget } = useWorkspace();
  const margins = targetMargins(directTarget) ?? undefined;
  const emptySlots = Math.max(0, slotsPerSheet - sheet.cardIds.length);
  const backLabel = emptySlots > 0 && settings.fillAllBackSlots && back ? 'Back · all slots filled' : 'Back';

  return (
    <div className="grid gap-3">
      <div className="flex min-h-6 items-center justify-between gap-2 text-[12px] text-muted-foreground">
        <div className="canvas-chip flex min-w-0 items-center gap-2" data-flip="whole">
          <span className="shrink-0 font-medium text-foreground">
            Sheet {sheet.sheetIndex + 1}
            <span className="font-normal text-muted-foreground"> of {sheets.length}</span>
          </span>
          {emptySlots > 0 && <EmptySlotMenu emptySlots={emptySlots} />}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 text-[11px]">
          {settings.flipEdge === 'long' ? (
            <>
              <ArrowLeftRightIcon className="size-3" />
              Flip sideways
            </>
          ) : (
            <>
              <ArrowUpDownIcon className="size-3" />
              Flip end over end
            </>
          )}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 @md:gap-5">
        {(['front', 'back'] as const).map((side) => (
          <figure key={side} className="grid gap-2">
            <div className="rounded-[8px] shadow-[0_2px_6px_rgba(0,0,0,0.06),0_14px_28px_-10px_rgba(0,0,0,0.14)] dark:shadow-[0_4px_24px_rgba(0,0,0,0.5)]">
              <SheetPreview
                side={side}
                sheetIndex={sheet.sheetIndex}
                totalSheets={sheets.length}
                cardIds={sheet.cardIds}
                settings={settings}
                cardsById={cardsById}
                backAsset={back}
                onRemoveCard={removeCard}
                onInspectCard={onInspect}
                margins={margins}
              />
            </div>
            <figcaption className="canvas-chip text-center text-[12px] text-muted-foreground">
              {side === 'front' ? 'Front' : backLabel}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

/** One quiet line at the foot of the canvas: what is laid out, and a warning when the margins are tight. */
function WorkspaceSummary() {
  const { sheets, cardCount, paperLabel, back, geometry, settings, directTarget } = useWorkspace();
  if (sheets.length === 0) return null;

  // The printer's real margins beat the generic 3 mm rule of thumb whenever we know them.
  const margins = targetMargins(directTarget);
  const tightMargins = margins
    ? checkPrintableArea(settings, margins, sheets, back ? 'duplex' : 'fronts').problems.length > 0
    : geometry.marginXMm < 3 || geometry.marginYMm < 3;

  return (
    <p
      className="canvas-pill absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 px-3 py-1 text-[12px] whitespace-nowrap text-muted-foreground tabular-nums"
      data-flip="whole"
      title={`Margins ${formatMm(geometry.marginXMm)} × ${formatMm(geometry.marginYMm)} mm`}
    >
      <span className="font-medium text-foreground">{plural(cardCount, 'card')}</span>
      <span aria-hidden="true">·</span>
      <span>
        {plural(sheets.length, 'sheet')} of {paperLabel}
      </span>
      <span className="hidden @sm:contents">
        <span aria-hidden="true">·</span>
        <span>
          {formatMm(geometry.effCardWidthMm)}×{formatMm(geometry.effCardHeightMm)} mm
        </span>
      </span>
      {tightMargins && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-amber-700 dark:text-amber-400">
            margins {formatMm(geometry.marginXMm)}×{formatMm(geometry.marginYMm)} mm
          </span>
        </>
      )}
    </p>
  );
}

/**
 * Nothing laid out yet: no card, just the mascot on the painting with a caption and quick-select
 * buttons under it.
 */
function EmptySheetsState({ onOpenCards }: { onOpenCards?: () => void }) {
  const { cards } = useWorkspace();
  const history = useStore(historyStore);
  const unprinted = cards.filter((c) => !history[c.id]);
  // Where to pick cards, and a shortcut that takes the ones not printed yet.
  const emptyHint = onOpenCards
    ? 'Pick cards to preview them at their exact real size.'
    : 'Pick cards on the left to preview them at their exact real size.';
  const selectSuggested = () => addMany((unprinted.length > 0 ? unprinted : cards).map((c) => c.id));
  const suggestedLabel =
    unprinted.length > 0 ? `Select ${plural(unprinted.length, 'new card')}` : `Select all ${cards.length} cards`;

  return (
    <div className="sheets-empty mx-auto flex flex-col items-center gap-4 text-center">
      {/* The window's one mascot comes down from the title bar to sit here (see FloatingMascot). */}
      <div className="mascot-home" data-flip="fixed" aria-hidden="true" />
      <div className="canvas-plate max-w-xs text-center" data-flip="whole">
        <p className="text-[14px] font-medium">No sheets laid out yet</p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">{emptyHint}</p>
      </div>
      {cards.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {onOpenCards && (
            <Button variant="outline" size="sm" className="rounded-full px-4 text-[13px]" onClick={onOpenCards}>
              <LayoutGridIcon className="size-3.5" />
              Choose cards
            </Button>
          )}
          <Button size="sm" className="rounded-full px-4 text-[13px] font-medium" onClick={selectSuggested}>
            <PlusIcon className="size-3.5" />
            {suggestedLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

interface SheetsWorkspaceProps {
  onInspect: (card: CardAsset, list: CardAsset[]) => void;
  /** Opens the card list when it isn't docked beside the canvas (narrow windows). */
  onOpenCards?: () => void;
}

/** The centre view: summary figures and a real-size preview of every sheet. */
export function SheetsWorkspace({ onInspect, onOpenCards }: SheetsWorkspaceProps) {
  const { sheets, geometry, directTarget } = useWorkspace();
  // Drop the generic 3 mm warning whenever PrintableAreaNotice can check the printer's real margins.
  const warnings = targetMargins(directTarget)
    ? geometry.warnings.filter((w) => !w.startsWith(TIGHT_MARGIN_WARNING))
    : geometry.warnings;
  // Read at click time, so this handler (and with it every sheet preview) stays stable as the selection changes.
  const inspectFromSheet = (card: CardAsset) => {
    const { selectedCards, cards: all } = getWorkspace();
    onInspect(card, selectedCards.length > 0 ? selectedCards : all);
  };

  return (
    <>
      <WorkspaceSummary />

      <ScrollArea className="min-h-0 flex-1" {...floatingScroll}>
        <div className="canvas-scroll mx-auto grid w-full max-w-2xl gap-6 p-4 pt-[calc(var(--bar-top,0px)+1.5rem)] @md:p-6 @md:pt-[calc(var(--bar-top,0px)+1.5rem)]">
          <PrintableAreaNotice />
          {warnings.map((warning) => (
            <Alert key={warning} variant="destructive" className="rounded-2xl bg-card">
              <AlertDescription className="text-[12px]">{warning}</AlertDescription>
            </Alert>
          ))}

          {sheets.length === 0 ? (
            <EmptySheetsState onOpenCards={onOpenCards} />
          ) : (
            sheets.map((sheet) => <SheetRow key={sheet.sheetIndex} sheet={sheet} onInspect={inspectFromSheet} />)
          )}
        </div>
      </ScrollArea>
    </>
  );
}
