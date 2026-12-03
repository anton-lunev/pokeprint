import type { CardAsset, ImageFitMode } from '@/shared/types';
import { computeImageFitRect } from '@/features/sheets/printLayout';

export interface LoadedImageMeta {
  naturalWidth: number;
  naturalHeight: number;
  borderColor: string;
}

export interface PrepareCardImageOptions {
  cardWidthMm: number;
  cardHeightMm: number;
  bleedMm: number;
  fillCornersWithBorder: boolean;
  fitMode: ImageFitMode;
  autoRotateLandscape: boolean;
}

export interface PreparedCardImage {
  bytes: Uint8Array;
  format: 'png' | 'jpeg';
}

function guessMimeFromUrl(url: string): string {
  const lower = url.split(/[?#]/, 1)[0].toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

/** Bind a disk image request to the folder the asset came from. */
export function folderBoundImageUrl(asset: CardAsset, cardsDir: string | null): string {
  if (asset.source !== 'disk') return asset.url;
  if (!cardsDir) throw new Error('Wait for the cards folder to finish loading.');
  const [path, search = ''] = asset.url.split('?', 2);
  const params = new URLSearchParams(search);
  params.set('folder', cardsDir);
  return `${path}?${params}`;
}

export async function fetchImageBytes(url: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch image (${res.status}): ${url}`);
  }
  const buffer = await res.arrayBuffer();
  const mimeType = res.headers.get('content-type') || guessMimeFromUrl(url);
  return { bytes: new Uint8Array(buffer), mimeType };
}

export function loadImageElement(src: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const img = new Image();
    const cleanup = () => {
      signal?.removeEventListener('abort', abort);
      img.onload = null;
      img.onerror = null;
    };
    const abort = () => {
      cleanup();
      img.removeAttribute('src');
      reject(signal?.reason);
    };
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error(`Failed to decode image: ${src}`));
    };
    signal?.addEventListener('abort', abort, { once: true });
    img.src = src;
  });
}

async function loadImageFromBytes(bytes: Uint8Array, mimeType: string): Promise<HTMLImageElement> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await loadImageElement(objectUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Navy used when a card's border colour can't be sampled (matches the stock card back). */
export const FALLBACK_BORDER = 'rgb(11, 28, 63)';

/**
 * Samples 12 inset points along all 4 edges (skipping transparent corner pixels)
 * to recover the card's border color, e.g. Back.png's dark navy border.
 */
function sampleBorderColor(source: CanvasImageSource, width: number, height: number): string {
  const maxDim = 400;
  const scale = Math.min(1, maxDim / Math.max(width, height, 1));
  const w = Math.max(8, Math.round(width * scale));
  const h = Math.max(8, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return FALLBACK_BORDER;

  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const inset = Math.max(2, Math.round(Math.min(w, h) * 0.014));
  const fractions = [0.25, 0.5, 0.75];
  const points: Array<[number, number]> = [];

  for (const f of fractions) {
    const px = Math.min(w - 1, Math.max(0, Math.round(w * f)));
    const py = Math.min(h - 1, Math.max(0, Math.round(h * f)));
    points.push([px, Math.min(h - 1, inset)]);
    points.push([px, Math.max(0, h - 1 - inset)]);
    points.push([Math.min(w - 1, inset), py]);
    points.push([Math.max(0, w - 1 - inset), py]);
  }

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (const [x, y] of points) {
    const idx = (y * w + x) * 4;
    const alpha = data[idx + 3];
    if (alpha >= 200) {
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    }
  }

  if (rs.length === 0) {
    return FALLBACK_BORDER;
  }

  return `rgb(${median(rs)}, ${median(gs)}, ${median(bs)})`;
}

export async function getImageMetadata(url: string): Promise<LoadedImageMeta> {
  const img = await loadImageElement(url);
  const borderColor = sampleBorderColor(img, img.naturalWidth, img.naturalHeight);
  return {
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    borderColor,
  };
}

function createUprightSource(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalHeight;
  canvas.height = img.naturalWidth;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');
  ctx.translate(canvas.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, 0, 0);
  return canvas;
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('Failed to encode PNG from canvas'));
        return;
      }
      const buffer = await blob.arrayBuffer();
      resolve(new Uint8Array(buffer));
    }, 'image/png');
  });
}

/**
 * Card scans often bake the rounded corners in as opaque white (Back.png does),
 * which would show as pale wedges against the border-coloured bleed. Repaint any
 * off-border pixel in the four corner squares and along the outermost edge fringe.
 */
function paintOpaqueCornersWithBorder(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  width: number,
  height: number,
  borderColor: string
): void {
  const match = borderColor.match(/(\d+)\D+(\d+)\D+(\d+)/);
  if (!match) return;
  const [br, bg, bb] = [Number(match[1]), Number(match[2]), Number(match[3])];

  const corner = Math.round(width * 0.045);
  const fringe = Math.max(2, Math.round(width * 0.003));
  const maxDistSq = 45 * 45;

  const image = ctx.getImageData(x0, y0, width, height);
  const data = image.data;

  for (let y = 0; y < height; y += 1) {
    const nearY = Math.min(y, height - 1 - y);
    for (let x = 0; x < width; x += 1) {
      const nearX = Math.min(x, width - 1 - x);
      const inCorner = nearX < corner && nearY < corner;
      if (!inCorner && nearX >= fringe && nearY >= fringe) continue;

      const i = (y * width + x) * 4;
      const dr = data[i] - br;
      const dg = data[i + 1] - bg;
      const db = data[i + 2] - bb;
      if (dr * dr + dg * dg + db * db > maxDistSq) {
        data[i] = br;
        data[i + 1] = bg;
        data[i + 2] = bb;
        data[i + 3] = 255;
      }
    }
  }

  ctx.putImageData(image, x0, y0);
}

/** The IFD0 orientation in JPEG APP1 EXIF data, defaulting to 1 when absent. */
export function jpegOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = view.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > bytes.length) break;
    const exif = offset + 2;
    const tiff = exif + 6;
    offset = end;
    if (marker !== 0xe1 || tiff + 8 > end || view.getUint32(exif) !== 0x45786966 || view.getUint16(exif + 4) !== 0)
      continue;
    const order = view.getUint16(tiff);
    if (order !== 0x4949 && order !== 0x4d4d) continue;
    const little = order === 0x4949;
    if (view.getUint16(tiff + 2, little) !== 42) continue;
    const ifd = tiff + view.getUint32(tiff + 4, little);
    if (ifd < tiff + 8 || ifd + 2 > end) continue;
    const entries = view.getUint16(ifd, little);
    if (ifd + 2 + entries * 12 > end) continue;
    for (let i = 0; i < entries; i++) {
      const tag = ifd + 2 + i * 12;
      if (view.getUint16(tag, little) !== 0x0112) continue;
      if (view.getUint16(tag + 2, little) !== 3 || view.getUint32(tag + 4, little) !== 1) break;
      const orientation = view.getUint16(tag + 8, little);
      if (orientation >= 1 && orientation <= 8) return orientation;
      break;
    }
  }
  return 1;
}

export function rasterTrimSize(imgW: number, imgH: number, cardW: number, cardH: number) {
  const aspect = cardW / cardH;
  const desiredW = Math.max(imgW, Math.round(imgH * aspect));
  const width = Math.min(2400, Math.max(300, desiredW));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}

/**
 * Prepares image bytes for exact-scale PDF placement without ever cropping any
 * part of the card image. Handles:
 * - Zero-reencode fast path for compatible PNG/JPEG fronts with no bleed/rotation
 * - Automatic 90° CW upright rotation for sideways images
 * - Non-cropping fit modes ('stretch' or 'contain-pad' with sampled border padding)
 * - Repainting baked-in light corners with the border colour when fillCornersWithBorder is set
 * - Stretching the image edge into the bleed/padding when bleedMm > 0 and corners aren't repainted
 */
export async function prepareCardImageBytes(
  bytes: Uint8Array,
  mimeType: string,
  options: PrepareCardImageOptions
): Promise<PreparedCardImage> {
  const { cardWidthMm, cardHeightMm, bleedMm, fillCornersWithBorder, fitMode, autoRotateLandscape } = options;
  const img = await loadImageFromBytes(bytes, mimeType);
  const fit = computeImageFitRect(
    img.naturalWidth,
    img.naturalHeight,
    cardWidthMm,
    cardHeightMm,
    fitMode,
    autoRotateLandscape
  );

  const type = mimeType.toLowerCase();
  const isNativePng = type.includes('png');
  const isNativeJpeg = type.includes('jpeg') || type.includes('jpg');

  const { effectiveImgWidth: uprightW, effectiveImgHeight: uprightH } = fit;
  const { width: trimPxW, height: trimPxH } = rasterTrimSize(uprightW, uprightH, cardWidthMm, cardHeightMm);
  if (
    (isNativePng || (isNativeJpeg && jpegOrientation(bytes) === 1)) &&
    uprightW <= trimPxW &&
    uprightH <= trimPxH &&
    !fit.rotated90 &&
    bleedMm <= 0 &&
    !fillCornersWithBorder &&
    fitMode === 'stretch'
  ) {
    return { bytes, format: isNativePng ? 'png' : 'jpeg' };
  }

  const uprightSource: CanvasImageSource = fit.rotated90 ? createUprightSource(img) : img;
  const bleedPxX = Math.max(0, Math.round((bleedMm / cardWidthMm) * trimPxW));
  const bleedPxY = Math.max(0, Math.round((bleedMm / cardHeightMm) * trimPxH));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = trimPxW + 2 * bleedPxX;
  outCanvas.height = trimPxH + 2 * bleedPxY;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const borderColor = sampleBorderColor(uprightSource, uprightW, uprightH);
  ctx.fillStyle = borderColor;
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  const dx = bleedPxX + Math.round((fit.drawX / cardWidthMm) * trimPxW);
  const dy = bleedPxY + Math.round((fit.drawY / cardHeightMm) * trimPxH);
  const dw = Math.max(1, Math.round((fit.drawW / cardWidthMm) * trimPxW));
  const dh = Math.max(1, Math.round((fit.drawH / cardHeightMm) * trimPxH));

  if (!fillCornersWithBorder && (bleedPxX > 0 || bleedPxY > 0 || dx > 0 || dy > 0)) {
    // Stretch a thin edge strip into the bleed/padding so non-uniform borders transition smoothly
    const strip = Math.min(4, Math.max(1, Math.floor(Math.min(uprightW, uprightH) * 0.01)));
    if (dy > 0) {
      ctx.drawImage(uprightSource, 0, 0, uprightW, strip, dx, 0, dw, dy);
    }
    if (dy + dh < outCanvas.height) {
      ctx.drawImage(uprightSource, 0, uprightH - strip, uprightW, strip, dx, dy + dh, dw, outCanvas.height - (dy + dh));
    }
    if (dx > 0) {
      ctx.drawImage(uprightSource, 0, 0, strip, uprightH, 0, dy, dx, dh);
    }
    if (dx + dw < outCanvas.width) {
      ctx.drawImage(uprightSource, uprightW - strip, 0, strip, uprightH, dx + dw, dy, outCanvas.width - (dx + dw), dh);
    }
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(uprightSource, 0, 0, uprightW, uprightH, dx, dy, dw, dh);

  if (fillCornersWithBorder) {
    paintOpaqueCornersWithBorder(ctx, bleedPxX, bleedPxY, trimPxW, trimPxH, borderColor);
  }

  const pngBytes = await canvasToPngBytes(outCanvas);
  return { bytes: pngBytes, format: 'png' };
}
