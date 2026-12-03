import { Menu } from '@base-ui/react/menu';
import { CheckIcon, ImagePlusIcon, MonitorIcon, MoonIcon, PlayIcon, RotateCcwIcon, SunIcon, XIcon } from 'lucide-react';
import { cn } from '@/shared/utils';
import { useStore } from '@/shared/store';
import { BACKDROPS, backdropsFor, type BackdropChoice } from '@/features/theme/backdrops';
import {
  canRemoveCustomBackdrops,
  customBackdropsStore,
  hideBuiltInBackdrop,
  pickCustomBackdrop,
  removeCustomBackdrop,
  restoreBuiltInBackdrops,
} from '@/features/theme/customBackdrops';
import { hiddenBackdropsStore, setBackdrop, useTheme, type Mode } from '@/features/theme/theme';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const THUMB =
  'backdrop-thumb relative aspect-[8/5] cursor-pointer overflow-hidden outline-none ring-1 ring-foreground/15 transition-shadow data-highlighted:ring-2 data-highlighted:ring-ring';
const CHECKED = 'data-checked:ring-2 data-checked:ring-primary';

function CheckBadge() {
  return (
    <Menu.RadioItemIndicator className="absolute right-0.5 bottom-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
      <CheckIcon className="size-2.5" strokeWidth={3} />
    </Menu.RadioItemIndicator>
  );
}

interface ThumbProps {
  value: BackdropChoice;
  label: string;
  image: string;
  /** A short loop: marked with a play badge. */
  animated?: boolean;
  /** What the × (and Delete) does; absent when it cannot be removed here. */
  onRemove?: () => void;
  removeTitle: string;
}

