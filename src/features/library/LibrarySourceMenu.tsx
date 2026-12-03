import { ChevronDownIcon, FolderInputIcon, FolderOpenIcon, TriangleAlertIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { desktop } from '@/shared/desktop';
import { useWorkspace } from '@/features/workspace/workspace';
import { requestBack } from './library.store';

function shortFolderPath(fullPath: string): string {
  const parts = fullPath.split('/').filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join('/')}`;
}

/**
 * The panel's title, and the menu for where its cards come from: the folder they are read from and
 * the image printed on their backs. Both are set once and then left alone, so they live here
 * rather than in a bar of their own.
 */
export function LibrarySourceMenu() {
  const { back, cardsDir, loading } = useWorkspace();
  const missingBack = !back && !loading;

  return (
    <DropdownMenu>
      <h2 className="shrink-0 text-[14px] font-medium">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              // Pulled left by its padding, so the word stays on the panel's margin.
              className="-ml-1.5 h-7 gap-0.5 rounded-lg px-1.5 text-[14px] font-medium"
            />
          }
        >
          Cards
          <span className="sr-only">: card back and folder</span>
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
      </h2>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-[12px] text-muted-foreground">Card back</DropdownMenuLabel>
          <DropdownMenuItem onClick={requestBack} className="gap-2.5">
            {back ? (
              <img
                src={back.url}
                alt=""
                draggable={false}
                className="h-9 rounded-[3px] shadow-2xs ring-1 ring-border"
              />
            ) : (
              <span className="flex h-9 w-[26px] shrink-0 items-center justify-center rounded-[3px] border border-dashed border-destructive/50">
                <TriangleAlertIcon className="size-3.5 text-destructive" />
              </span>
            )}
            <span className="grid min-w-0">
              <span>{back ? 'Replace back image…' : 'Add back image…'}</span>
              <span
                className={missingBack ? 'text-[11px] text-destructive' : 'truncate text-[11px] text-muted-foreground'}
              >
                {back ? back.filename : 'Missing: backs can’t be printed'}
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {cardsDir && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[12px] text-muted-foreground">Cards folder</DropdownMenuLabel>
              <p className="truncate px-2 pb-1.5 text-[12px]" title={cardsDir}>
                {shortFolderPath(cardsDir)}
              </p>
              {desktop && (
                <>
                  <DropdownMenuItem onClick={() => void desktop!.revealCardsFolder()}>
                    <FolderOpenIcon className="size-3.5 text-muted-foreground" />
                    Show in Finder
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void desktop!.chooseCardsFolder()}>
                    <FolderInputIcon className="size-3.5 text-muted-foreground" />
                    Choose another folder…
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
