import { memo } from 'react';
import {
  AlertTriangleIcon,
  CheckIcon,
  FolderOpenIcon,
  MinusIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RotateCcwIcon,
  SparklesIcon,
  Trash2Icon,
  ZoomInIcon,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/react/sortable';
import type { CardAsset, ImageFitMode, PrintRecord } from '@/shared/types';
import { diagnoseFit, type CardDiagnostic } from './cardDiagnostics';
import { formatShortDate } from '@/shared/format';
import { cn } from '@/shared/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { desktop } from '@/shared/desktop';
import { addCard, removeCard } from '@/features/workspace/workspace.store';
import { trashCard } from './cardActions';
import { setPrinted } from '@/features/history/history.store';
import { FALLBACK_BORDER } from '@/features/printing/imageProcessing';

interface CardTileProps {
  index: number;
  card: CardAsset;
  quantity: number;
  printed: PrintRecord | undefined;
  fitMode: ImageFitMode;
  autoRotate: boolean;
  effW: number;
  effH: number;
  onInspect: (card: CardAsset) => void;
  /** A click on the card; `extendRange` when Shift was held. */
  onSelect: (card: CardAsset, extendRange: boolean) => void;
  /** Printing is in progress; Trash must not run. */
  trashDisabled: boolean;
}

/** The image drawn in the tile, rotated when a landscape scan is turned upright for the card. */
function CardImage({
  card,
  rotated90,
  pad,
  effW,
  effH,
}: {
  card: CardAsset;
  rotated90: boolean;
  pad: boolean;
  effW: number;
  effH: number;
}) {
  if (rotated90) {
    return (
      <svg viewBox={`0 0 ${effW} ${effH}`} className="block size-full" aria-hidden="true">
        {pad && <rect x={0} y={0} width={effW} height={effH} fill={card.borderColor ?? FALLBACK_BORDER} />}
        <image
          href={card.url}
          x={(effW - effH) / 2}
          y={(effH - effW) / 2}
          width={effH}
          height={effW}
          preserveAspectRatio={pad ? 'xMidYMid meet' : 'none'}
          transform={`rotate(90 ${effW / 2} ${effH / 2})`}
        />
      </svg>
    );
  }
  return (
    <img
      src={card.url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={pad ? 'size-full object-contain' : 'size-full object-fill'}
      style={{ backgroundColor: pad ? card.borderColor : undefined }}
    />
  );
}

/** One card in the grid. Memoized so a change to one card does not re-render the whole grid. */
export const CardTile = memo(function CardTile({
  index,
  card,
  quantity,
  printed,
  fitMode,
  autoRotate,
  effW,
  effH,
  onInspect,
  onSelect,
  trashDisabled,
}: CardTileProps) {
  const diag = diagnoseFit(card, effW, effH, fitMode, autoRotate);
  const selected = quantity > 0;
  const hasWarning = diag.lowRes || diag.oddRatio;
  const pad = fitMode === 'contain-pad';
  // The whole tile moves; the image button is the handle, so a drag can start on it despite being a button.
  const { ref, handleRef, isDragging } = useSortable({ id: card.id, index });

  return (
    <div ref={ref} className={cn('group/tile min-w-0', isDragging && 'z-10 cursor-grabbing')}>
      <div className="relative">
        <button
          ref={handleRef}
          data-card-id={card.id}
          onClick={(e) => onSelect(card, e.shiftKey)}
          aria-label={selected ? `Deselect ${card.displayName}` : `Select ${card.displayName} for printing`}
          className={cn(
            'block w-full overflow-hidden rounded-[8px] bg-muted outline-none',
            'ring-2 ring-offset-2 ring-offset-sidebar transition-[box-shadow,transform] duration-150 ease-out',
            'focus-visible:ring-ring',
            selected ? 'ring-primary shadow-sm' : 'ring-transparent shadow-2xs hover:ring-border',
            isDragging && 'shadow-xl'
          )}
          style={{ aspectRatio: `${effW} / ${effH}` }}
        >
          <CardImage card={card} rotated90={diag.rotated90} pad={pad} effW={effW} effH={effH} />
        </button>

        {printed && (
          <Badge className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-600/95 px-1.5 text-[10px] text-white shadow-xs dark:bg-emerald-950/90 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40">
            <CheckIcon data-icon="inline-start" className="size-2.5" />
            {printed.count > 1 ? `×${printed.count}` : 'Printed'}
          </Badge>
        )}

        <div
          className={cn(
            'absolute top-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
            isDragging && 'invisible'
          )}
        >
          <Button
            variant="secondary"
            size="icon-xs"
            onClick={(e) => {
              e.stopPropagation();
              onInspect(card);
            }}
            aria-label={`Inspect ${card.displayName} in 3D`}
            className="rounded-md shadow-sm"
          >
            <ZoomInIcon className="size-3" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon-xs"
                  aria-label={`More options for ${card.displayName}`}
                  className="rounded-md shadow-sm data-popup-open:opacity-100"
                />
              }
            >
              <MoreHorizontalIcon className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onClick={() => onInspect(card)}>
                <SparklesIcon className="size-3.5 text-muted-foreground" />
                Inspect &amp; rename
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setPrinted([card.id], !printed)}>
                {printed ? (
                  <RotateCcwIcon className="size-3.5 text-muted-foreground" />
                ) : (
                  <CheckIcon className="size-3.5 text-muted-foreground" />
                )}
                {printed ? 'Mark as not printed' : 'Mark as printed'}
              </DropdownMenuItem>
              {desktop && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void desktop!.revealCard(card.filename)}>
                    <FolderOpenIcon className="size-3.5 text-muted-foreground" />
                    Show in Finder
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" disabled={trashDisabled} onClick={() => void trashCard(card)}>
                    <Trash2Icon className="size-3.5" />
                    Move to Trash
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {selected && (
          <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between tile-stepper rounded-lg bg-card/95 p-0.5 shadow-md ring-1 ring-border backdrop-blur-xs">
            <Button
              variant="ghost"
              size="icon-xs"
              className="rounded-md"
              onClick={() => removeCard(card.id)}
              aria-label={`Remove one ${card.displayName}`}
            >
              <MinusIcon className="size-3" />
            </Button>
            <span className="text-[12px] font-medium tabular-nums">{quantity}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              className="rounded-md"
              onClick={() => addCard(card.id)}
              aria-label={`Add one more ${card.displayName}`}
            >
              <PlusIcon className="size-3" />
            </Button>
          </div>
        )}
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        <p className="min-w-0 truncate text-[12px] font-medium" title={card.displayName}>
          {card.displayName}
        </p>
        {diag.lowRes && (
          <Tooltip>
            <TooltipTrigger
              aria-label={`${diag.dpi} dpi, may print blurry`}
              className="flex size-3.5 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="size-1.5 rounded-full bg-amber-500" />
            </TooltipTrigger>
            <TooltipContent>{diag.dpi} dpi · may print blurry</TooltipContent>
          </Tooltip>
        )}
      </div>
      <p
        className={cn(
          'flex items-center gap-1 truncate text-[11px]',
          hasWarning ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
        )}
      >
        <TileStatus diag={diag} printed={printed} fitMode={fitMode} />
      </p>
    </div>
  );
});

/** The tile's one-line status: warnings first, then print history, then plain DPI. */
function TileStatus({
  diag,
  printed,
  fitMode,
}: {
  diag: CardDiagnostic;
  printed: PrintRecord | undefined;
  fitMode: ImageFitMode;
}) {
  if (diag.lowRes) {
    return (
      <>
        <AlertTriangleIcon className="size-3 shrink-0" />
        <span>Low res ({diag.dpi} dpi)</span>
      </>
    );
  }
  if (diag.oddRatio) {
    return (
      <>
        <AlertTriangleIcon className="size-3 shrink-0" />
        <span>
          {fitMode === 'stretch' ? 'Stretched' : 'Padded'} {diag.ratioDiff.toFixed(1)}%
        </span>
      </>
    );
  }
  if (printed) return <span>Printed {formatShortDate(printed.lastPrintedAt)}</span>;
  if (diag.dpi) return <span className="tabular-nums">{diag.dpi} dpi</span>;
  return null;
}
