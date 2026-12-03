import { useState } from 'react';
import {
  ArrowUpDownIcon,
  CheckIcon,
  CopyIcon,
  ImagePlusIcon,
  ListFilterIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CardAsset } from '@/shared/types';
import { plural } from '@/shared/format';
import { cn } from '@/shared/utils';
import { floatingTop, trackTopBar } from '@/shared/floatingBars';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PanelCollapseButton } from '@/shared/components/PanelCollapseButton';
import { desktop } from '@/shared/desktop';
import { useStore } from '@/shared/store';
import { historyStore, setPrinted } from '@/features/history/history.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { clearSelection, setCopiesOfEach } from '@/features/workspace/workspace.store';
import { trashCards } from './cardActions';
import { IMPORT_ACCEPT, importFiles, registerBackInput, registerImportInput, requestImport } from './library.store';
import { LibrarySourceMenu } from './LibrarySourceMenu';
import { outputStore } from '@/features/printing/output.store';
import type { SortMode } from './cardOrder';
import { sortStore } from './cardOrder.store';

/** Which cards the list shows by print status. Showing only the selected ones is a separate switch. */
export type Filter = 'all' | 'new' | 'printed';

const SORT_LABELS: Record<SortMode, string> = { newest: 'Newest first', name: 'Name (A–Z)', custom: 'Custom order' };
/** In menu order. "New" is the app's word for a card that has not been printed yet. */
const FILTER_LABELS: Record<Filter, string> = { all: 'All cards', new: 'New', printed: 'Printed' };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** True when the search field can't be used: unmounted, hidden, inert, or inside a closed drawer. */
function searchUnavailable(input: HTMLInputElement): boolean {
  if (!input.isConnected) return true;
  return input.closest('[hidden], [inert], [data-closed]') !== null;
}

/** Ref callback for the search field: "/" (outside text fields) or Cmd+F jumps to it. */
function focusSearchShortcut(input: HTMLInputElement): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const find = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === 'f';
    const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isTyping(event.target);
    if (!find && !slash) return;
    // Cmd+F in a text field belongs to that field (or the browser). A hidden or closed
    // drawer must not steal either shortcut.
    if (searchUnavailable(input) || (find && isTyping(event.target))) return;
    event.preventDefault();
    input.focus();
    input.select();
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

interface LibraryHeaderProps {
  search: string;
  onSearchChange: (search: string) => void;
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  /** The list shows only the selected cards, to review what will be printed. */
  selectedOnly: boolean;
  onSelectedOnlyChange: (selectedOnly: boolean) => void;
  unselectedVisibleCount: number;
  onAddUnselected: () => void;
  /** Tucks the docked list away; absent while the list slides over the canvas. */
  onCollapse?: () => void;
}

