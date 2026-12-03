import { toast } from 'sonner';
import { z } from 'zod';
import { desktop } from '@/shared/desktop';
import { jsonOrThrow } from '@/shared/api';
import { errorMessage } from '@/shared/format';
import { createStore, reuseList } from '@/shared/store';
import {
  BACKDROPS,
  backdropsFor,
  isCustomBackdrop,
  type BackdropChoice,
  type BackdropId,
  type CustomBackdropId,
} from './backdrops';
import { backdropStore, hiddenBackdropsStore, setBackdrop, type Mode } from './theme';

/**
 * Backdrops the user added. They are files in the cards folder, Backdrops/Light and
 * Backdrops/Dark, so they travel with the cards; an image dropped there by hand shows up too.
 */
export interface CustomBackdrop {
  id: CustomBackdropId;
  filename: string;
  label: string;
  /** Unique per version of the file, so a replaced image is fetched again. */
  image: string;
}

export type CustomBackdrops = Record<Mode, CustomBackdrop[]>;

const fileSchema = z.object({ filename: z.string().min(1), url: z.string().min(1), mtimeMs: z.number() });
const listSchema = z.object({ light: z.array(fileSchema), dark: z.array(fileSchema) });
/** The image types the cards folder takes (see the server's IMAGE_MIME_TYPES). */
const ACCEPT = 'image/png,image/jpeg,image/webp';

function toBackdrop({ filename, url, mtimeMs }: z.infer<typeof fileSchema>): CustomBackdrop {
  return {
    id: `custom:${filename}`,
    filename,
    label: filename.replace(/\.[^.]+$/, ''),
    image: `${url}?v=${Math.round(mtimeMs)}`,
  };
}

/** Same items as before keep their objects, so a refresh that finds nothing new re-renders nothing. */
function merge(prev: CustomBackdrop[] | undefined, next: CustomBackdrop[]): CustomBackdrop[] {
  const old = new Map(prev?.map((item) => [item.image, item]));
  return reuseList(
    prev,
    next.map((item) => old.get(item.image) ?? item)
  );
}

/** null until the folder has been read once. */
export const customBackdropsStore = createStore<CustomBackdrops | null>(null, {
  init: () => void refreshCustomBackdrops(),
  // Images may be added to the folder by hand while the app is in the background.
  start: () => {
    const onFocus = () => void refreshCustomBackdrops();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  },
});

let refreshSeq = 0;

/** Re-reads Backdrops/Light and Backdrops/Dark. A chosen backdrop whose file is gone is replaced (see fallbackBackdrop). */
export async function refreshCustomBackdrops(): Promise<void> {
  const seq = ++refreshSeq;
  try {
    const res = await fetch('/api/cards/backdrops');
    const list = listSchema.parse(await jsonOrThrow(res, 'Could not read the backdrops'));
    if (seq !== refreshSeq) return;
    customBackdropsStore.set((prev) => {
      const light = merge(prev?.light, list.light.map(toBackdrop));
      const dark = merge(prev?.dark, list.dark.map(toBackdrop));
      return prev && light === prev.light && dark === prev.dark ? prev : { light, dark };
    });
    const found = customBackdropsStore.get()!;
    const chosen = backdropStore.get();
    for (const mode of ['light', 'dark'] as const) {
      const id = chosen[mode];
      if (isCustomBackdrop(id) && !found[mode].some((item) => item.id === id))
        setBackdrop(mode, fallbackBackdrop(mode));
    }
  } catch {
    // The built-in paintings still work; an added backdrop simply is not offered.
    if (seq === refreshSeq) customBackdropsStore.set((prev) => prev ?? { light: [], dark: [] });
  }
}

/** What a mode shows once its backdrop is removed: the first painting still offered, or the plain backdrop. */
function fallbackBackdrop(mode: Mode, except?: BackdropChoice): BackdropChoice {
  const builtIn = backdropsFor(mode, hiddenBackdropsStore.get()).find((id) => id !== except);
  const added = customBackdropsStore.get()?.[mode].find((item) => item.id !== except);
  return builtIn ?? added?.id ?? 'none';
}

/**
 * Takes a built-in painting out of the picker. It ships with the app, so it is only hidden, and
 * can be brought back (with Undo, or restoreBuiltInBackdrops).
 */
export function hideBuiltInBackdrop(mode: Mode, id: BackdropId): void {
  const hiddenBefore = hiddenBackdropsStore.get();
  const chosenBefore = backdropStore.get()[mode];
  hiddenBackdropsStore.set([...hiddenBefore, id]);
  if (chosenBefore === id) setBackdrop(mode, fallbackBackdrop(mode, id));
  toast(`Removed "${BACKDROPS[id].label}"`, {
    action: {
      label: 'Undo',
      onClick: () => {
        hiddenBackdropsStore.set((hidden) => hidden.filter((other) => other !== id));
        if (chosenBefore === id) setBackdrop(mode, id);
      },
    },
  });
}

/** Puts every built-in painting for `mode` back in the picker. */
export function restoreBuiltInBackdrops(mode: Mode): void {
  const offered = new Set(backdropsFor(mode));
  hiddenBackdropsStore.set((hidden) => hidden.filter((id) => !offered.has(id)));
}

/** The added backdrop `id` names, once the folder has been read; undefined while it has not. */
export function findCustomBackdrop(
  list: CustomBackdrops | null,
  mode: Mode,
  id: BackdropChoice
): CustomBackdrop | null | undefined {
  if (!list) return undefined;
  return list[mode].find((item) => item.id === id) ?? null;
}

async function uploadBackdrop(mode: Mode, file: File): Promise<CustomBackdrop> {
  const params = new URLSearchParams({ mode, filename: file.name });
  const res = await fetch(`/api/cards/backdrops/upload?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-PokePrint': '1' },
    body: file,
  });
  return toBackdrop(fileSchema.parse(await jsonOrThrow(res, 'Could not add the backdrop')));
}

/** Asks for an image, copies it into the folder for `mode` and shows it there. */
export function pickCustomBackdrop(mode: Mode): void {
  // Outside React: the menu that asked may close before the file is chosen. It stays in the page
  // while the dialog is open, so its change event is sure to arrive.
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void addCustomBackdrop(mode, file);
    input.remove();
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.append(input);
  input.click();
}

async function addCustomBackdrop(mode: Mode, file: File): Promise<void> {
  try {
    const added = await uploadBackdrop(mode, file);
    await refreshCustomBackdrops();
    setBackdrop(mode, added.id);
  } catch (err) {
    toast.error('Could not add the backdrop', { description: errorMessage(err) });
  }
}

/** Only the desktop app can move files to the Trash. */
export const canRemoveCustomBackdrops = desktop !== null;

/** Moves an added backdrop to the Trash; if the mode was showing it, it shows the next one offered. */
export async function removeCustomBackdrop(mode: Mode, backdrop: CustomBackdrop): Promise<void> {
  if (!desktop) return;
  try {
    await desktop.trashBackdrop(mode, backdrop.filename);
    if (backdropStore.get()[mode] === backdrop.id) setBackdrop(mode, fallbackBackdrop(mode, backdrop.id));
    await refreshCustomBackdrops();
    toast(`Moved "${backdrop.label}" to Trash`);
  } catch (err) {
    toast.error('Could not remove the backdrop', { description: errorMessage(err) });
  }
}
