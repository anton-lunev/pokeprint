import { UploadIcon } from 'lucide-react';
import { useStore } from '@/shared/store';
import { fileDragStore } from './fileDrop';

/** Covers the window while image files are dragged over it; dropping anywhere imports them. */
export function FileDropOverlay() {
  const dragging = useStore(fileDragStore);
  if (!dragging) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 bg-background/80 p-3 backdrop-blur-sm">
      <div className="flex size-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary text-center">
        <UploadIcon className="size-6 text-foreground" />
        <p className="text-[14px] font-medium">Drop images or folders to import</p>
        <p className="text-[12px] text-muted-foreground">
          PNG, JPEG, or WebP · cards already in your library are not copied twice
        </p>
      </div>
    </div>
  );
}
