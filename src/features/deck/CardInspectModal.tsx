import { useActionState, useEffect, useRef, useState } from 'react';
import {
  AlertTriangleIcon,
  CheckIcon,
  FolderOpenIcon,
  Loader2Icon,
  MinusIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import type { CardAsset } from '@/shared/types';
import { diagnoseFit } from '@/features/library/cardDiagnostics';
import { cardDpi, isLowDpi, recommendedPixels, type DpiRating } from '@/features/library/cardDpi';
import { desktop } from '@/shared/desktop';
import { cn } from '@/shared/utils';
import { errorMessage, formatShortDate, plural } from '@/shared/format';
import { useWorkspace } from '@/features/workspace/workspace';
import { historyStore } from '@/features/history/history.store';
import { renameCard, trashCard } from '@/features/library/cardActions';
import { outputStore } from '@/features/printing/output.store';
import { useStore } from '@/shared/store';
import { addCard, removeCard } from '@/features/workspace/workspace.store';
import { CardDeck3D } from '@/features/deck/CardDeck3D';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const RATING_LABELS: Record<DpiRating, string> = {
  sharp: 'Sharp',
  good: 'Good',
  soft: 'May look soft',
  blurry: 'May print blurry',
  unknown: 'Unknown',
};

interface CardInspectModalProps {
  deck: CardAsset[];
  activeCardId: string;
  onSelectCardId: (id: string) => void;
  onClose: () => void;
  onRenamed: (oldId: string, newId: string) => void;
  /** The card went to the Trash; `nextCardId` is its neighbour in the deck (null when none is left). */
  onTrashed: (card: CardAsset, nextCardId: string | null) => void;
}

const RENAME_INPUT_ID = 'inspect-rename';

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">{children}</kbd>;
}

