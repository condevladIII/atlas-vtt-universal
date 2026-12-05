import { describe, expect, it } from 'vitest';
import {
  encodeAdaptiveIllumination,
  encodeIllumination,
  decodeIllumination,
} from '../../../src/app/online/scene/illuminationCodec';

function raster(cols = 16, rows = 16) {
  return {
    cols, rows, cellSize: 8,
    intensity: Uint8Array.from({ length: cols * rows }, (_, i) => i % 256),
  };
}

describe('Atlas Universal adaptive illumination', () => {
  it('preserves original resolution at the exact byte budget', () => {
    const source = raster();
    const original = encodeIllumination(source)!;
    const budget = JSON.stringify(original).length;
    expect(encodeAdaptiveIllumination(source, budget)).toEqual(original);
  });

  it('preserves full resolution when RLE fits the budget', () => {
    const source = raster();
    source.intensity.fill(143);
    const encoded = encodeAdaptiveIllumination(source, 100)!;
    expect(encoded.encoding).toBe('rle');
    expect(encoded.cols).toBe(16);
    expect(encoded.rows).toBe(16);
    expect(decodeIllumination(encoded)).toEqual(source.intensity);
  });

  it('reduces resolution and respects the serialized byte budget', () => {
    const source = raster();
    const encoded = encodeAdaptiveIllumination(source, 150)!;
    expect(encoded).not.toBeNull();
    expect(encoded.cols).toBe(8);
    expect(encoded.rows).toBe(8);
    expect(encoded.cellSize).toBe(16);
    expect(new TextEncoder().encode(JSON.stringify(encoded)).length).toBeLessThanOrEqual(150);
  });

  it('uses conservative minimum intensity without mutating the source', () => {
    const source = raster();
    source.intensity[17] = 0;
    const before = source.intensity.slice();
    const encoded = encodeAdaptiveIllumination(source, 150)!;
    const decoded = decodeIllumination(encoded)!;
    expect(decoded[0]).toBe(0);
    for (let y = 0; y < source.rows; y++) {
      for (let x = 0; x < source.cols; x++) {
        const target = Math.floor(y / 2) * encoded.cols + Math.floor(x / 2);
        expect(decoded[target]).toBeLessThanOrEqual(before[y * source.cols + x]!);
      }
    }
    expect(source.intensity).toEqual(before);
  });

  it('retains odd edge cells when reducing resolution', () => {
    const source = raster(9, 7);
    source.intensity[62] = 0;
    const encoded = encodeAdaptiveIllumination(source, 100)!;
    expect(encoded.cols).toBe(5);
    expect(encoded.rows).toBe(4);
    expect(encoded.cellSize).toBe(16);
    const decoded = decodeIllumination(encoded)!;
    expect(decoded).toHaveLength(20);
    expect(decoded[19]).toBe(0);
  });

  it('can reduce repeatedly until the budget is satisfied', () => {
    const encoded = encodeAdaptiveIllumination(raster(), 75)!;
    expect(encoded).not.toBeNull();
    expect(encoded.cellSize).toBeGreaterThan(16);
    expect(JSON.stringify(encoded).length).toBeLessThanOrEqual(75);
    expect(decodeIllumination(encoded)).not.toBeNull();
  });

  it('rejects invalid and insufficient budgets', () => {
    for (const budget of [0, -1, 1.5, NaN, Infinity, 1]) {
      expect(encodeAdaptiveIllumination(raster(), budget)).toBeNull();
    }
  });

  it('rejects invalid source rasters', () => {
    expect(encodeAdaptiveIllumination({ ...raster(), intensity: new Uint8Array(1) }, 150)).toBeNull();
  });
});
