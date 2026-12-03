import { describe, expect, it } from 'vitest';
import { isAllowedHost, isPlainFilename, resolveInside } from './security';

describe('isPlainFilename', () => {
  it('accepts names with dots inside', () => {
    expect(isPlainFilename('Wow...png')).toBe(true);
    expect(isPlainFilename('Mr..Mime.png')).toBe(true);
    expect(isPlainFilename('..hidden.png')).toBe(true);
    expect(isPlainFilename('Pokémon’s card.webp')).toBe(true);
  });

  it('rejects ".", "..", path separators and NUL', () => {
    for (const name of ['', '.', '..', 'a/b.png', '../x.png', 'a\\b.png', 'a\0.png']) {
      expect(isPlainFilename(name)).toBe(false);
    }
  });
});

describe('resolveInside', () => {
  it('keeps names inside the folder', () => {
    expect(resolveInside('/cards', 'Mr..Mime.png')).toBe('/cards/Mr..Mime.png');
    expect(resolveInside('/cards', '..')).toBeNull();
    expect(resolveInside('/cards', '../etc/passwd')).toBeNull();
  });
});

describe('isAllowedHost', () => {
  it('allows only this server on loopback', () => {
    expect(isAllowedHost('127.0.0.1:5123', 5123)).toBe(true);
    expect(isAllowedHost('localhost:5123', 5123)).toBe(true);
    expect(isAllowedHost('LOCALHOST:5123', 5123)).toBe(true);
    expect(isAllowedHost('127.0.0.1:5124', 5123)).toBe(false);
    expect(isAllowedHost('127.0.0.1', 5123)).toBe(false);
    expect(isAllowedHost('evil.example:5123', 5123)).toBe(false);
    expect(isAllowedHost(undefined, 5123)).toBe(false);
  });
});
