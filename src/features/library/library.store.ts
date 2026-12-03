import { toast } from 'sonner';
import type { CardAsset } from '@/shared/types';
import { fetchCardLibrary, renameCardFile, uploadCardFile } from '@/features/library/api';
import { errorMessage, plural } from '@/shared/format';
import {
  fetchImageBytes,
  getImageMetadata,
  prepareCardImageBytes,
  type LoadedImageMeta,
  type PrepareCardImageOptions,
} from '@/features/printing/imageProcessing';
import { createStore, reuseList } from '@/shared/store';
import { addMany, keepOnly } from '@/features/workspace/workspace.store';

export interface LibraryState {
  cards: CardAsset[];
  back: CardAsset | null;
  cardsDir: string | null;
  loading: boolean;
  /** Imports still running; several can overlap (e.g. two drops). */
  uploads: number;
}

export const libraryStore = createStore<LibraryState>(
  { cards: [], back: null, cardsDir: null, loading: true, uploads: 0 },
  {
    init: () => void refreshLibrary(),
    start: () => {
      const onFocus = () => void refreshLibrary();
      window.addEventListener('focus', onFocus);
      window.addEventListener('paste', onPaste);
      return () => {
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('paste', onPaste);
      };
    },
  }
);

const metaCache = new Map<string, LoadedImageMeta>();
const bytesCache = new Map<string, { bytes: Uint8Array; mimeType: string }>();

async function withMeta(asset: CardAsset): Promise<CardAsset> {
  const cached = metaCache.get(asset.url);
  if (cached) return { ...asset, ...cached };
  try {
    const meta = await getImageMetadata(asset.url);
    metaCache.set(asset.url, meta);
    return { ...asset, ...meta };
  } catch {
    return asset;
  }
}

function sameAsset(a: CardAsset, b: CardAsset): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof CardAsset>;
  return [...keys].every((key) => a[key] === b[key]);
}

let refreshSeq = 0;

/**
 * Makes any refresh still in flight drop its (now outdated) result. If that was the first load,
 * a new one is started so the library does not stay in its loading state.
 */
function invalidateRefresh(): void {
  refreshSeq += 1;
  if (libraryStore.get().loading) void refreshLibrary();
}

function pruneCaches(liveUrls: Set<string | undefined>): void {
  for (const cache of [metaCache, bytesCache]) {
    for (const url of cache.keys()) {
      if (!liveUrls.has(url)) cache.delete(url);
    }
  }
}

/**
 * Re-reads the cards folder. The first load (at start, or after a folder switch) also drops
 * selected cards whose files are gone, whichever refresh call it turns out to be.
 */
export async function refreshLibrary(): Promise<void> {
  const seq = ++refreshSeq;
  try {
    const lib = await fetchCardLibrary();
    // Forget sizes and bytes of files that are gone (URLs carry the file's mtime, so edits count as gone).
    pruneCaches(new Set([...lib.cards.map((c) => c.url), lib.back?.url]));
    const [back, cards] = await Promise.all([
      lib.back ? withMeta(lib.back) : null,
      Promise.all(lib.cards.map(withMeta)),
    ]);
    if (seq !== refreshSeq) return;
    const firstLoad = libraryStore.get().loading;
    libraryStore.set((prev) => {
      // Keep the old objects for unchanged cards, so a refresh that finds nothing new re-renders nothing.
      const old = new Map(prev.cards.map((c) => [c.id, c]));
      const merged = cards.map((c) => {
        const p = old.get(c.id);
        return p && sameAsset(p, c) ? p : c;
      });
      const nextCards = reuseList(prev.cards, merged);
      const nextBack = back && prev.back && sameAsset(prev.back, back) ? prev.back : back;
      if (nextCards === prev.cards && nextBack === prev.back && lib.cardsDir === prev.cardsDir) return prev;
      return { ...prev, cards: nextCards, back: nextBack, cardsDir: lib.cardsDir };
    });
    if (firstLoad) keepOnly(new Set(cards.map((c) => c.id)));
  } catch (err) {
    if (seq === refreshSeq) toast.error('Could not load cards', { description: errorMessage(err) });
  } finally {
    if (seq === refreshSeq) libraryStore.set((prev) => (prev.loading ? { ...prev, loading: false } : prev));
  }
}

/** Forgets everything cached for the old cards folder (no other state). */
export function resetLibrary(): void {
  libraryStore.set((prev) => ({ ...prev, loading: true }));
  bytesCache.clear();
  metaCache.clear();
}

/** Card image bytes, cached by URL, prepared for the PDF. */
export async function prepareCardImage(asset: CardAsset, options: PrepareCardImageOptions) {
  let entry = bytesCache.get(asset.url);
  if (!entry) {
    if (bytesCache.size > 40) bytesCache.clear();
    entry = await fetchImageBytes(asset.url);
    bytesCache.set(asset.url, entry);
  }
  return prepareCardImageBytes(entry.bytes, entry.mimeType, options);
}

async function trackUpload<T>(task: () => Promise<T>): Promise<T> {
  libraryStore.set((prev) => ({ ...prev, uploads: prev.uploads + 1 }));
  try {
    return await task();
  } finally {
    libraryStore.set((prev) => ({ ...prev, uploads: prev.uploads - 1 }));
  }
}

