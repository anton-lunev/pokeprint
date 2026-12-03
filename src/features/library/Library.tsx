import {
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { UploadIcon } from 'lucide-react';
import { DragDropProvider, KeyboardSensor, PointerSensor, type DragEndEvent } from '@dnd-kit/react';
import { Accessibility, PointerActivationConstraints, defaultPreset } from '@dnd-kit/dom';
import { move } from '@dnd-kit/helpers';
import type { CardAsset, PrintHistory } from '@/shared/types';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { floatingScroll, padForBars } from '@/shared/floatingBars';
import { useStore } from '@/shared/store';
import { historyStore } from '@/features/history/history.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { addCard, addMany, removeCard, toggleSelectCard } from '@/features/workspace/workspace.store';
import { requestImport } from './library.store';
import { outputStore } from '@/features/printing/output.store';
import { reorderWithin } from './cardOrder';
import { setFolderOrder, sortStore } from './cardOrder.store';
import { CardTile } from './CardTile';
import { MissingBackNotice } from './MissingBackNotice';
import { LibraryHeader, type Filter } from './LibraryHeader';

interface LibraryProps {
  onInspect: (card: CardAsset, list: CardAsset[]) => void;
  /** Tucks the docked list away; absent while the list slides over the canvas. */
  onCollapse?: () => void;
}

/** The tile button to focus for an arrow key, Home or End pressed on `from`; null at an edge. */
function tileInDirection(grid: HTMLElement, from: HTMLElement, key: string): HTMLElement | null {
  const tiles = [...grid.querySelectorAll<HTMLElement>('[data-card-id]')];
  const i = tiles.indexOf(from);
  const firstTop = tiles[0]?.getBoundingClientRect().top ?? 0;
  const rowBreak = tiles.findIndex((t) => Math.abs(t.getBoundingClientRect().top - firstTop) > 1);
  const perRow = rowBreak === -1 ? tiles.length : rowBreak;
  const next = {
    ArrowLeft: i - 1,
    ArrowRight: i + 1,
    ArrowUp: i - perRow,
    ArrowDown: i + perRow,
    Home: 0,
    End: tiles.length - 1,
  }[key];
  return next === undefined ? null : (tiles[next] ?? null);
}

/** Tiles drag to reorder. A click still selects: a mouse drag starts after 6px, a touch drag after a 250ms press. */
const dragSensors = [
  PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === 'touch'
        ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
        : [new PointerActivationConstraints.Distance({ value: 6 })],
  }),
  // Enter and Space select the card, so a keyboard drag starts with Option (Alt) + Enter or Space.
  KeyboardSensor.configure({ preventActivation: (event, source) => !event.altKey || event.target !== source.handle }),
];
const dragPlugins = [
  ...defaultPreset.plugins.filter((plugin) => plugin !== Accessibility),
  Accessibility.configure({
    screenReaderInstructions: {
      draggable:
        'To move this card, press Option and Enter. Use the arrow keys to move it, Enter to drop it, or Escape to cancel.',
    },
  }),
];

/** `history` and `quantities` are null when the view does not depend on them. */
function matchesView(
  card: CardAsset,
  filter: Filter,
  history: PrintHistory | null,
  quantities: Record<string, number> | null,
  term: string
): boolean {
  if (filter === 'new' && history?.[card.id]) return false;
  if (filter === 'printed' && !history?.[card.id]) return false;
  if (quantities && !(quantities[card.id] > 0)) return false;
  return !term || card.displayName.toLowerCase().includes(term) || card.filename.toLowerCase().includes(term);
}

