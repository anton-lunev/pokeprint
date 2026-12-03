import type { CardAsset } from '@/shared/types';
import { jsonOrThrow } from '@/shared/api';
import { folderHeaders } from '@/features/history/api';

export interface CardLibrary {
  cardsDir: string;
  back: CardAsset | null;
  cards: CardAsset[];
}

/**
 * The file's URL made unique per version (its mtime), and tied to the folder it came from: after a
 * folder switch the server refuses (409) to answer an old URL with a same-named file from the new folder.
 */
function withVersion(asset: CardAsset, folder?: string | null): CardAsset {
  const params = new URLSearchParams({ v: String(Math.round(asset.mtimeMs ?? 0)) });
  if (folder) params.set('folder', folder);
  return { ...asset, url: `${asset.url}${asset.url.includes('?') ? '&' : '?'}${params}` };
}

export async function fetchCardLibrary(): Promise<CardLibrary> {
  const res = await fetch('/api/cards');
  const data = await jsonOrThrow(res, 'Failed to list cards');
  const cardsDir = data.cardsDir as string;
  return {
    cardsDir,
    back: data.back ? withVersion(data.back, cardsDir) : null,
    cards: (data.cards as CardAsset[]).map((card) => withVersion(card, cardsDir)),
  };
}

export interface UploadResult {
  card: CardAsset;
  /** The folder already had this exact image (as `card`), so nothing was written. */
  duplicate: boolean;
}

/** Copies an image into the cards folder; `folder` (the one the page shows) guards against a folder switch. */
export async function uploadCardFile(
  file: File,
  role: 'front' | 'back' = 'front',
  folder?: string | null
): Promise<UploadResult> {
  const params = new URLSearchParams({ filename: file.name });
  if (role === 'back') params.set('role', 'back');
  const res = await fetch(`/api/cards/upload?${params}`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-PokePrint': '1',
      ...folderHeaders(folder),
    },
    body: file,
  });
  const { duplicate, ...card } = (await jsonOrThrow(res, 'Upload failed')) as CardAsset & { duplicate?: boolean };
  return { card: withVersion(card, folder), duplicate: duplicate === true };
}

export async function renameCardFile(
  id: string,
  newName: string,
  folder?: string | null
): Promise<{ oldId: string; card: CardAsset }> {
  const res = await fetch('/api/cards/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PokePrint': '1', ...folderHeaders(folder) },
    body: JSON.stringify({ id, newName }),
  });
  const data = await jsonOrThrow(res, 'Rename failed');
  return { oldId: data.oldId as string, card: withVersion(data.card as CardAsset, folder) };
}