export function LibraryHeader({
  search,
  onSearchChange,
  filter,
  onFilterChange,
  selectedOnly,
  onSelectedOnlyChange,
  unselectedVisibleCount,
  onAddUnselected,
  onCollapse,
}: LibraryHeaderProps) {
  const { cards, cardCount, selectedCards, uploading } = useWorkspace();
  const history = useStore(historyStore);
  const busy = useStore(outputStore, (s) => s.busy !== null);
  const [confirmTrash, setConfirmTrash] = useState(false);
  // The filter narrows whatever the list is drawn from: every card, or just the selected ones.
  const scope = selectedOnly ? selectedCards : cards;
  const printedCount = scope.filter((card) => history[card.id]).length;
  const filterCounts: Record<Filter, number> = {
    all: scope.length,
    new: scope.length - printedCount,
    printed: printedCount,
  };

  return (
    // Two rows: the title with what is selected, then one row of tools for the list below.
    // On wide windows the header floats, translucent, over the grid.
    <div
      ref={trackTopBar}
      className={cn('grid grid-cols-[minmax(0,1fr)] gap-2.5 border-b px-4 pt-3.5 pb-3', floatingTop)}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 [--pop-gap:0.375rem]">
          <LibrarySourceMenu />
          {selectedCards.length > 0 && (
            <SelectionToggle
              count={selectedCards.length}
              copies={cardCount}
              pressed={selectedOnly}
              onPressedChange={onSelectedOnlyChange}
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {cardCount > 0 && (
            <>
              <Button
                variant="ghost"
                size="xs"
                // Narrow panels keep it in the menu beside it.
                className="pop-x hidden h-7 rounded-lg px-2 text-[12px] text-muted-foreground hover:text-foreground @[25rem]:inline-flex"
                onClick={clearSelection}
              >
                Clear
              </Button>
              <SelectedCardsMenu
                selectedCards={selectedCards}
                busy={busy}
                confirmTrash={confirmTrash}
                setConfirmTrash={setConfirmTrash}
              />
            </>
          )}
          <Button
            variant="outline"
            size="xs"
            className="h-7 rounded-lg bg-card px-2.5 text-[12px]"
            onClick={requestImport}
            disabled={uploading}
            aria-label="Import cards"
          >
            {uploading ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <ImagePlusIcon className="size-3.5 text-muted-foreground" />
            )}
            {/* With a selection the row also holds its count and actions, so the label needs more room. */}
            <span className={cn('hidden', cardCount > 0 ? '@[27rem]:inline' : '@[19rem]:inline')}>Import</span>
          </Button>
          <input
            ref={registerImportInput}
            type="file"
            accept={IMPORT_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              importFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <input ref={registerBackInput} type="file" accept={IMPORT_ACCEPT} hidden />
          {onCollapse && <PanelCollapseButton side="left" name="cards" onCollapse={onCollapse} />}
        </div>
      </div>

      {/* `card-tools`: each of these is a glass chip of its own (see sky.css). */}
      <div className="card-tools flex items-center gap-1.5 [--pop-gap:0.375rem]">
        <CardSearch
          search={search}
          onSearchChange={onSearchChange}
          placeholder={`Search ${selectedOnly ? 'selected ' : ''}${filter === 'all' ? '' : `${filter} `}cards`}
        />
        {unselectedVisibleCount > 0 && (
          <AddShownButton
            count={unselectedVisibleCount}
            // "All" only when it really is the whole folder; a filtered or searched list says how many.
            all={unselectedVisibleCount === cards.length}
            onAdd={onAddUnselected}
          />
        )}
        <FilterMenu
          filter={filter}
          onFilterChange={onFilterChange}
          counts={filterCounts}
          allLabel={selectedOnly ? 'All selected' : FILTER_LABELS.all}
        />
        <SortMenu />
      </div>
    </div>
  );
}

/**
 * The count of selected cards doubles as the switch for reviewing them: pressed, the list shows
 * only what will be printed.
 */
function SelectionToggle({
  count,
  copies,
  pressed,
  onPressedChange,
}: {
  count: number;
  /** Selected cards times their copies. */
  copies: number;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={pressed}
            onClick={() => onPressedChange(!pressed)}
            className="pop-x h-6 min-w-0 shrink! gap-1 rounded-full bg-muted px-2 text-[12px] font-normal text-muted-foreground tabular-nums hover:text-foreground aria-pressed:bg-primary/25 aria-pressed:text-foreground aria-pressed:hover:bg-primary/35"
          />
        }
      >
        <span className="truncate">{count} selected</span>
        {pressed && <XIcon className="pop-x hidden size-3 opacity-70 @[22rem]:block" />}
      </TooltipTrigger>
      <TooltipContent>
        {pressed ? 'Show all cards' : 'Show only the selected cards'}
        {copies !== count && ` · ${copies} copies`}
      </TooltipContent>
    </Tooltip>
  );
}

function SelectedCardsMenu({
  selectedCards,
  busy,
  confirmTrash,
  setConfirmTrash,
}: {
  selectedCards: CardAsset[];
  busy: boolean;
  confirmTrash: boolean;
  setConfirmTrash: (open: boolean) => void;
}) {
  const selectedIds = selectedCards.map((card) => card.id);
  const markSelectedPrinted = (printed: boolean) => {
    const undo = setPrinted(selectedIds, printed);
    toast.success(`Marked ${plural(selectedIds.length, 'card')} as ${printed ? 'printed' : 'not printed'}`, {
      action: { label: 'Undo', onClick: undo },
    });
  };

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="pop-x size-7 rounded-lg"
                    aria-label="Actions for the selected cards"
                  />
                }
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5 text-muted-foreground" />
          </TooltipTrigger>
          <TooltipContent>Selected cards</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-[12px] text-muted-foreground">
              {plural(selectedCards.length, 'selected card')}
            </DropdownMenuLabel>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <CopyIcon className="size-3.5 text-muted-foreground" />
                Copies of each
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[1, 2, 3, 4].map((n) => (
                  <DropdownMenuItem key={n} onClick={() => setCopiesOfEach(n)}>
                    {n === 1 ? '1 copy' : `${n} copies`}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onClick={() => markSelectedPrinted(true)}>
              <CheckIcon className="size-3.5 text-muted-foreground" />
              Mark as printed
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => markSelectedPrinted(false)}>
              <RotateCcwIcon className="size-3.5 text-muted-foreground" />
              Mark as not printed
            </DropdownMenuItem>
            <DropdownMenuItem onClick={clearSelection}>
              <XIcon className="size-3.5 text-muted-foreground" />
              Clear selection
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {desktop && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => setConfirmTrash(true)}>
                <Trash2Icon className="size-3.5" />
                Move to Trash…
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Shift-click a card to select a range.</p>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirmTrash} onOpenChange={setConfirmTrash}>
        <DialogContent className="grid w-[min(92vw,380px)] gap-3 rounded-2xl bg-card p-5 shadow-xl ring-1 ring-border">
          <DialogTitle className="text-[15px] font-medium">
            Move {plural(selectedCards.length, 'card')} to Trash?
          </DialogTitle>
          <DialogDescription className="text-[13px] text-muted-foreground">
            Their image files go to the macOS Trash, where you can put them back from Finder.
          </DialogDescription>
          <div className="mt-2 flex justify-end gap-2">
            <DialogClose render={<Button variant="outline" size="sm" className="rounded-lg" />}>Cancel</DialogClose>
            <Button
              variant="destructive"
              size="sm"
              className="rounded-lg"
              disabled={busy}
              onClick={() => {
                setConfirmTrash(false);
                void trashCards(selectedCards);
              }}
            >
              Move to Trash
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The search field: "/" or Cmd+F jumps to it, Esc clears it and then leaves it. */
function CardSearch({
  search,
  onSearchChange,
  placeholder,
}: {
  search: string;
  onSearchChange: (search: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 z-1 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={focusSearchShortcut}
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (search) {
            // Clear the query without the key also dismissing a floating drawer.
            e.stopPropagation();
            onSearchChange('');
          } else {
            e.currentTarget.blur();
          }
        }}
        placeholder={placeholder}
        enterKeyHint="search"
        className="peer h-8 rounded-lg bg-card pr-8 pl-8 text-[13px]"
        aria-label="Search cards"
      />
      {search ? (
        <button
          type="button"
          onClick={() => onSearchChange('')}
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground peer-focus:hidden @[27rem]:block">
          /
        </kbd>
      )}
    </div>
  );
}

