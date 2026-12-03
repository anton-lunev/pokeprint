import { z } from 'zod';
import { toast } from 'sonner';
import { parseJson, validItems } from '@/shared/schemas';
import { readStorage, writeStorage } from '@/shared/storage';
import { createStore } from '@/shared/store';
import { settingsSchema } from '@/features/workspace/storedState';
import { settingsStore, updateSettings } from '@/features/workspace/workspace.store';
import { PROFILE_KEYS, pickProfileValues, type PaperProfile, type ProfileKey } from './profiles';

const STORAGE_KEY = 'pokeprint.profiles';

export interface ProfilesState {
  profiles: PaperProfile[];
  /** The profile last applied or saved; null when the setup is not tied to one. */
  activeId: string | null;
}

const profileSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  // Same per-field fallbacks as the saved settings, so one bad value doesn't lose the profile.
  values: settingsSchema.pick(Object.fromEntries(PROFILE_KEYS.map((key) => [key, true])) as Record<ProfileKey, true>),
  updatedAt: z.string().catch(() => new Date(0).toISOString()),
}) satisfies z.ZodType<PaperProfile>;

const storedSchema = z.object({
  profiles: validItems(profileSchema),
  activeId: z.string().nullable().catch(null),
});

function load(): ProfilesState {
  const raw = readStorage(STORAGE_KEY);
  const parsed = raw ? parseJson(raw, storedSchema) : null;
  if (!parsed) return { profiles: [], activeId: null };
  // A dangling id would show "edited" against nothing.
  const activeId = parsed.profiles.some((p) => p.id === parsed.activeId) ? parsed.activeId : null;
  return { profiles: parsed.profiles, activeId };
}

export const profilesStore = createStore<ProfilesState>(load(), {
  onChange: (value) => writeStorage(STORAGE_KEY, JSON.stringify(value)),
});

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Saves the current setup as a new profile and makes it the active one. */
export function saveNew(name: string): PaperProfile | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const profile: PaperProfile = {
    id: newId(),
    name: trimmed,
    values: pickProfileValues(settingsStore.get()),
    updatedAt: new Date().toISOString(),
  };
  profilesStore.set((prev) => ({ profiles: [...prev.profiles, profile], activeId: profile.id }));
  return profile;
}

/** Overwrites the active profile with the current setup. */
export function updateActive(): void {
  const values = pickProfileValues(settingsStore.get());
  profilesStore.set((prev) =>
    prev.activeId === null
      ? prev
      : {
          ...prev,
          profiles: prev.profiles.map((p) =>
            p.id === prev.activeId ? { ...p, values, updatedAt: new Date().toISOString() } : p
          ),
        }
  );
}

/** Switches to a profile's setup; null just unlinks the setup from any profile. */
export function apply(id: string | null): void {
  const profile = id === null ? null : profilesStore.get().profiles.find((p) => p.id === id);
  if (profile === undefined) return;
  if (profile) updateSettings(profile.values);
  profilesStore.set((prev) => ({ ...prev, activeId: profile?.id ?? null }));
}

export function rename(id: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  profilesStore.set((prev) => ({
    ...prev,
    profiles: prev.profiles.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
  }));
}

/** Deletes a profile, offering Undo. The current settings stay as they are. */
export function remove(id: string): void {
  const before = profilesStore.get();
  const index = before.profiles.findIndex((p) => p.id === id);
  if (index === -1) return;
  const profile = before.profiles[index];
  profilesStore.set((prev) => ({
    profiles: prev.profiles.filter((p) => p.id !== id),
    activeId: prev.activeId === id ? null : prev.activeId,
  }));
  toast(`Deleted “${profile.name}”`, {
    action: {
      label: 'Undo',
      onClick: () =>
        profilesStore.set((prev) => {
          if (prev.profiles.some((p) => p.id === id)) return prev;
          const profiles = [...prev.profiles];
          profiles.splice(Math.min(index, profiles.length), 0, profile);
          return { profiles, activeId: before.activeId === id && prev.activeId === null ? id : prev.activeId };
        }),
    },
  });
}
