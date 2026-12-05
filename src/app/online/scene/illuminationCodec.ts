/**
 * Atlas VTT Universal
 * Adaptive visual illumination codec.
 *
 * Shared between the GM plugin and the online player.
 * Uses RAW or lossless RLE, whichever is smaller.
 */

import type { PlayerIllumination } from './sceneTypes';

export const MAX_ILLUMINATION_CELLS = 1 << 22;

const MAX_RUN_LENGTH = 255;

export interface IlluminationRaster {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly intensity: Uint8Array;
}

/** Validate raster dimensions before allocating memory. */
function validDimensions(cols: number, rows: number, cellSize: number): boolean {
  return (
    Number.isInteger(cols) && Number.isInteger(rows) &&
    cols > 0 && rows > 0 && Number.isFinite(cellSize) && cellSize > 0 &&
    cols * rows <= MAX_ILLUMINATION_CELLS &&
    Number.isFinite(cols * cellSize) && Number.isFinite(rows * cellSize)
  );
}

/** Convert bytes to Base64 without large function arguments. */
function toBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    chunks.push(String.fromCharCode(...chunk));
  }
  return btoa(chunks.join(''));
}

/** Decode Base64 safely. */
function fromBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** Encode repeated values as pairs: [count, intensity]. */
function encodeRle(bytes: Uint8Array): Uint8Array | null {
  const output = new Uint8Array(bytes.length);
  let written = 0;
  let index = 0;
  while (index < bytes.length) {
    const value = bytes[index]!;
    let count = 1;
    while (count < MAX_RUN_LENGTH && index + count < bytes.length && bytes[index + count] === value) {
      count++;
    }
    // Stop when compression cannot be smaller than RAW.
    if (written + 2 >= bytes.length) return null;
    output[written++] = count;
    output[written++] = value;
    index += count;
  }
  return output.subarray(0, written);
}

/** Decode RLE without exceeding the expected raster size. */
function decodeRle(bytes: Uint8Array, cells: number): Uint8Array | null {
  if (bytes.length === 0 || bytes.length % 2 !== 0) return null;
  // Validate all runs before allocating the decoded raster.
  let total = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const count = bytes[i]!;
    if (count === 0) return null;
    total += count;
    if (total > cells) return null;
  }
  if (total !== cells) return null;
  const output = new Uint8Array(cells);
  let offset = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const count = bytes[i]!;
    const value = bytes[i + 1]!;
    output.fill(value, offset, offset + count);
    offset += count;
  }
  return output;
}

/** Encode illumination using the smallest supported format. */
export function encodeIllumination(raster: IlluminationRaster): PlayerIllumination | null {
  const { cols, rows, cellSize, intensity } = raster;
  if (!validDimensions(cols, rows, cellSize)) return null;
  if (!(intensity instanceof Uint8Array) || intensity.length !== cols * rows) return null;
  const compressed = encodeRle(intensity);
  if (compressed && 4 * Math.ceil(compressed.length / 3) + 17 < 4 * Math.ceil(intensity.length / 3)) {
    return { cols, rows, cellSize, intensity: toBase64(compressed), encoding: 'rle' };
  }
  // Missing encoding preserves the original RAW format.
  return { cols, rows, cellSize, intensity: toBase64(intensity) };
}

/** Group adjacent cells conservatively, without modifying the source. */
function coarsenIllumination(raster: IlluminationRaster): IlluminationRaster {
  const cols = Math.ceil(raster.cols / 2);
  const rows = Math.ceil(raster.rows / 2);
  const intensity = new Uint8Array(cols * rows);
  intensity.fill(255);
  for (let y = 0; y < raster.rows; y++) {
    for (let x = 0; x < raster.cols; x++) {
      const target = Math.floor(y / 2) * cols + Math.floor(x / 2);
      intensity[target] = Math.min(intensity[target]!, raster.intensity[y * raster.cols + x]!);
    }
  }
  return { cols, rows, cellSize: raster.cellSize * 2, intensity };
}

/**
 * Fit an already visibility-masked raster into a caller-supplied JSON byte budget.
 * The budget covers the illumination object only, not the scene envelope.
 * Coarsening is lossy and never increases the intensity of a source cell.
 */
export function encodeAdaptiveIllumination(
  raster: IlluminationRaster,
  maxBytes: number
): PlayerIllumination | null {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) return null;
  let current = raster;
  for (;;) {
    const encoded = encodeIllumination(current);
    if (!encoded) return null;
    // All serialized fields are ASCII (numbers, keys, Base64 and encoding).
    if (JSON.stringify(encoded).length <= maxBytes) return encoded;
    if (current.cols === 1 && current.rows === 1) return null;
    current = coarsenIllumination(current);
  }
}

/** Decode RAW or RLE illumination received by a player. */
export function decodeIllumination(illumination: PlayerIllumination): Uint8Array | null {
  const { cols, rows, cellSize, intensity, encoding = 'raw' } = illumination;
  if (!validDimensions(cols, rows, cellSize)) return null;
  if (encoding !== 'raw' && encoding !== 'rle') return null;
  if (typeof intensity !== 'string') return null;
  const cells = cols * rows;
  const maxEncodedLength = 4 * Math.ceil(cells / 3);
  if (intensity.length === 0 || intensity.length > maxEncodedLength || intensity.length % 4 !== 0) return null;
  if (encoding === 'raw' && intensity.length !== maxEncodedLength) return null;
  const bytes = fromBase64(intensity);
  if (!bytes) return null;
  if (encoding === 'raw') return bytes.length === cells ? bytes : null;
  if (bytes.length >= cells) return null;
  return decodeRle(bytes, cells);
}
