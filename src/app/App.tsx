import { Activity, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CardAsset } from '@/shared/types';
import { CardInspectModal } from '@/features/deck/CardInspectModal';
import { DeckWorkspace, type DeckScope } from '@/features/deck/DeckWorkspace';
import { FileDropOverlay } from '@/features/library/FileDropOverlay';
import { Library } from '@/features/library/Library';
import { usePrinterStatus } from '@/features/printer/usePrinterStatus';
import { SheetsWorkspace } from '@/features/sheets/SheetsWorkspace';
import { getWorkspace, useWorkspace } from '@/features/workspace/workspace';
import { AppHeader, type CenterView, type PrintTab } from './AppHeader';
import { ErrorBoundary } from './ErrorBoundary';
import { InspectorRail, type RailTab } from './InspectorRail';
import { useMascotMood } from './useMascotMood';
import { PanelResizer } from './PanelResizer';
import { FloatingMascot } from './FloatingMascot';
import { FloatingPanel } from './FloatingPanel';
import { collapsedStore, panelStore, setPanelCollapsed, useLayoutMode, type PanelSide } from './panelLayout';
import { useStore } from '@/shared/store';
import { PrintStage } from '@/features/printing/stage/PrintStage';
import { printStageStore, showPrintStage } from '@/features/printing/printStage.store';
import { runStore } from '@/features/printing/printRun.store';
import { runProgress, type PrintRun } from '@/features/printing/printRun';

/** The card open in the inspector and the list it browses, tied to the folder it was opened in. */
interface Inspector {
  cardsDir: string | null;
  cardId: string;
  deckIds: string[];
}

/**
 * One instance of a side panel, moved between the docked grid and the floating drawer.
 * The portal container stays the same element, so search, scroll, and the shift-click anchor
 * survive. Pointing createPortal at a new container would remount the panel.
 */
function StablePanel({ parent, children }: { parent: HTMLElement | null; children: ReactNode }) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.style.display = 'contents';
    return el;
  });

  // Move the same host node. Doing it here, not in an effect, means the panel is already in its
  // slot before its own layout effects measure it. The host is not a React child, so React will
  // not put it back.
  if (parent && host.parentElement !== parent) parent.appendChild(host);

  useEffect(() => () => host.remove(), [host]);

  if (!parent) return null;
  return createPortal(children, host);
}

/** Window title: shows printing progress in the Dock and Mission Control. */
function useWindowTitle(): string {
  const { pill, sendingLabel } = usePrinterStatus();
  if (sendingLabel) return 'Sending… · PokéPrint';
  if (pill?.tone === 'printing') return `${pill.status} · PokéPrint`;
  return 'PokéPrint';
}

/** The header's print tab: the sheet being printed while a run is going, a finished mark after it. */
function printTabFor(run: PrintRun | null): PrintTab | null {
  if (!run) return null;
  const progress = runProgress(run);
  if (!progress) return { label: 'Printed', count: null, live: false };
  return { label: 'Printing', count: `${Math.min(progress.done + 1, progress.total)}/${progress.total}`, live: true };
}

/**
 * The window layout and the UI-only state that ties its parts together (open tab,
 * centre view, deck position, inspector). Cards, selection, settings, history and
 * printing live in the feature stores.
 */
