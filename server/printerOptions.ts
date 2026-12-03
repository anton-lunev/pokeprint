import type { PrinterOption } from '../src/shared/types';

/** Parses `lpoptions -l` output: one option per line, "Key/Label: value *default value". */
export function parsePrinterOptions(output: string): Record<string, PrinterOption> {
  const options: Record<string, PrinterOption> = {};
  for (const line of output.split('\n')) {
    const match = line.match(/^([^/:\s]+)\/([^:]*):\s*(.*)$/);
    if (!match) continue;
    const [, key, label, rest] = match;
    let defaultValue: string | null = null;
    const values: string[] = [];
    for (const token of rest.split(/\s+/)) {
      if (!token) continue;
      const isDefault = token.startsWith('*');
      const value = isDefault ? token.slice(1) : token;
      if (isDefault) defaultValue = value;
      if (!value.startsWith('Custom.')) values.push(value);
    }
    options[key] = { label: label.trim(), values, defaultValue };
  }
  return options;
}
