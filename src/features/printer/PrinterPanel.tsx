import { useId } from 'react';
import { AlertTriangleIcon, RefreshCwIcon } from 'lucide-react';
import type { PrinterInfo } from '@/shared/types';
import { inputSlotLabel, mediaTypeLabel, printerDisplayName, type DirectPrintTarget } from './printer';
import { refreshPrinters } from './printers.store';
import { PaperProfiles } from './PaperProfiles';
import { useWorkspace } from '@/features/workspace/workspace';
import { updateSettings } from '@/features/workspace/workspace.store';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/shared/components/SelectField';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

function printerStatusText(
  printers: PrinterInfo[] | null,
  printer: PrinterInfo | null,
  target: DirectPrintTarget | null
): string {
  if (printers === null) return 'Looking for printers…';
  if (!printer) return 'No printer found.';
  if (target) return `Prints straight to ${target.displayName}.`;
  return 'Uses the print dialog.';
}

function OptionSelect({
  label,
  value,
  values,
  format = (v) => v,
  onChange,
}: {
  label: string;
  value: string;
  values: string[];
  format?: (value: string) => string;
  onChange: (value: string) => void;
}) {
  return (
    <SelectField
      label={label}
      value={values.includes(value) ? value : undefined}
      placeholder="Printer default"
      options={values.map((v) => ({ value: v, label: format(v) }))}
      onChange={onChange}
    />
  );
}

export function PrinterPanel() {
  const { printers, settings, directTarget, queuePrinter: printer } = useWorkspace();
  const switchId = useId();
  const options = printer?.options ?? {};
  const isThickPhotoPaper = settings.paperPresetId.startsWith('photo-');
  const hasRearTray = options.InputSlot?.values.includes('rear') ?? false;
  const hasQualityOrSlot = Boolean(options.cupsPrintQuality || options.InputSlot);
  // Select shows the label of the chosen item, so the trigger reads like the list.
  const printerItems = (printers ?? []).map((p) => ({
    value: p.name,
    label: `${printerDisplayName(p.name)}${p.isDefault ? ' (default)' : ''}`,
  }));

  return (
    <section className="grid gap-3.5">
      <PaperProfiles />

      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-medium">Printer</h3>
          <p className="text-[12px] text-muted-foreground">{printerStatusText(printers, printer, directTarget)}</p>
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="rounded-lg"
                onClick={refreshPrinters}
                aria-label="Refresh printers"
              />
            }
          >
            <RefreshCwIcon className="size-3.5 text-muted-foreground" />
          </TooltipTrigger>
          <TooltipContent>Rescan printers</TooltipContent>
        </Tooltip>
      </div>

      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId} className="text-[13px] font-normal leading-snug">
          Print without the dialog
        </Label>
        <Switch
          id={switchId}
          checked={settings.directPrint}
          onCheckedChange={(v) => updateSettings({ directPrint: v })}
          disabled={!printer}
        />
      </div>

      {printers !== null && printers.length === 0 && (
        <div className="grid gap-2">
          <p className="text-[12px] leading-snug text-muted-foreground">
            No printers are set up on this computer, so printing opens the system dialog.
          </p>
          <Button variant="outline" size="xs" className="w-fit rounded-lg" onClick={refreshPrinters}>
            <RefreshCwIcon className="size-3" />
            Check again
          </Button>
        </div>
      )}

      {printer && settings.directPrint && (
        <div className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label className="text-[12px] text-muted-foreground">Device</Label>
            <Select
              items={printerItems}
              value={printer.name}
              onValueChange={(name) => name && updateSettings({ printerName: name })}
            >
              <SelectTrigger className="h-8 w-full min-w-0 rounded-lg bg-card text-[13px]" aria-label="Printer">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {printerItems.map((item) => (
                    <SelectItem key={item.value} value={item.value} className="text-[13px]">
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {options.MediaType && (
            <OptionSelect
              label="Paper type"
              value={settings.printerMediaType}
              values={options.MediaType.values}
              format={mediaTypeLabel}
              onChange={(v) => updateSettings({ printerMediaType: v })}
            />
          )}

          {hasQualityOrSlot && (
            <div className={options.cupsPrintQuality && options.InputSlot ? 'grid grid-cols-2 gap-3' : 'grid'}>
              {options.cupsPrintQuality && (
                <OptionSelect
                  label="Quality"
                  value={settings.printerQuality}
                  values={options.cupsPrintQuality.values}
                  onChange={(v) => updateSettings({ printerQuality: v })}
                />
              )}
              {options.InputSlot && (
                <OptionSelect
                  label="Tray"
                  value={settings.printerInputSlot}
                  values={options.InputSlot.values}
                  format={inputSlotLabel}
                  onChange={(v) => updateSettings({ printerInputSlot: v })}
                />
              )}
            </div>
          )}

          {isThickPhotoPaper && hasRearTray && settings.printerInputSlot !== 'rear' && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] leading-snug text-amber-800 dark:text-amber-300">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>Rear tray is recommended for thick 0.4 mm photo paper to avoid jams.</span>
            </div>
          )}

          <p className="rounded-xl bg-muted/70 px-3 py-2 text-[12px] leading-snug text-muted-foreground">
            {directTarget
              ? `Auto-applied: ${directTarget.summary}.`
              : 'This printer has no paper size matching the selected paper, so printing opens the print dialog.'}
          </p>
        </div>
      )}
    </section>
  );
}
