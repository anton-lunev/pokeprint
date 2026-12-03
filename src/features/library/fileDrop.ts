import { createStore } from '@/shared/store';
import { importFiles } from './library.store';

/** Set while something dragged from inside the page (an image, say) is in flight; only outside files import. */
let draggingFromPage = false;
const hasFiles = (event: DragEvent) => !draggingFromPage && (event.dataTransfer?.types.includes('Files') ?? false);

/** Reads every file inside a dropped folder, including subfolders. */
async function filesIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return new Promise((resolve) =>
      (entry as FileSystemFileEntry).file(
        (f) => resolve([f]),
        () => resolve([])
      )
    );
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  // readEntries hands out a folder in batches; an empty batch means done.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (batch.length === 0) break;
    children.push(...batch);
  }
  const nested = await Promise.all(children.filter((c) => !c.name.startsWith('.')).map(filesIn));
  return nested.flat();
}

/** The dropped files, with dropped folders opened up. Entries must be taken while the drop event runs. */
async function droppedFiles(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.()).filter((e) => e != null);
  if (entries.length === 0) return [...data.files];
  return (await Promise.all(entries.map(filesIn))).flat();
}

/**
 * True while files are dragged over the window. Dropping them anywhere imports them; the window
 * swallows every file drop, so a stray one never navigates the page (or the desktop app) away.
 */
export const fileDragStore = createStore(false, {
  start: () => {
    // dragenter/dragleave fire for every element under the pointer, so a counter — not
    // relatedTarget — is what tells us the pointer actually left the window.
    let depth = 0;
    const hide = () => {
      depth = 0;
      fileDragStore.set(false);
    };
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      fileDragStore.set(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      if (depth === 0) depth = 1;
      fileDragStore.set(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (depth === 0) return;
      depth -= 1;
      const outside =
        event.clientX <= 0 ||
        event.clientY <= 0 ||
        event.clientX >= window.innerWidth ||
        event.clientY >= window.innerHeight;
      if (depth === 0 || outside) hide();
    };
    const onDrop = (event: DragEvent) => {
      const internal = draggingFromPage;
      const transfer = event.dataTransfer;
      depth = 0;
      draggingFromPage = false;
      fileDragStore.set(false);
      if (internal || !transfer?.types.includes('Files')) return;
      event.preventDefault();
      void droppedFiles(transfer).then(importFiles);
    };
    const onDragStart = () => {
      draggingFromPage = true;
    };
    // A drag that ends, or the window losing focus, leaves no page drag or file drag behind.
    const endDrag = () => {
      draggingFromPage = false;
      hide();
    };
    window.addEventListener('dragstart', onDragStart);
    window.addEventListener('dragend', endDrag);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('blur', endDrag);
    return () => {
      draggingFromPage = false;
      depth = 0;
      window.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('dragend', endDrag);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('blur', endDrag);
    };
  },
});