const ALLOWED_EXT = /\.(png|jpe?g|webp)$/i;
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** What the file picker offers. */
export const IMPORT_ACCEPT = [...ALLOWED_MIMES].join(',');

const isSupported = (file: File) => ALLOWED_MIMES.has(file.type) || ALLOWED_EXT.test(file.name);

/**
 * Imports the supported images among `files` (from the picker, a drop or a paste), skipping the rest with a note.
 * Images the folder already has are not copied again; their existing cards are selected instead.
 */
export function importFiles(files: readonly File[]): void {
  if (files.length === 0) return;
  const supported = files.filter(isSupported);
  const skipped = files.length - supported.length;
  if (skipped > 0) {
    toast.warning(`Skipped ${plural(skipped, 'unsupported file')}`, {
      description: 'Only PNG, JPEG, and WebP images can be imported.',
    });
  }
  if (supported.length > 0) void importCards(supported);
}

/** Imports card images one by one; whatever succeeded is kept and selected even if a later file fails. */
function importCards(files: File[]): Promise<void> {
  return trackUpload(async () => {
    const added: CardAsset[] = [];
    const duplicates: CardAsset[] = [];
    let failure: unknown = null;
    for (const file of files) {
      try {
        const { card, duplicate } = await uploadCardFile(file, 'front', libraryStore.get().cardsDir);
        (duplicate ? duplicates : added).push(card);
      } catch (err) {
        failure = err;
        break;
      }
    }
    if (added.length > 0) await refreshLibrary();
    addMany([...added, ...duplicates].map((a) => a.id));
    if (added.length > 0) toast.success(`Imported ${plural(added.length, 'card')}`);
    if (duplicates.length > 0) {
      const names = [...new Set(duplicates.map((c) => c.displayName))];
      toast.info(
        duplicates.length === 1
          ? 'Already in your library'
          : `${duplicates.length} images were already in your library`,
        {
          description: `${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''} — selected instead of copied again.`,
        }
      );
    }
    if (failure) toast.error('Import failed', { description: errorMessage(failure) });
  });
}

/** Clipboard images arrive as "image.png"; give them a name that reads as a card. */
function namePasted(file: File): File {
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file;
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png';
  return new File([file], `Pasted card.${ext}`, { type: file.type, lastModified: file.lastModified });
}

/** Cmd+V anywhere imports copied images; text pastes into a field are left alone. */
function onPaste(event: ClipboardEvent): void {
  const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) return;
  event.preventDefault();
  importFiles(files.map(namePasted));
}

export function replaceBack(file: File): Promise<void> {
  return trackUpload(async () => {
    try {
      await uploadCardFile(file, 'back', libraryStore.get().cardsDir);
      const old = libraryStore.get().back;
      if (old) bytesCache.delete(old.url);
      await refreshLibrary();
      toast.success('Updated card back');
    } catch (err) {
      toast.error('Could not update back image', { description: errorMessage(err) });
    }
  });
}

/** Renames a card's file and its entry in the library (no other state); returns the old and new ids. */
export async function renameInLibrary(id: string, newName: string): Promise<CardAsset & { oldId: string }> {
  const { oldId, card: updated } = await renameCardFile(id, newName, libraryStore.get().cardsDir);
  // A refresh that started before the rename would bring the old name back.
  invalidateRefresh();
  // Same file under a new name: move its cached size and bytes so the follow-up refresh does not re-read it.
  const oldUrl = libraryStore.get().cards.find((c) => c.id === oldId)?.url;
  const meta = oldUrl ? metaCache.get(oldUrl) : undefined;
  const bytes = oldUrl ? bytesCache.get(oldUrl) : undefined;
  if (oldUrl) bytesCache.delete(oldUrl);
  if (meta) metaCache.set(updated.url, meta);
  if (bytes) bytesCache.set(updated.url, bytes);
  libraryStore.set((prev) => ({
    ...prev,
    cards: prev.cards.map((c) => (c.id === oldId ? { ...updated, ...meta } : c)),
  }));
  return { ...updated, oldId };
}

/** Removes a trashed card from the library and its caches (no other state). */
export function removeFromLibrary(card: CardAsset): void {
  // A refresh that read the folder before the card went would bring it back.
  invalidateRefresh();
  bytesCache.delete(card.url);
  metaCache.delete(card.url);
  libraryStore.set((prev) => ({ ...prev, cards: prev.cards.filter((c) => c.id !== card.id) }));
}

let openImportPicker: (() => void) | null = null;

/** Ref callback for the hidden import <input>: lets the app menu open it. */
export function registerImportInput(input: HTMLInputElement): () => void {
  openImportPicker = () => input.click();
  return () => {
    openImportPicker = null;
  };
}

export function requestImport(): void {
  openImportPicker?.();
}

let openBackPicker: (() => void) | null = null;

/** Ref callback for the hidden back-image <input>: whoever reports a missing back can open it. */
export function registerBackInput(input: HTMLInputElement): () => void {
  const onChange = () => {
    const file = input.files?.[0];
    if (file) void replaceBack(file);
    input.value = '';
  };
  input.addEventListener('change', onChange);
  openBackPicker = () => input.click();
  return () => {
    input.removeEventListener('change', onChange);
    openBackPicker = null;
  };
}

/** Asks for the image to print on the backs (it replaces the folder's current one). */
export function requestBack(): void {
  openBackPicker?.();
}
