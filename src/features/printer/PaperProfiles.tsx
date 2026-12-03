import { useId, useState } from 'react';
import { CopyPlusIcon, MoreHorizontalIcon, PencilIcon, SaveIcon, Trash2Icon } from 'lucide-react';
import { useStore } from '@/shared/store';
import { useWorkspace } from '@/features/workspace/workspace';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isProfileModified, suggestProfileName } from './profiles';
import { apply, profilesStore, remove, rename, saveNew, updateActive } from './profiles.store';

type NameDialog = { mode: 'new' | 'rename'; initial: string; key: number };

export function PaperProfiles() {
  const { settings, queuePrinter } = useWorkspace();
  const { profiles, activeId } = useStore(profilesStore);
  const selectId = useId();
  const inputId = useId();
  const [dialogOpen, setDialogOpen] = useState(false);
  // Kept after closing so the dialog doesn't go blank while it fades out.
  const [dialog, setDialog] = useState<NameDialog>({ mode: 'new', initial: '', key: 0 });

  const active = profiles.find((p) => p.id === activeId) ?? null;
  const edited = active !== null && isProfileModified(active, settings);
  // A null item lets "No profile" be picked from the list, not only shown as a placeholder.
  const items = [{ value: null, label: 'No profile' }, ...profiles.map((p) => ({ value: p.id, label: p.name }))];

  const openDialog = (mode: NameDialog['mode']) => {
    const initial = mode === 'rename' && active ? active.name : suggestProfileName(settings, queuePrinter);
    setDialog((prev) => ({ mode, initial, key: prev.key + 1 }));
    setDialogOpen(true);
  };

  const submitName = (name: string) => {
    if (!name.trim()) return;
    if (dialog.mode === 'rename' && active) rename(active.id, name);
    else saveNew(name);
    setDialogOpen(false);
  };

  return (
    <div className="grid gap-1.5">
      <div className="flex h-5 items-center justify-between gap-2">
        <Label htmlFor={selectId} className="text-[12px] text-muted-foreground">
          Paper profile
        </Label>
        {edited && (
          <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            Edited
            <Button variant="ghost" size="xs" className="h-5 rounded-md px-1.5 text-[12px]" onClick={updateActive}>
              Update
            </Button>
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <Select items={items} value={activeId} onValueChange={(id) => apply(id)}>
          <SelectTrigger id={selectId} className="h-8 w-full min-w-0 flex-1 rounded-lg bg-card text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {items.map((item) => (
                <SelectItem key={item.value ?? ''} value={item.value} className="text-[13px]">
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="outline" size="icon" className="shrink-0 rounded-lg" aria-label="Profile actions" />
            }
          >
            <MoreHorizontalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openDialog('new')}>
              <CopyPlusIcon />
              Save as new…
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!edited} onClick={updateActive}>
              <SaveIcon />
              Save changes
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!active} onClick={() => openDialog('rename')}>
              <PencilIcon />
              Rename…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={!active} onClick={() => active && remove(active.id)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {profiles.length === 0 && (
        <p className="text-[12px] leading-snug text-muted-foreground">
          Save this setup for each paper you use, e.g. Glossy 300 gsm · rear tray.
        </p>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="w-[min(92vw,360px)] rounded-2xl bg-card p-5 shadow-xl ring-1 ring-border">
          <form
            key={dialog.key}
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submitName(String(new FormData(event.currentTarget).get('name') ?? ''));
            }}
          >
            <DialogTitle className="text-[15px] font-medium">
              {dialog.mode === 'rename' ? 'Rename profile' : 'Save paper profile'}
            </DialogTitle>
            <div className="grid gap-1.5">
              <Label htmlFor={inputId} className="text-[12px] text-muted-foreground">
                Name
              </Label>
              <Input
                id={inputId}
                name="name"
                defaultValue={dialog.initial}
                required
                maxLength={60}
                autoComplete="off"
                // Selected, so typing replaces the suggestion but it can also be kept with Enter.
                onFocus={(event) => event.currentTarget.select()}
                className="text-[13px]"
              />
              {dialog.mode === 'new' && (
                <p className="text-[12px] leading-snug text-muted-foreground">
                  Saves the paper, layout, back offset and printer settings.
                </p>
              )}
            </div>
            <div className="mt-1 flex justify-end gap-2">
              <DialogClose render={<Button type="button" variant="outline" size="sm" className="rounded-lg" />}>
                Cancel
              </DialogClose>
              <Button type="submit" size="sm" className="rounded-lg">
                {dialog.mode === 'rename' ? 'Rename' : 'Save'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
