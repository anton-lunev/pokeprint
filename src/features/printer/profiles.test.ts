import { describe, expect, it, vi } from 'vitest';
import type { PrinterInfo } from '@/shared/types';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';
import { settingsStore } from '@/features/workspace/workspace.store';
import { PROFILE_KEYS, isProfileModified, pickProfileValues, suggestProfileName } from './profiles';
import { apply, profilesStore, remove, rename, saveNew, updateActive } from './profiles.store';

vi.mock('sonner', () => ({ toast: vi.fn<(message: string) => void>() }));

const printer: PrinterInfo = {
  name: 'Canon_TS8100_series',
  isDefault: true,
  state: 'idle',
  margins: {},
  options: {
    MediaType: { label: 'MediaType', values: ['stationery', 'photographic', 'any'], defaultValue: 'any' },
    InputSlot: { label: 'Media Source', values: ['auto', 'main', 'rear'], defaultValue: null },
  },
};

describe('profile values', () => {
  it('picks exactly the profile fields', () => {
    const values = pickProfileValues(DEFAULT_SETTINGS);
    expect(Object.keys(values).sort()).toEqual([...PROFILE_KEYS].sort());
    expect(values.backOffsetXMm).toBe(0);
  });

  it('ignores float noise but notices real changes', () => {
    const profile = { values: pickProfileValues(DEFAULT_SETTINGS) };
    expect(isProfileModified(profile, DEFAULT_SETTINGS)).toBe(false);
    expect(isProfileModified(profile, { ...DEFAULT_SETTINGS, backOffsetXMm: 0.1 + 0.2 - 0.3 })).toBe(false);
    expect(isProfileModified(profile, { ...DEFAULT_SETTINGS, backOffsetXMm: 0.1 })).toBe(true);
    expect(isProfileModified(profile, { ...DEFAULT_SETTINGS, printerInputSlot: 'main' })).toBe(true);
  });

  it('does not count settings outside the profile', () => {
    const profile = { values: pickProfileValues(DEFAULT_SETTINGS) };
    expect(isProfileModified(profile, { ...DEFAULT_SETTINGS, cropMarks: 'none', printerName: 'Other' })).toBe(false);
  });
});

describe('suggestProfileName', () => {
  it('names the paper size, paper type and tray', () => {
    expect(suggestProfileName(DEFAULT_SETTINGS)).toBe('4×6 photo paper · rear tray');
    expect(suggestProfileName(DEFAULT_SETTINGS, printer)).toBe('4×6 photo paper · rear tray');
  });

  it('leaves out "printer decides" values and ones the printer lacks', () => {
    const plain = {
      ...DEFAULT_SETTINGS,
      paperPresetId: 'letter-9up',
      printerMediaType: 'any',
      printerInputSlot: 'auto',
    };
    expect(suggestProfileName(plain)).toBe('Letter');
    expect(suggestProfileName({ ...DEFAULT_SETTINGS, printerInputSlot: 'disc' }, printer)).toBe('4×6 photo paper');
    expect(
      suggestProfileName({
        ...DEFAULT_SETTINGS,
        paperPresetId: 'a4-9up',
        printerMediaType: 'stationery',
        printerInputSlot: 'main',
      })
    ).toBe('A4 plain paper · cassette');
  });
});

describe('profiles store', () => {
  it('saves, applies, updates, renames and deletes', () => {
    settingsStore.set(DEFAULT_SETTINGS);
    const glossy = saveNew('  Glossy ')!;
    expect(glossy.name).toBe('Glossy');
    expect(profilesStore.get().activeId).toBe(glossy.id);

    settingsStore.set({
      ...DEFAULT_SETTINGS,
      printerMediaType: 'stationery',
      printerInputSlot: 'main',
      backOffsetYMm: 1,
    });
    const plain = saveNew('Plain')!;
    expect(saveNew('   ')).toBeNull();

    apply(glossy.id);
    expect(settingsStore.get().printerInputSlot).toBe('rear');
    expect(settingsStore.get().backOffsetYMm).toBe(0);
    expect(profilesStore.get().activeId).toBe(glossy.id);

    settingsStore.set({ ...settingsStore.get(), backOffsetXMm: 0.5 });
    updateActive();
    expect(profilesStore.get().profiles.find((p) => p.id === glossy.id)!.values.backOffsetXMm).toBe(0.5);
    expect(profilesStore.get().profiles.find((p) => p.id === plain.id)!.values.backOffsetXMm).toBe(0);

    rename(plain.id, 'Plain · cassette');
    expect(profilesStore.get().profiles.find((p) => p.id === plain.id)!.name).toBe('Plain · cassette');

    apply(null);
    expect(profilesStore.get().activeId).toBeNull();
    expect(settingsStore.get().backOffsetXMm).toBe(0.5);

    apply(plain.id);
    remove(plain.id);
    expect(profilesStore.get().profiles.map((p) => p.id)).toEqual([glossy.id]);
    expect(profilesStore.get().activeId).toBeNull();
  });
});