export default function App() {
  const cardsDir = useWorkspace((w) => w.cardsDir);
  const cards = useWorkspace((w) => w.cards);
  const cardsById = useWorkspace((w) => w.cardsById);
  const hasSheets = useWorkspace((w) => w.sheets.length > 0);
  const mascotMood = useMascotMood();
  const panelWidths = useStore(panelStore);
  const title = useWindowTitle();
  const layout = useLayoutMode();
  /** The side panel slid open over the canvas when it is not docked. */
  const [floating, setFloating] = useState<PanelSide | null>(null);

  const [railTab, setRailTab] = useState<RailTab>('print');
  const [centerView, setCenterView] = useState<CenterView>('sheets');
  const [deckScope, setDeckScope] = useState<DeckScope>('all');
  const [deckCardId, setDeckCardId] = useState<string | null>(null);
  const [inspector, setInspector] = useState<Inspector | null>(null);
  const [libraryDock, setLibraryDock] = useState<HTMLElement | null>(null);
  const [libraryFloat, setLibraryFloat] = useState<HTMLElement | null>(null);
  const [railDock, setRailDock] = useState<HTMLElement | null>(null);
  const [railFloat, setRailFloat] = useState<HTMLElement | null>(null);
  const run = useStore(runStore, (s) => s.current);
  const stageOpen = useStore(printStageStore);
  /** The print view covers Sheets and Deck while it is open and there is a print to show. */
  const view: CenterView = stageOpen && run ? 'printing' : centerView;
  // While printing, the card list steps aside (it stays one click away in the header) so the
  // print view and the print panel get the room.
  const cardsFit = layout !== 'one' && view !== 'printing';
  const railFits = layout === 'three';
  // Either panel can be tucked away; the title bar then shows a button that brings it back.
  const collapsed = useStore(collapsedStore);
  const cardsDocked = cardsFit && !collapsed.left;
  const railDocked = railFits && !collapsed.right;
  // A panel that fits stays in its dock while tucked away: it slides out of the window and back
  // (see `.panel-dock` in index.css) instead of being moved to the drawer.
  const libraryParent = cardsFit ? libraryDock : libraryFloat;
  const railParent = railFits ? railDock : railFloat;
  /** Shows a panel that isn't docked: back into the grid if it fits there, else slid over the canvas. */
  const openPanel = (side: PanelSide) => {
    if (side === 'left' ? cardsFit : railFits) setPanelCollapsed(side, false);
    else setFloating(side);
  };
  /** Opens the card list; absent while it is docked. */
  const openCards = cardsDocked ? undefined : () => openPanel('left');
  const showView = (next: Exclude<CenterView, 'printing'>) => {
    showPrintStage(false);
    setCenterView(next);
  };

  const showDeckScope = (scope: DeckScope) => {
    setDeckScope(scope);
    setDeckCardId(null);
  };
  const openDeck = (scope?: DeckScope) => {
    showDeckScope(scope ?? (getWorkspace().selectedCards.length > 0 ? 'selected' : 'all'));
    showView('deck');
    setFloating(null);
  };
  const openQueueTab = () => {
    setRailTab('queue');
    if (!railDocked) openPanel('right');
  };

  const inspect = (card: CardAsset, list: CardAsset[]) =>
    setInspector({ cardsDir, cardId: card.id, deckIds: list.map((c) => c.id) });

  // An inspector opened in another cards folder no longer applies.
  const openInspector = inspector?.cardsDir === cardsDir ? inspector : null;
  const listed = openInspector?.deckIds.map((id) => cardsById[id]).filter((c): c is CardAsset => Boolean(c));
  const inspectedDeck = listed && listed.length > 0 ? listed : cards;

  const onCardRenamed = (oldId: string, newId: string) => {
    setDeckCardId((prev) => (prev === oldId ? newId : prev));
    setInspector(
      (prev) =>
        prev && {
          ...prev,
          cardId: prev.cardId === oldId ? newId : prev.cardId,
          deckIds: prev.deckIds.map((id) => (id === oldId ? newId : id)),
        }
    );
  };
  const onCardTrashed = (card: CardAsset, nextCardId: string | null) => {
    // Gone cards drop out of the inspector's list by themselves; only the shown card needs moving.
    setDeckCardId((prev) => (prev === card.id ? nextCardId : prev));
    setInspector((prev) => {
      if (!prev || prev.cardId !== card.id) return prev;
      return nextCardId ? { ...prev, cardId: nextCardId } : null;
    });
  };

  // Each panel is one element, docked in the grid or slid over the canvas, depending on the window width.
  const library = (
    <ErrorBoundary area="the card library">
      <Library onInspect={inspect} onCollapse={cardsFit ? () => setPanelCollapsed('left', true) : undefined} />
    </ErrorBoundary>
  );
  const rail = (
    <ErrorBoundary area="the side panel">
      <InspectorRail
        tab={railTab}
        onTabChange={setRailTab}
        onCollapse={railFits ? () => setPanelCollapsed('right', true) : undefined}
      />
    </ErrorBoundary>
  );

  return (
    <div
      className="app-shell flex h-dvh flex-col bg-background"
      style={{ '--left-w': `${panelWidths.left}px`, '--right-w': `${panelWidths.right}px` } as CSSProperties}
    >
      <title>{title}</title>
      <AppHeader
        centerView={view}
        printTab={printTabFor(run)}
        onShowPrinting={() => showPrintStage(true)}
        queueTabOpen={railTab === 'queue'}
        onShowSheets={() => showView('sheets')}
        onShowDeck={() => openDeck()}
        onOpenQueueTab={openQueueTab}
        onOpenCards={openCards}
        onOpenPanel={railDocked ? undefined : () => openPanel('right')}
      />
      <FloatingMascot mood={mascotMood} atHome={view === 'sheets' && !hasSheets} />

      {/* The canvas, with the card list and the print panel docked beside it when they fit. */}
      {/* Always three columns; a side that is tucked away or floating has a column of no width. */}
      <main
        data-left={cardsDocked ? 'open' : 'closed'}
        data-right={railDocked ? 'open' : 'closed'}
        className="panel-layout relative grid min-h-0 flex-1"
      >
        {/* The panel keeps its width in here while the column closes, so it slides instead of squeezing. */}
        <div ref={setLibraryDock} className="panel-dock panel-dock-left" inert={!cardsDocked} />

        {/* Centre canvas: Sheets, Deck, or the print view. Each can fail and retry on its own. */}
        <section className="app-canvas @container relative flex h-full min-h-0 min-w-0 flex-col">
          <Activity mode={view === 'printing' ? 'visible' : 'hidden'}>
            <ErrorBoundary area="the print view">
              <PrintStage />
            </ErrorBoundary>
          </Activity>
          <Activity mode={view === 'deck' ? 'visible' : 'hidden'}>
            <ErrorBoundary area="the deck">
              <DeckWorkspace
                scope={deckScope}
                activeCardId={deckCardId}
                onScopeChange={showDeckScope}
                onActiveCardChange={setDeckCardId}
                onInspect={inspect}
              />
            </ErrorBoundary>
          </Activity>
          <Activity mode={view === 'sheets' ? 'visible' : 'hidden'}>
            <ErrorBoundary area="the sheets">
              <SheetsWorkspace onInspect={inspect} onOpenCards={openCards} />
            </ErrorBoundary>
          </Activity>
        </section>

        <div ref={setRailDock} className="panel-dock panel-dock-right" inert={!railDocked} />

        {cardsDocked && <PanelResizer side="left" />}
        {railDocked && <PanelResizer side="right" />}
      </main>

      <FloatingPanel
        side="left"
        title="Cards"
        open={!cardsFit && floating === 'left'}
        onOpenChange={(open) => setFloating(open ? 'left' : null)}
      >
        <div ref={setLibraryFloat} className="contents" />
      </FloatingPanel>
      <FloatingPanel
        side="right"
        title="Print panel"
        open={!railFits && floating === 'right'}
        onOpenChange={(open) => setFloating(open ? 'right' : null)}
      >
        <div ref={setRailFloat} className="contents" />
      </FloatingPanel>
      <StablePanel parent={libraryParent}>{library}</StablePanel>
      <StablePanel parent={railParent}>{rail}</StablePanel>

      <FileDropOverlay />

      {openInspector && (
        <ErrorBoundary area="the card inspector">
          <CardInspectModal
            deck={inspectedDeck}
            activeCardId={openInspector.cardId}
            onSelectCardId={(cardId) => setInspector((prev) => prev && { ...prev, cardId })}
            onClose={() => setInspector(null)}
            onRenamed={onCardRenamed}
            onTrashed={onCardTrashed}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}
