import { PanelLeftCloseIcon, PanelRightCloseIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface PanelCollapseButtonProps {
  side: 'left' | 'right';
  /** What the panel is called, for the label: "Hide cards". */
  name: string;
  onCollapse: () => void;
}

/** Tucks a docked side panel away; the title bar then offers it back. */
export function PanelCollapseButton({ side, name, onCollapse }: PanelCollapseButtonProps) {
  const Icon = side === 'left' ? PanelLeftCloseIcon : PanelRightCloseIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-7 shrink-0 rounded-lg text-muted-foreground"
            onClick={onCollapse}
            aria-label={`Hide ${name}`}
          />
        }
      >
        <Icon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>Hide {name}</TooltipContent>
    </Tooltip>
  );
}
