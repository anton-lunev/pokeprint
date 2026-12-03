import type { ReactNode } from 'react';
import { CheckIcon, LayersIcon, LayoutGridIcon, PrinterIcon, SparklesIcon } from 'lucide-react';
import { cn } from '@/shared/utils';
import { formatMm } from '@/shared/format';
import { TONE_DOT } from '@/features/printer/queue';
import { usePrinterStatus } from '@/features/printer/usePrinterStatus';
import { ThemeToggle } from '@/features/theme/ThemeToggle';
import { useWorkspace } from '@/features/workspace/workspace';

export type CenterView = 'sheets' | 'deck' | 'printing';

/** The print tab in the header: a run's progress, or that it finished. */
export interface PrintTab {
  label: string;
  count: string | null;
  live: boolean;
}

/** One of the Sheets / Deck / print workspace tabs in the header. */
function ViewTab({
  active,
  onClick,
  className,
  children,
}: {
  active: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors',
        active
          ? 'bg-card text-foreground shadow-2xs ring-1 ring-border'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        className
      )}
    >
      {children}
    </button>
  );
}

interface AppHeaderProps {
  centerView: CenterView;
  /** Shown while there is a print to follow. */
  printTab: PrintTab | null;
  onShowPrinting: () => void;
  queueTabOpen: boolean;
  onShowSheets: () => void;
  onShowDeck: () => void;
  onOpenQueueTab: () => void;
  /** Present when the card list floats (narrow windows): opens it. */
  onOpenCards?: () => void;
  /** Present when the print panel floats (medium and narrow windows): opens it. */
  onOpenPanel?: () => void;
}

/** Header button that slides a floating side panel open. */
const panelButtonClass =
  'titlebar-pill relative inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** Unified full-bleed macOS titlebar: app name, workspace view, paper, and printer status. */
export function AppHeader({
  centerView,
  printTab,
  onShowPrinting,
  queueTabOpen,
  onShowSheets,
  onShowDeck,
  onOpenQueueTab,
  onOpenCards,
  onOpenPanel,
}: AppHeaderProps) {
  const { paperLabel, geometry, cardCount } = useWorkspace();
  const { pill } = usePrinterStatus();

  return (
    <header className="app-titlebar flex h-12 shrink-0 items-center gap-3 border-b bg-sidebar px-4 [--pop-gap:0.75rem]">
      {/* Each group floats on the painting by itself (see "Title bar" in sky.css). */}
      <div className="titlebar-start contents">
        {/* The mascot is the app's mark; the name stays for screen readers. */}
        <h1 className="sr-only">PokéPrint</h1>

        {onOpenCards && (
          <button type="button" onClick={onOpenCards} className={cn(panelButtonClass, 'pop-x')} aria-label="Open cards">
            <LayoutGridIcon className="size-3.5" />
            <span className="hidden sm:inline">Cards</span>
            {cardCount > 0 && (
              <span className="pop-x rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums [--pop-gap:0.375rem]">
                {cardCount}
              </span>
            )}
          </button>
        )}
      </div>

      <div className="titlebar-center contents">
        {/* Where the mascot sits when it is up here (see FloatingMascot). */}
        <span className="mascot-slot" data-flip="fixed" aria-hidden="true" />
        <nav aria-label="Workspace view" className="titlebar-views flex items-center gap-1">
          <ViewTab active={centerView === 'sheets'} onClick={onShowSheets}>
            <LayersIcon className="size-3.5" />
            {/* With the print tab showing, narrow windows keep only the icons. */}
            <span className={cn('titlebar-label', printTab && 'max-sm:sr-only')}>Sheets</span>
          </ViewTab>
          <ViewTab active={centerView === 'deck'} onClick={onShowDeck}>
            <SparklesIcon className={cn('size-3.5', centerView === 'deck' && 'text-primary')} />
            <span className={cn('titlebar-label', printTab && 'max-sm:sr-only')}>Deck</span>
          </ViewTab>
          {printTab && (
            <ViewTab active={centerView === 'printing'} onClick={onShowPrinting} className="pop-x">
              {printTab.live ? (
                <span className="size-2 animate-pulse rounded-full bg-sky-500" />
              ) : (
                <CheckIcon className="size-3.5 text-emerald-500" />
              )}
              {/* Narrow windows show just the sheet count. */}
              <span className="max-sm:sr-only">{printTab.label}</span>
              {printTab.count && <span className="tabular-nums">{printTab.count}</span>}
            </ViewTab>
          )}
        </nav>
        {/* As wide as the mascot's slot, so the view switch stays in the middle. */}
        <span className="mascot-balance" aria-hidden="true" />
      </div>

      <span className="titlebar-paper hidden text-[12px] tabular-nums text-muted-foreground lg:inline">
        {paperLabel} · {formatMm(geometry.effCardWidthMm)} × {formatMm(geometry.effCardHeightMm)} mm
      </span>

      <div className="titlebar-end ml-auto flex items-center gap-2 [--pop-gap:0.5rem]">
        {pill && (
          <button
            type="button"
            onClick={onOpenQueueTab}
            className={cn(
              'pop-x titlebar-pill hidden h-7 max-w-64 min-w-0 items-center gap-2 rounded-full border bg-card px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground md:inline-flex',
              queueTabOpen && 'ring-1 ring-border'
            )}
            title="Open Printer Queue tab"
          >
            <span className={cn('size-2 shrink-0 rounded-full', TONE_DOT[pill.tone])} />
            {pill.name && (
              <>
                <span className="min-w-0 truncate">{pill.name}</span>
                <span className="shrink-0 opacity-40">·</span>
              </>
            )}
            <span className="shrink-0 font-medium text-foreground">{pill.status}</span>
          </button>
        )}
        {onOpenPanel && (
          <button
            type="button"
            onClick={onOpenPanel}
            className={cn(panelButtonClass, 'titlebar-icon-sm pop-x')}
            aria-label="Open print panel"
          >
            <PrinterIcon className="size-3.5" />
            <span className="hidden sm:inline">Print</span>
            {pill && (
              <span
                className={cn(
                  'titlebar-dot absolute top-1 left-[1.15rem] size-1.5 rounded-full ring-2 ring-sidebar',
                  TONE_DOT[pill.tone]
                )}
              />
            )}
          </button>
        )}
        <ThemeToggle />
      </div>
    </header>
  );
}
