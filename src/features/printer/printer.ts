import type { PaperPreset, PrinterInfo, PrintSettings } from '@/shared/types';

export interface DirectPrintTarget {
  printer: PrinterInfo;
  displayName: string;
  options: Record<string, string>;
  /** Short human summary of what will be set automatically. */
  summary: string;
}

export function printerDisplayName(name: string): string {
  return name.replace(/_/g, ' ');
}

export function pickPrinter(printers: PrinterInfo[], name: string): PrinterInfo | null {
  return printers.find((p) => p.name === name) ?? printers.find((p) => p.isDefault) ?? printers[0] ?? null;
}

/**
 * Works out the printer options for direct printing. Returns null when the printer
 * has no matching paper size, in which case the browser dialog is used instead.
 */
export function resolveDirectPrint(
  printers: PrinterInfo[],
  settings: PrintSettings,
  paper: PaperPreset
): DirectPrintTarget | null {
  if (!settings.directPrint) return null;
  const printer = pickPrinter(printers, settings.printerName);
  if (!printer) return null;

  const supports = (key: string, value: string) => printer.options[key]?.values.includes(value) ?? false;
  // Without an option list we cannot be sure of the paper size; fall back to the dialog.
  const pageSize = paper.printerPageSizes.find((size) => supports('PageSize', size));
  if (!pageSize) return null;

  const options: Record<string, string> = { PageSize: pageSize };
  if (supports('MediaType', settings.printerMediaType)) options.MediaType = settings.printerMediaType;
  if (supports('cupsPrintQuality', settings.printerQuality)) options.cupsPrintQuality = settings.printerQuality;
  if (supports('InputSlot', settings.printerInputSlot)) options.InputSlot = settings.printerInputSlot;
  if (supports('ColorModel', 'RGB')) options.ColorModel = 'RGB';
  // The backs are fed by hand, so never let the printer's own 2-sided default kick in.
  if (supports('Duplex', 'None')) options.Duplex = 'None';

  const parts = [`${pageSize} paper`, '100% scale', 'one-sided'];
  if (options.MediaType) parts.push(mediaTypeLabel(options.MediaType).toLowerCase());
  if (options.cupsPrintQuality) parts.push(`${options.cupsPrintQuality.toLowerCase()} quality`);

  return {
    printer,
    displayName: printerDisplayName(printer.name),
    options,
    summary: parts.join(' · '),
  };
}

const MEDIA_TYPE_LABELS: Record<string, string> = {
  photographic: 'Photo paper',
  stationery: 'Plain paper',
  envelope: 'Envelope',
  disc: 'Printable disc',
  any: 'Printer default',
};

const INPUT_SLOT_LABELS: Record<string, string> = {
  auto: 'Automatic',
  rear: 'Rear tray',
  main: 'Cassette',
  manual: 'Manual feed',
  disc: 'Disc tray',
};

export function mediaTypeLabel(value: string): string {
  return MEDIA_TYPE_LABELS[value] ?? value;
}

export function inputSlotLabel(value: string): string {
  return INPUT_SLOT_LABELS[value] ?? value;
}

export interface FrozenPrintTarget {
  printer: string;
  options: Record<string, string>;
}

/** Pin known tray and media defaults so changing printer defaults can't change the second pass. */
export function freezePrintTarget(target: DirectPrintTarget): FrozenPrintTarget {
  const options = { ...target.options };
  for (const key of ['InputSlot', 'MediaType']) {
    const option = target.printer.options[key];
    if (!options[key] && option?.defaultValue && option.values.includes(option.defaultValue)) {
      options[key] = option.defaultValue;
    }
  }
  return { printer: target.printer.name, options };
}

export function restorePrintTarget(frozen: FrozenPrintTarget, printer: PrinterInfo | null): DirectPrintTarget | null {
  if (!printer || frozen.printer !== printer.name) return null;
  if (Object.entries(frozen.options).some(([key, value]) => !printer.options[key]?.values.includes(value))) {
    return null;
  }
  const displayName = printerDisplayName(printer.name);
  return { printer, displayName, options: frozen.options, summary: displayName };
}