export function Library({ onInspect, onCollapse }: LibraryProps) {
  const { cards, quantities, selectedCards, settings, geometry, loading, cardsDir } = useWorkspace();
  const history = useStore(historyStore);
  const busy = useStore(outputStore, (s) => s.busy !== null);

  const sorted = useWorkspace((w) => w.sortedCards);
  const sort = useStore(sortStore);
  const [filter, setFilter] = useState<Filter>('all');
  /** Reviewing what will be printed: the list shows only the selected cards. */
  const [selectedOnly, setSelectedOnly] = useState(false);
  // Nothing selected leaves nothing to review, so the list goes back to every card.
  if (selectedOnly && selectedCards.length === 0) setSelectedOnly(false);
  const [search, setSearch] = useState('');
  // Typing stays instant; the grid catches up with the deferred term.
  const deferredSearch = useDeferredValue(search);
  /** The last card clicked, where a Shift-click range starts. */
  const rangeAnchor = useRef<string | null>(null);
  /** True while a card is being dragged, so arrow keys belong to the drag. */
  const reordering = useRef(false);

  const { effCardWidthMm, effCardHeightMm } = geometry;

  // History and selection are read only by the views that use them, so a click or a print
  // mark does not rebuild this list (and every tile's onInspect) while every card shows.
  const filterHistory = filter === 'all' ? null : history;
  const filterQuantities = selectedOnly ? quantities : null;
  const visible = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    return sorted.filter((card) => matchesView(card, filter, filterHistory, filterQuantities, term));
  }, [sorted, filterHistory, filterQuantities, filter, deferredSearch]);

  const unselectedVisible = visible.filter((card) => !(quantities[card.id] > 0));
  const addUnselectedVisible = () => addMany(unselectedVisible.map((card) => card.id));
  const inspect = (card: CardAsset) => onInspect(card, visible);

  // Dropping a card saves the order and switches to it; under a filter, hidden cards keep their places.
  const onDragEnd = (event: DragEndEvent) => {
    reordering.current = false;
    const shownIds = visible.map((card) => card.id);
    const movedIds = move(shownIds, event);
    if (movedIds.every((id, index) => id === shownIds[index])) return;
    setFolderOrder(
      cardsDir,
      reorderWithin(
        sorted.map((card) => card.id),
        movedIds
      )
    );
    if (sort !== 'custom') sortStore.set('custom');
  };

  // A click toggles the card; Shift-click adds every shown card from the last one clicked up to it.
  const selectCard = (card: CardAsset, extendRange: boolean) => {
    const anchor = rangeAnchor.current;
    rangeAnchor.current = card.id;
    const from = extendRange && anchor ? visible.findIndex((item) => item.id === anchor) : -1;
    const to = visible.findIndex((item) => item.id === card.id);
    if (from === -1 || to === -1 || from === to) {
      toggleSelectCard(card.id, card.displayName);
      return;
    }
    addMany(visible.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.id));
  };

  // Arrow keys, Home and End move between cards; + and − change the focused card's copies.
  const onGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const id = target.dataset.cardId;
    if (!id || reordering.current || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === '+' || event.key === '=') addCard(id);
    else if (event.key === '-' || event.key === '_') removeCard(id);
    else {
      const next = tileInDirection(event.currentTarget, target, event.key);
      if (!next) return;
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
    }
    event.preventDefault();
  };

  let grid: ReactNode;
  if (loading) {
    grid = <p className="py-12 text-center text-[13px] text-muted-foreground">Loading cards…</p>;
  } else if (cards.length === 0) {
    grid = (
      <button
        onClick={requestImport}
        className="flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed py-14 text-[13px] text-muted-foreground transition-colors hover:bg-accent/50"
      >
        <UploadIcon className="size-5" />
        Drop card images here, or click to import
      </button>
    );
  } else if (visible.length === 0) {
    grid = (
      <div className="flex flex-col items-center gap-2.5 py-12 text-center text-[13px] text-muted-foreground">
        <p>{search.trim() ? 'No cards match your search.' : 'No cards match this filter.'}</p>
        {(filter !== 'all' || selectedOnly || search) && (
          <Button
            variant="outline"
            size="xs"
            className="rounded-lg"
            onClick={() => {
              setFilter('all');
              setSelectedOnly(false);
              setSearch('');
            }}
          >
            Show all cards
          </Button>
        )}
      </div>
    );
  } else {
    grid = (
      <DragDropProvider
        sensors={dragSensors}
        plugins={dragPlugins}
        onDragStart={() => (reordering.current = true)}
        onDragEnd={onDragEnd}
      >
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-x-3.5 gap-y-4 select-none"
          onKeyDown={onGridKeyDown}
        >
          {visible.map((card, index) => (
            <CardTile
              key={card.id}
              index={index}
              card={card}
              quantity={quantities[card.id] ?? 0}
              printed={history[card.id]}
              fitMode={settings.imageFitMode}
              autoRotate={settings.autoRotateLandscape}
              effW={effCardWidthMm}
              effH={effCardHeightMm}
              onInspect={inspect}
              onSelect={selectCard}
              trashDisabled={busy}
            />
          ))}
        </div>
      </DragDropProvider>
    );
  }

  return (
    <section className="app-panel @container relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-r bg-sidebar">
      <LibraryHeader
        search={search}
        onSearchChange={setSearch}
        filter={filter}
        onFilterChange={setFilter}
        selectedOnly={selectedOnly}
        onSelectedOnlyChange={setSelectedOnly}
        unselectedVisibleCount={unselectedVisible.length}
        onAddUnselected={addUnselectedVisible}
        onCollapse={onCollapse}
      />

      {/* Scrollable card grid; it runs under the floating header (and the missing-back notice). */}
      <ScrollArea className="min-h-0 flex-1" {...floatingScroll}>
        <div className={padForBars}>{grid}</div>
      </ScrollArea>

      <MissingBackNotice />
    </section>
  );
}
