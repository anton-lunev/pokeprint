import { describe, expect, it } from 'vitest';
import { parsePrinterOptions } from '../../../server/printerOptions';
import { DEFAULT_SETTINGS, getPaperPreset, resetLayoutSettings } from '@/features/sheets/presets';
import { resolveDirectPrint } from './printer';
import { inkShortLabel, statusSummary } from './queue';

const CANON_OPTIONS = `ColorModel/Color Mode: Gray *RGB
cupsPrintQuality/Quality: *Normal High
Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble
PageSize/Media Size: 3.5x5 4x6 4x6.Fullbleed 5x7 A4 *Letter Custom.WIDTHxHEIGHT
MediaType/MediaType: stationery photographic envelope disc *any
InputSlot/Media Source: auto main rear disc
`;

const canon = {
  name: 'Canon_TS8100_series',
  isDefault: true,
  state: 'idle',
  options: parsePrinterOptions(CANON_OPTIONS),
  margins: {},
};

describe('printer options', () => {
  it('parses lpoptions output, marking defaults and dropping custom sizes', () => {
    expect(canon.options.PageSize.values).toEqual(['3.5x5', '4x6', '4x6.Fullbleed', '5x7', 'A4', 'Letter']);
    expect(canon.options.PageSize.defaultValue).toBe('Letter');
    expect(canon.options.InputSlot.defaultValue).toBeNull();
  });

  it('sets bordered 4x6, photo paper, high quality, rear tray, and forces one-sided', () => {
    const target = resolveDirectPrint([canon], DEFAULT_SETTINGS, getPaperPreset('photo-4x6-2up'));
    expect(target?.options).toEqual({
      PageSize: '4x6',
      MediaType: 'photographic',
      cupsPrintQuality: 'High',
      InputSlot: 'rear',
      ColorModel: 'RGB',
      Duplex: 'None',
    });
    expect(target?.displayName).toBe('Canon TS8100 series');
  });

  it('matches alternative CUPS 4x6 page size names without picking borderless', () => {
    const ippPrinter = {
      ...canon,
      options: parsePrinterOptions('PageSize/Media Size: na_index-4x6_4x6in 4x6.Fullbleed *Letter'),
    };
    const target = resolveDirectPrint([ippPrinter], DEFAULT_SETTINGS, getPaperPreset('photo-4x6-2up'));
    expect(target?.options.PageSize).toBe('na_index-4x6_4x6in');
  });

  it('falls back to the dialog when the printer lacks the paper size or direct printing is off', () => {
    const noLetter = { ...canon, options: parsePrinterOptions('PageSize/Media Size: *A4') };
    expect(resolveDirectPrint([noLetter], DEFAULT_SETTINGS, getPaperPreset('letter-9up'))).toBeNull();
    expect(
      resolveDirectPrint([canon], { ...DEFAULT_SETTINGS, directPrint: false }, getPaperPreset('photo-4x6-2up'))
    ).toBeNull();
    expect(resolveDirectPrint([], DEFAULT_SETTINGS, getPaperPreset('photo-4x6-2up'))).toBeNull();
  });

  it('skips options the printer does not offer', () => {
    const target = resolveDirectPrint(
      [canon],
      { ...DEFAULT_SETTINGS, printerMediaType: 'glossy-premium' },
      getPaperPreset('photo-4x6-2up')
    );
    expect(target?.options.MediaType).toBeUndefined();
  });

  it('resets layout defaults without wiping printer preferences', () => {
    const custom = {
      ...DEFAULT_SETTINGS,
      gapMm: 12,
      backOffsetXMm: -1.5,
      printerName: 'Canon_TS8100_series',
      printerQuality: 'Normal',
      openQueueOnPrint: false,
    };
    const reset = resetLayoutSettings(custom);
    expect(reset.gapMm).toBe(DEFAULT_SETTINGS.gapMm);
    expect(reset.backOffsetXMm).toBe(0);
    expect(reset.printerName).toBe('Canon_TS8100_series');
    expect(reset.printerQuality).toBe('Normal');
    expect(reset.openQueueOnPrint).toBe(false);
  });
});

describe('printer queue helpers', () => {
  const baseStatus = {
    name: 'Canon',
    displayName: 'Canon',
    state: 'idle' as const,
    message: '',
    reasons: [] as string[],
    acceptingJobs: true,
    ink: [],
  };

  it('distinguishes sleeping standby from genuinely offline printers', () => {
    expect(statusSummary({ ...baseStatus, reasons: ['offline-report'] }, 0)).toEqual({
      text: 'Ready · asleep',
      tone: 'ready',
    });
    expect(statusSummary({ ...baseStatus, reasons: ['offline'] }, 0)).toEqual({
      text: 'Offline',
      tone: 'error',
    });
  });

  it('formats concise ink channel labels', () => {
    expect(inkShortLabel('Pigment Black')).toBe('PGBK');
    expect(inkShortLabel('Photo Black')).toBe('PBK');
    expect(inkShortLabel('Black')).toBe('BK');
    expect(inkShortLabel('Photo Blue')).toBe('PB');
    expect(inkShortLabel('Cyan')).toBe('C');
    expect(inkShortLabel('Magenta')).toBe('M');
    expect(inkShortLabel('Yellow')).toBe('Y');
  });
});
