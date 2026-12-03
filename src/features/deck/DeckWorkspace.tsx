import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { MinusIcon, PencilIcon, PlusIcon, SparklesIcon } from 'lucide-react';
import type { CardAsset } from '@/shared/types';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace';
import { addCard, removeCard } from '@/features/workspace/workspace.store';
import { useStore } from '@/shared/store';
import { historyStore } from '@/features/history/history.store';
import { CardDeck3D } from './CardDeck3D';

export type DeckScope = 'all' | 'selected' | 'printed';

const DECK_EMPTY_TITLE: Record<DeckScope, string> = {
  all: 'No cards in folder',
  selected: 'No cards selected yet',
  printed: 'No printed cards yet',
};

const SCOPE_LABEL: Record<DeckScope, string> = { all: 'All', selected: 'Selected', printed: 'Printed' };

interface DeckWorkspaceProps {
  scope: DeckScope;
  /** The card in front; null (or a card not in this scope) shows the first one. */
  activeCardId: string | null;
  onScopeChange: (scope: DeckScope) => void;
  onActiveCardChange: (cardId: string) => void;
  onInspect: (card: CardAsset, list: CardAsset[]) => void;
}

/** The full-stage 3D deck in the centre of the window. */
export function DeckWorkspace({
  scope,
  activeCardId,
  onScopeChange,
  onActiveCardChange,
  onInspect,
}: DeckWorkspaceProps) {
  const { cards, back, settings, quantities, selectedCards } = useWorkspace();
  const history = useStore(historyStore);
  const lists: Record<DeckScope, CardAsset[]> = {
    all: cards,
    selected: selectedCards,
    printed: cards.filter((c) => Boolean(history[c.id])),
  };
  const deck = lists[scope];
  const activeIndex = Math.max(
    0,
    deck.findIndex((c) => c.id === activeCardId)
  );
  const activeCard = deck[activeIndex] ?? null;
  const quantity = activeCard ? (quantities[activeCard.id] ?? 0) : 0;

  const canShowAll = scope !== 'all' && cards.length > 0;

  return (
    <>
      <div className="canvas-toolbar flex flex-wrap items-center justify-between gap-3 border-b bg-background/85 px-5 py-2.5 backdrop-blur-xs">
        {/* One choice is always on: pressing the active one again (an empty value) changes nothing. */}
        <ToggleGroup
          value={[scope]}
          onValueChange={(value: DeckScope[]) => value[0] && onScopeChange(value[0])}
          aria-label="Deck filter"
          className="canvas-pill inline-grid grid-cols-3 rounded-[10px] border bg-muted/60 p-[3px]"
        >
          {(Object.keys(SCOPE_LABEL) as DeckScope[]).map((id) => (
            <Toggle
              key={id}
              value={id}
              className="flex items-center justify-center gap-1 rounded-[7px] px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-2xs data-pressed:ring-1 data-pressed:ring-border"
            >
              <span>{SCOPE_LABEL[id]}</span>
              <span className="text-[11px] font-normal tabular-nums opacity-60">{lists[id].length}</span>
            </Toggle>
          ))}
        </ToggleGroup>

        {activeCard && (
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="xs"
              className="h-7 rounded-lg bg-card px-2.5 text-[12px]"
              onClick={() => onInspect(activeCard, deck)}
            >
              <PencilIcon className="size-3 text-muted-foreground" />
              Details
            </Button>
            {quantity > 0 ? (
              <div className="canvas-pill inline-flex h-7 items-center gap-1 rounded-lg border bg-card px-1">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="size-5 rounded-md"
                  onClick={() => removeCard(activeCard.id)}
                  aria-label="Remove one copy"
                >
                  <MinusIcon className="size-3" />
                </Button>
                <span className="min-w-4 text-center text-[12px] font-medium tabular-nums">{quantity}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="size-5 rounded-md"
                  onClick={() => addCard(activeCard.id)}
                  aria-label="Add one copy"
                >
                  <PlusIcon className="size-3" />
                </Button>
              </div>
            ) : (
              <Button
                size="xs"
                className="h-7 rounded-full px-3 text-[12px] font-medium"
                onClick={() => addCard(activeCard.id)}
              >
                <PlusIcon className="size-3" />
                Add to sheets
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-5">
        {deck.length === 0 ? (
          <div className="flex max-w-xs flex-col items-center gap-3 rounded-2xl border bg-card px-8 py-10 text-center shadow-2xs">
            <SparklesIcon className="size-5 text-muted-foreground" />
            <div>
              <p className="text-[14px] font-medium">{DECK_EMPTY_TITLE[scope]}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                {canShowAll
                  ? 'Switch to All to browse every card in your folder.'
                  : 'Import card images on the left to build your 3D deck.'}
              </p>
            </div>
            {canShowAll && (
              <Button size="xs" className="rounded-full px-4" onClick={() => onScopeChange('all')}>
                Show all {cards.length} cards
              </Button>
            )}
          </div>
        ) : (
          <div className="flex w-full max-w-lg flex-col items-center gap-3">
            {activeCard && (
              <div className="canvas-plate text-center" data-flip="whole">
                <h2 className="text-[15px] font-medium">{activeCard.displayName}</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Move cursor to tilt · Click card or press F to flip · ← → to browse
                </p>
              </div>
            )}
            <CardDeck3D
              cards={deck}
              activeIndex={activeIndex}
              backAsset={back}
              settings={settings}
              autoFocus
              onIndexChange={(index) => onActiveCardChange(deck[index].id)}
            />
          </div>
        )}
      </div>
    </>
  );
}