/** Rename field for one card; it is keyed by card id, so its draft starts fresh for every card. */
function RenameForm({
  card,
  disabled,
  onRenamed,
  onPending,
}: {
  card: CardAsset;
  disabled: boolean;
  onRenamed: (oldId: string, newId: string) => void;
  /** True while a rename is in flight, including the moment the file's id swaps. */
  onPending: (pending: boolean) => void;
}) {
  const [draft, setDraft] = useState(card.displayName);
  const [error, submit, renaming] = useActionState(async (_previous: string | null, form: FormData) => {
    onPending(true);
    try {
      const name = String(form.get('name') ?? '').trim();
      if (!name || name === card.displayName) return null;
      onRenamed(card.id, await renameCard(card.id, name));
      return null;
    } catch (err) {
      return errorMessage(err);
    } finally {
      onPending(false);
    }
  }, null);
  const trimmed = draft.trim();
  const inputDisabled = disabled || renaming;
  const canSave = trimmed !== '' && trimmed !== card.displayName && !inputDisabled;

  return (
    <form action={submit} className="grid gap-1.5">
      <Label htmlFor={RENAME_INPUT_ID} className="text-[12px] text-muted-foreground">
        Rename file
      </Label>
      <div className="flex gap-1.5">
        <Input
          id={RENAME_INPUT_ID}
          name="name"
          className="h-8 rounded-lg text-[13px]"
          value={draft}
          disabled={inputDisabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${RENAME_INPUT_ID}-error` : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || !canSave)) e.preventDefault();
            if (e.key === 'Escape') {
              setDraft(card.displayName);
              e.currentTarget.blur();
            }
          }}
        />
        <Button type="submit" variant="outline" size="sm" className="h-8 rounded-lg text-[13px]" disabled={!canSave}>
          {renaming && <Loader2Icon className="size-3.5 animate-spin" />}
          Save
        </Button>
      </div>
      {error && (
        <p id={`${RENAME_INPUT_ID}-error`} className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function CardInspectModal({
  deck,
  activeCardId,
  onSelectCardId,
  onClose,
  onRenamed,
  onTrashed,
}: CardInspectModalProps) {
  const { settings, back, quantities, geometry } = useWorkspace();
  const history = useStore(historyStore);
  const busy = useStore(outputStore, (s) => s.busy !== null);
  const contentRef = useRef<HTMLDivElement>(null);

  const activeIndex = deck.findIndex((c) => c.id === activeCardId);
  const card = activeIndex >= 0 ? deck[activeIndex] : null;
  // Rename and in-modal trash swap the id themselves. An external delete should close instead
  // of leaving App holding an inspector for a card that is no longer in the deck.
  const holdInspector = useRef(false);
  const [holdVersion, setHoldVersion] = useState(0);
  const setHoldInspector = (hold: boolean) => {
    holdInspector.current = hold;
    if (!hold) setHoldVersion((version) => version + 1);
  };
  useEffect(() => {
    if (card || holdInspector.current) return;
    onClose();
  }, [card, holdVersion, onClose]);

  if (!card) return null;

  const quantity = quantities[card.id] ?? 0;
  const printed = history[card.id];
  const { effCardWidthMm, effCardHeightMm } = geometry;
  const { ratioDiff, oddRatio } = diagnoseFit(
    card,
    effCardWidthMm,
    effCardHeightMm,
    settings.imageFitMode,
    settings.autoRotateLandscape
  );
  const { dpi, rating } = cardDpi(card, effCardWidthMm, effCardHeightMm, settings);
  const lowRes = isLowDpi(rating);
  const target = recommendedPixels(effCardWidthMm, effCardHeightMm);

  const trash = async () => {
    const remaining = deck.filter((c) => c.id !== card.id);
    const next = remaining[Math.min(activeIndex, remaining.length - 1)] ?? null;
    setHoldInspector(true);
    try {
      if (await trashCard(card)) onTrashed(card, next?.id ?? null);
    } finally {
      setHoldInspector(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        // Escape in the rename field only resets the draft.
        if (details.reason === 'escape-key' && (details.event.target as HTMLElement | null)?.id === RENAME_INPUT_ID) {
          details.cancel();
          return;
        }
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        // Start on the deck so ← → and F work straight away. Closing returns focus to whatever opened it.
        initialFocus={() => contentRef.current?.querySelector<HTMLElement>('.cd3d') ?? true}
        className="grid h-[min(100%,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border bg-card text-card-foreground shadow-2xl md:grid-cols-[minmax(0,1.25fr)_minmax(0,320px)] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden"
      >
        <div className="studio-canvas flex min-w-0 flex-col items-center justify-center overflow-hidden border-b px-4 py-5 md:min-h-0 md:border-r md:border-b-0">
          <CardDeck3D
            cards={deck}
            activeIndex={activeIndex}
            backAsset={back}
            settings={settings}
            onIndexChange={(idx) => {
              const nextCard = deck[idx];
              if (nextCard) onSelectCardId(nextCard.id);
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4 p-5 md:min-h-0 md:overflow-y-auto">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <DialogTitle className="truncate font-heading text-[16px] font-medium">{card.displayName}</DialogTitle>
              <p className="truncate text-[12px] text-muted-foreground">{card.filename}</p>
            </div>
            <DialogClose render={<Button variant="ghost" size="icon-xs" className="rounded-lg" aria-label="Close" />}>
              <XIcon className="size-3.5" />
            </DialogClose>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-[12px]">
            <div className="rounded-lg border bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">Resolution</p>
              <p
                className={cn(
                  'mt-0.5 text-[13px] font-medium tabular-nums',
                  lowRes && 'text-amber-600 dark:text-amber-400'
                )}
              >
                {card.naturalWidth && card.naturalHeight
                  ? `${card.naturalWidth} × ${card.naturalHeight} px`
                  : 'Unknown'}
              </p>
            </div>
            <div className="rounded-lg border bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">Print sharpness</p>
              <p className="mt-0.5 text-[13px] font-medium tabular-nums">
                {dpi !== null ? (
                  <span className={lowRes ? 'text-amber-600 dark:text-amber-400' : ''}>
                    {dpi} dpi · {RATING_LABELS[rating]}
                  </span>
                ) : (
                  'Unknown'
                )}
              </p>
            </div>
          </div>

          {(lowRes || oddRatio) && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <div className="grid gap-0.5">
                {lowRes && (
                  <p>
                    Low resolution ({dpi} dpi), so it may print blurry. Use a larger image, ideally {target.width} ×{' '}
                    {target.height} px or more.
                  </p>
                )}
                {oddRatio && (
                  <p>
                    Aspect ratio differs by {ratioDiff.toFixed(1)}% (currently{' '}
                    {settings.imageFitMode === 'stretch' ? 'stretched' : 'padded'}, never cropped).
                  </p>
                )}
              </div>
            </div>
          )}

          <RenameForm key={card.id} card={card} disabled={busy} onRenamed={onRenamed} onPending={setHoldInspector} />

          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            {printed ? (
              <Badge
                variant="secondary"
                className="gap-1 rounded-full bg-emerald-600/10 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30"
              >
                <CheckIcon className="size-3" />
                Printed {plural(printed.count, 'time')} · {formatShortDate(printed.lastPrintedAt)}
              </Badge>
            ) : (
              <Badge variant="outline" className="rounded-full">
                Not printed yet
              </Badge>
            )}
            <div className="ml-auto flex items-center gap-1">
              {desktop && (
                <>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="rounded-lg"
                    onClick={() => void desktop!.revealCard(card.filename)}
                  >
                    <FolderOpenIcon className="size-3.5" />
                    Finder
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    className="rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void trash()}
                  >
                    <Trash2Icon className="size-3.5" />
                    Trash
                  </Button>
                </>
              )}
            </div>
          </div>

          <p className="text-[11px] leading-snug text-muted-foreground">
            Move cursor to tilt · Click card or press <Kbd>F</Kbd> to flip · <Kbd>←</Kbd> <Kbd>→</Kbd> to browse.
          </p>

          <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3">
            <span className="text-[12px] text-muted-foreground">
              {quantity > 0 ? `${quantity} ${quantity === 1 ? 'copy' : 'copies'} on sheets` : 'Not selected'}
            </span>
            <div className="flex items-center gap-1.5">
              {quantity > 0 ? (
                <>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="size-8 rounded-lg"
                    onClick={() => removeCard(card.id)}
                    aria-label="Remove one"
                  >
                    <MinusIcon className="size-3.5" />
                  </Button>
                  <span className="w-6 text-center text-[13px] font-medium tabular-nums">{quantity}</span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="size-8 rounded-lg"
                    onClick={() => addCard(card.id)}
                    aria-label="Add one more"
                  >
                    <PlusIcon className="size-3.5" />
                  </Button>
                </>
              ) : (
                <Button size="sm" className="rounded-full px-4" onClick={() => addCard(card.id)}>
                  <PlusIcon className="size-3.5" />
                  Add to sheets
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