/** Adds every shown card that is not selected yet: with a filter or a search, exactly the matches. */
function AddShownButton({ count, all, onAdd }: { count: number; all: boolean; onAdd: () => void }) {
  const label = all ? 'Add all' : `Add ${count}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            // A narrow panel keeps the room for the search field: just the plus.
            className="pop-x h-8 w-8 shrink-0 gap-1 rounded-lg bg-card px-0 text-[12px] tabular-nums @[24rem]:w-auto @[24rem]:px-2.5"
            onClick={onAdd}
            aria-label={label}
          />
        }
      >
        <PlusIcon className="size-3.5 text-muted-foreground" />
        <span className="hidden @[24rem]:inline">{label}</span>
      </TooltipTrigger>
      <TooltipContent>
        {all
          ? `Select all ${plural(count, 'card')}`
          : `Select the ${plural(count, 'card')} shown that ${count === 1 ? 'is' : 'are'} not selected yet`}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One list, so the choice of what it shows is a filter menu rather than tabs. The button stays a
 * plain icon while everything shows, and names the filter (with its count) while one applies.
 */
function FilterMenu({
  filter,
  onFilterChange,
  counts,
  allLabel,
}: {
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  counts: Record<Filter, number>;
  /** What "no filter" is called: every card, or every selected one. */
  allLabel: string;
}) {
  const active = filter !== 'all';
  const label = FILTER_LABELS[filter];
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  data-filtering={active ? '' : undefined}
                  aria-label={active ? `Filter: ${label}, ${plural(counts[filter], 'card')}` : 'Filter cards'}
                  // One shape for both states (the icon alone is 2rem wide), so naming the filter only
                  // widens the button as its label opens: nothing jumps.
                  className={cn(
                    'h-8 min-w-8 shrink-0 gap-1.5 rounded-lg bg-card px-2 text-[12px] [--pop-gap:0.375rem]',
                    // A narrow panel shows the tint alone; the search field's placeholder names the filter.
                    active &&
                      'border-primary/60 bg-primary/20 hover:bg-primary/30 aria-expanded:bg-primary/30 @[27rem]:px-2.5 dark:border-primary/50 dark:bg-primary/15 dark:hover:bg-primary/25'
                  )}
                />
              }
            />
          }
        >
          <ListFilterIcon className={cn('size-3.5', !active && 'text-muted-foreground')} />
          {active && (
            <>
              <span className="pop-x hidden @[27rem]:inline-block">{label}</span>
              <span className="pop-x hidden font-normal tabular-nums opacity-60 @[27rem]:inline-block">
                {counts[filter]}
              </span>
            </>
          )}
        </TooltipTrigger>
        <TooltipContent>{active ? `Showing ${label.toLowerCase()} cards` : 'Filter cards'}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup value={filter} onValueChange={(value: Filter) => onFilterChange(value)}>
          <DropdownMenuLabel className="text-[12px] text-muted-foreground">Show</DropdownMenuLabel>
          {(Object.keys(FILTER_LABELS) as Filter[]).map((value) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              closeOnClick
              aria-label={`${value === 'all' ? allLabel : FILTER_LABELS[value]}, ${plural(counts[value], 'card')}`}
              // An empty filter has nothing to show; the current one stays reachable.
              disabled={counts[value] === 0 && value !== filter && value !== 'all'}
            >
              {value === 'all' ? allLabel : FILTER_LABELS[value]}
              <span className="ml-auto pl-4 text-[12px] tabular-nums text-muted-foreground">{counts[value]}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SortMenu() {
  const sort = useStore(sortStore);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={`Sort: ${SORT_LABELS[sort]}`}
                  className="size-8 shrink-0 rounded-lg bg-card"
                />
              }
            />
          }
        >
          <ArrowUpDownIcon className="size-3.5 text-muted-foreground" />
        </TooltipTrigger>
        <TooltipContent>Sort: {SORT_LABELS[sort]}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup value={sort} onValueChange={(value: SortMode) => sortStore.set(value)}>
          <DropdownMenuLabel className="text-[12px] text-muted-foreground">Sort cards</DropdownMenuLabel>
          {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
            <DropdownMenuRadioItem key={mode} value={mode} closeOnClick>
              {SORT_LABELS[mode]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Drag cards to arrange your own order.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
