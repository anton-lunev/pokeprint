import { describe, expect, it } from 'vitest';
import { folderBoundImageUrl, jpegOrientation } from './imageProcessing';

function exifJpeg(orientation: number, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0,
    0,
    3,
    0, // An unrelated segment
    0xff,
    0xe1,
    0,
    34,
    0x45,
    0x78,
    0x69,
    0x66,
    0,
    0, // APP1 + Exif header
    ...new Uint8Array(26), // TIFF header, one IFD entry and next-IFD offset
    0xff,
    0xd9,
  ]);
  const tiff = new DataView(bytes.buffer, 17, 26);
  tiff.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
  tiff.setUint16(2, 42, littleEndian);
  tiff.setUint32(4, 8, littleEndian);
  tiff.setUint16(8, 1, littleEndian);
  tiff.setUint16(10, 0x0112, littleEndian);
  tiff.setUint16(12, 3, littleEndian);
  tiff.setUint32(14, 1, littleEndian);
  tiff.setUint16(18, orientation, littleEndian);
  return bytes;
}

describe('JPEG EXIF orientation', () => {
  it.each([true, false])('reads IFD0 in both byte orders (little endian %s)', (littleEndian) => {
    expect(jpegOrientation(exifJpeg(6, littleEndian))).toBe(6);
    expect(jpegOrientation(exifJpeg(2, littleEndian))).toBe(2);
  });

  it('falls back to the default for missing, invalid or truncated EXIF', () => {
    expect(jpegOrientation(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9))).toBe(1);
    expect(jpegOrientation(exifJpeg(9, true))).toBe(1);
    const bytes = exifJpeg(6, true);
    for (let length = 0; length < bytes.length - 2; length++) {
      expect(jpegOrientation(bytes.subarray(0, length))).toBe(1);
    }
  });
});

it('binds a versioned disk request to the captured folder without changing its revision', () => {
  const url = folderBoundImageUrl(
    {
      id: 'A B',
      filename: 'A B.jpg',
      displayName: 'A B',
      source: 'disk',
      url: '/api/cards/file/A%20B.jpg?v=123',
    },
    '/Cards #2/あ'
  );
  const parsed = new URL(url, 'http://localhost');
  expect(parsed.pathname).toBe('/api/cards/file/A%20B.jpg');
  expect(parsed.searchParams.get('v')).toBe('123');
  expect(parsed.searchParams.get('folder')).toBe('/Cards #2/あ');
});