/** One backdrop in the picker. Picking it keeps the menu open; Delete, or the × on hover, removes it. */
function BackdropThumb({ value, label, image, animated, onRemove, removeTitle }: ThumbProps) {
  return (
    <div className="group/thumb relative">
      <Menu.RadioItem
        value={value}
        // Stays open, so backdrops can be tried one after another.
        closeOnClick={false}
        aria-label={onRemove ? `${label}. Press Delete to remove it` : label}
        title={label}
        className={cn(THUMB, CHECKED, 'block')}
        onKeyDown={(event) => {
          if (!onRemove || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
          event.preventDefault();
          onRemove();
        }}
      >
        <img src={image} alt="" draggable={false} loading="lazy" decoding="async" className="size-full object-cover" />
        {animated && (
          <span className="absolute top-0.5 left-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-black/55 text-white">
            <PlayIcon className="size-2 fill-current" />
          </span>
        )}
        <CheckBadge />
      </Menu.RadioItem>
      {onRemove && (
        // The mouse way to what Delete does on the item, so it stays out of the menu's keyboard order.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          title={removeTitle}
          onClick={onRemove}
          className="absolute -top-1 -right-1 z-20 grid size-4 place-items-center rounded-full bg-foreground text-background opacity-0 shadow-sm transition-opacity group-hover/thumb:opacity-100"
        >
          <XIcon className="size-2.5" strokeWidth={3} />
        </button>
      )}
    </div>
  );
}

/**
 * The plain backdrop, first in every row: no painting, only that mode's plain gradient (sky.css),
 * which the tile is a swatch of. It is always there, so it cannot be removed.
 */
function PlainThumb({ mode, modeName }: { mode: Mode; modeName: string }) {
  return (
    <Menu.RadioItem
      value="none"
      closeOnClick={false}
      aria-label={`Plain, ${modeName}`}
      title="Plain: no painting"
      data-mode={mode}
      className={cn(THUMB, CHECKED, 'backdrop-plain grid place-items-center text-[10px] font-medium')}
    >
      Plain
      <CheckBadge />
    </Menu.RadioItem>
  );
}

/**
 * One row of backdrops for light mode or for dark mode: the plain one, the built-in paintings
 * left, any the user added, and Add.
 */
function BackdropRow({ mode, value, showing }: { mode: Mode; value: BackdropChoice; showing: boolean }) {
  const custom = useStore(customBackdropsStore)?.[mode] ?? [];
  const hidden = useStore(hiddenBackdropsStore);
  const builtIn = backdropsFor(mode, hidden);
  const hiddenCount = backdropsFor(mode).length - builtIn.length;
  const Icon = mode === 'light' ? SunIcon : MoonIcon;
  const name = mode === 'light' ? 'Light' : 'Dark';
  const modeName = `${name.toLowerCase()} mode`;
  return (
    <DropdownMenuGroup>
      {/* Spacing, the tiles' inset and their corners come from the menu tokens in sky.css. */}
      <DropdownMenuLabel className="backdrop-label flex items-center gap-1.5">
        <Icon className="size-3" />
        <span>{name} backdrop</span>
        {showing && <span className="ml-auto text-[10px] font-normal text-muted-foreground/80">Showing now</span>}
      </DropdownMenuLabel>
      <Menu.RadioGroup
        value={value}
        onValueChange={(id: BackdropChoice) => setBackdrop(mode, id)}
        className="backdrop-grid grid grid-cols-4"
      >
        <PlainThumb mode={mode} modeName={modeName} />
        {builtIn.map((id) => (
          <BackdropThumb
            key={id}
            value={id}
            label={`${BACKDROPS[id].label}, ${modeName}`}
            image={BACKDROPS[id].thumb}
            animated={Boolean(BACKDROPS[id].video)}
            onRemove={() => hideBuiltInBackdrop(mode, id)}
            removeTitle="Remove"
          />
        ))}
        {custom.map((backdrop) => (
          <BackdropThumb
            key={backdrop.id}
            value={backdrop.id}
            label={`${backdrop.label}, ${modeName}`}
            image={backdrop.image}
            // Only the desktop app can move a file to the Trash.
            onRemove={canRemoveCustomBackdrops ? () => void removeCustomBackdrop(mode, backdrop) : undefined}
            removeTitle="Move to Trash"
          />
        ))}
        {/* Copies the image into the cards folder (Backdrops/Light or Backdrops/Dark) and shows it. */}
        <Menu.Item
          aria-label={`Add your own ${name.toLowerCase()} backdrop`}
          title="Add your own image"
          onClick={() => pickCustomBackdrop(mode)}
          // Not a picture, so no ring: when highlighted, the dashed outline gives way to a soft fill.
          className="backdrop-thumb grid aspect-[8/5] cursor-pointer place-items-center border border-dashed border-foreground/30 text-muted-foreground outline-none transition-colors data-highlighted:border-transparent data-highlighted:bg-accent data-highlighted:text-foreground"
        >
          <ImagePlusIcon className="size-4" />
        </Menu.Item>
      </Menu.RadioGroup>
      {hiddenCount > 0 && (
        <Menu.Item
          closeOnClick={false}
          onClick={() => restoreBuiltInBackdrops(mode)}
          className="flex cursor-pointer items-center gap-1.5 px-(--menu-inset) text-[12px] text-muted-foreground outline-none data-highlighted:bg-accent data-highlighted:text-foreground"
        >
          <RotateCcwIcon className="size-3" />
          Bring back {hiddenCount === 1 ? 'the removed painting' : `${hiddenCount} removed paintings`}
        </Menu.Item>
      )}
    </DropdownMenuGroup>
  );
}

export function ThemeToggle() {
  const { theme, setTheme, resolvedTheme, backdrops } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Change theme"
            className="titlebar-pill titlebar-icon relative"
          />
        }
      >
        <SunIcon className="scale-100 rotate-0 transition-transform dark:scale-0 dark:-rotate-90" />
        <MoonIcon className="absolute scale-0 rotate-90 transition-transform dark:scale-100 dark:rotate-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light" closeOnClick>
              <SunIcon />
              Light
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark" closeOnClick>
              <MoonIcon />
              Dark
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system" closeOnClick>
              <MonitorIcon />
              System
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <BackdropRow mode="light" value={backdrops.light} showing={resolvedTheme === 'light'} />
        <BackdropRow mode="dark" value={backdrops.dark} showing={resolvedTheme === 'dark'} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
