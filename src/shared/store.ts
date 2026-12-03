import { useSyncExternalStore } from 'react';

type Listener = () => void;

export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: Listener): () => void;
}

/** Anything useStore can read: a store, or a derived source with the same get/subscribe. */
export type ReadableStore<T> = Pick<Store<T>, 'get' | 'subscribe'>;

interface StoreOptions<T> {
  /** Runs after every change, e.g. to persist the value. */
  onChange?: (value: T, prev: T) => void;
  /** Runs once, when the store is first subscribed to (e.g. the initial load). */
  init?: () => void;
  /**
   * Runs when the first component subscribes; its cleanup runs when the last one
   * unsubscribes. Polling and listeners live here instead of in Effects.
   */
  start?: () => void | (() => void);
}

/** A small external store for `useSyncExternalStore`. Values must be treated as immutable. */
export function createStore<T>(initial: T, { onChange, init, start }: StoreOptions<T> = {}): Store<T> {
  let value = initial;
  const listeners = new Set<Listener>();
  let initialized = false;
  let stop: void | (() => void);

  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      const prev = value;
      value = resolved;
      onChange?.(value, prev);
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      if (!initialized) {
        initialized = true;
        init?.();
      }
      if (listeners.size === 1) stop = start?.();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stop?.();
          stop = undefined;
        }
      };
    },
  };
}

/** Reads a store (or one stable slice of it) and re-renders only when that value changes. */
export function useStore<T>(store: ReadableStore<T>): T;
export function useStore<T, S>(store: ReadableStore<T>, select: (value: T) => S): S;
export function useStore<T, S>(store: ReadableStore<T>, select?: (value: T) => S): T | S {
  const getSnapshot: () => T | S = select ? () => select(store.get()) : store.get;
  return useSyncExternalStore(store.subscribe, getSnapshot);
}

/** The previous array when it holds the same items, so a store update does not hand consumers a new array. */
export function reuseList<T>(prev: T[] | undefined, next: T[]): T[] {
  return prev && prev.length === next.length && next.every((item, i) => item === prev[i]) ? prev : next;
}
