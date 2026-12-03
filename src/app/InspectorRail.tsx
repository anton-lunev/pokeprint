import { Activity, type ReactNode } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { ActivityIcon, BarChart3Icon, PrinterIcon, SlidersHorizontalIcon } from 'lucide-react';
import { cn } from '@/shared/utils';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PanelCollapseButton } from '@/shared/components/PanelCollapseButton';
import { Separator } from '@/components/ui/separator';
import { floatingScroll, floatingTop, padForBars, trackTopBar } from '@/shared/floatingBars';
import { PrinterPanel } from '@/features/printer/PrinterPanel';
import { QueuePanel } from '@/features/printer/QueuePanel';
import { TONE_DOT, type Tone } from '@/features/printer/queue';
import { usePrinterStatus } from '@/features/printer/usePrinterStatus';
import { PrintPanel } from '@/features/printing/PrintPanel';
import { SettingsPanel } from '@/features/sheets/SettingsPanel';
import { UsagePanel } from '@/features/stats/UsagePanel';

export type RailTab = 'print' | 'queue' | 'setup' | 'stats';

const RAIL_TABS: Array<{ id: RailTab; label: string; icon: typeof PrinterIcon }> = [
  { id: 'print', label: 'Print', icon: PrinterIcon },
  { id: 'queue', label: 'Queue', icon: ActivityIcon },
  { id: 'setup', label: 'Setup', icon: SlidersHorizontalIcon },
  { id: 'stats', label: 'Stats', icon: BarChart3Icon },
];

/** Badge on the Queue tab: a job count while printing, otherwise a status dot when something needs a look. */
function QueueTabBadge() {
  const { pill, activeJobs, queueError, sendingLabel } = usePrinterStatus();
  if (activeJobs > 0) {
    return (
      <span className="pop-x rounded-full bg-sky-500/15 px-1.5 text-[10px] font-semibold tabular-nums text-sky-600 dark:text-sky-400">
        {activeJobs}
      </span>
    );
  }
  let tone: Tone | null = null;
  if (sendingLabel) tone = 'printing';
  else if (queueError || pill?.tone === 'error') tone = 'error';
  else if (pill?.tone === 'warning') tone = 'warning';
  return tone ? <span className={cn('pop-x size-1.5 shrink-0 rounded-full', TONE_DOT[tone])} /> : null;
}

interface InspectorRailProps {
  tab: RailTab;
  onTabChange: (tab: RailTab) => void;
  /** Tucks the docked panel away; absent while the panel slides over the canvas. */
  onCollapse?: () => void;
}

/** Right rail: Print / Queue / Setup tabs. Hidden tabs keep their state (scroll, open sections) via <Activity>. */
export function InspectorRail({ tab, onTabChange, onCollapse }: InspectorRailProps) {
  const panels: Record<RailTab, ReactNode> = {
    print: <PrintPanel onOpenQueueTab={() => onTabChange('queue')} />,
    queue: <QueuePanel />,
    setup: (
      <div className="grid gap-5">
        <PrinterPanel />
        <Separator />
        <SettingsPanel />
      </div>
    ),
    stats: <UsagePanel />,
  };

  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value: RailTab) => onTabChange(value)}
      render={
        <aside className="app-panel @container relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l bg-sidebar" />
      }
    >
      {/* Docked, this is the glass card, only as tall as its content (see "Panels" in sky.css). */}
      <div className="rail-body contents">
        <div ref={trackTopBar} className={cn('border-b px-4 pt-1.5', floatingTop)}>
          <Tabs.List aria-label="Inspector sections" className="relative -mx-1 flex items-center gap-1">
            {RAIL_TABS.map(({ id, label, icon: Icon }) => (
              <Tabs.Tab
                key={id}
                value={id}
                // At the narrowest panel the icons go, so the hide button still fits beside the tabs.
                className="flex items-center gap-1.5 rounded-md px-1.5 py-2.5 @[21rem]:px-2 text-[12px] font-medium text-muted-foreground outline-none transition-colors [--pop-gap:0.375rem] hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground data-active:text-foreground"
              >
                <Icon className="hidden size-3.5 shrink-0 @[21rem]:block" />
                <span>{label}</span>
                {id === 'queue' && <QueueTabBadge />}
              </Tabs.Tab>
            ))}
            <Tabs.Indicator className="pointer-events-none absolute bottom-0 left-1.5 h-[2px] w-[calc(var(--active-tab-width)-0.75rem)] translate-x-(--active-tab-left) rounded-full bg-primary transition-[translate,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" />
            {onCollapse && (
              <span className="ml-auto">
                <PanelCollapseButton side="right" name="print panel" onCollapse={onCollapse} />
              </span>
            )}
          </Tabs.List>
        </div>

        <ScrollArea className="min-h-0 flex-1" {...floatingScroll}>
          <div className={padForBars}>
            {RAIL_TABS.map(({ id }) => (
              // keepMounted + Activity: a hidden tab keeps its state (and scroll) but stops rendering.
              <Tabs.Panel key={id} value={id} keepMounted className="outline-none">
                <Activity mode={tab === id ? 'visible' : 'hidden'}>{panels[id]}</Activity>
              </Tabs.Panel>
            ))}
          </div>
        </ScrollArea>
      </div>
    </Tabs.Root>
  );
}
