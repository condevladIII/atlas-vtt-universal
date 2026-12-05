
import { describe, expect, it } from 'vitest';

import {
  encodeIllumination,
  decodeIllumination,
  MAX_ILLUMINATION_CELLS,
} from '../../../src/app/online/scene/illuminationCodec';

import type {
  PlayerIllumination,
} from '../../../src/app/online/scene/sceneTypes';

describe('Atlas Universal illumination codec', () => {

  it('compresses uniform illumination using RLE', () => {
    const intensity = new Uint8Array(384 * 384).fill(143);

    const encoded = encodeIllumination({
      cols: 384,
      rows: 384,
      cellSize: 8,
      intensity,
    });

    expect(encoded).not.toBeNull();
    expect(encoded?.encoding).toBe('rle');
    expect(encoded!.intensity.length).toBeLessThan(2000);

    expect(decodeIllumination(encoded!)).toEqual(intensity);
  });

  it('uses RAW when RLE is not efficient', () => {
    const intensity = Uint8Array.from(
      { length: 256 },
      (_, i) => i
    );

    const encoded = encodeIllumination({
      cols: 16,
      rows: 16,
      cellSize: 8,
      intensity,
    });

    expect(encoded).not.toBeNull();
    expect(encoded?.encoding ?? 'raw').toBe('raw');
    expect(decodeIllumination(encoded!)).toEqual(intensity);
  });

  it('preserves mixed illumination without data loss', () => {
    const intensity = new Uint8Array(4096);

    intensity.fill(255, 0, 1024);
    intensity.fill(143, 1024, 2048);
    intensity.fill(64, 2048, 3072);
    intensity.fill(0, 3072, 4096);

    const encoded = encodeIllumination({
      cols: 64,
      rows: 64,
      cellSize: 8,
      intensity,
    });

    expect(encoded).not.toBeNull();
    expect(encoded?.encoding).toBe('rle');
    expect(decodeIllumination(encoded!)).toEqual(intensity);
  });

  it('handles runs longer than 255 cells', () => {
    const intensity = new Uint8Array(1024).fill(128);

    const encoded = encodeIllumination({
      cols: 32,
      rows: 32,
      cellSize: 8,
      intensity,
    });

    expect(encoded).not.toBeNull();
    expect(encoded?.encoding).toBe('rle');
    expect(decodeIllumination(encoded!)).toEqual(intensity);
  });

  it.each([0, 128, 143, 255])(
    'preserves uniform intensity %i',
    (value) => {
      const intensity = new Uint8Array(1024).fill(value);

      const encoded = encodeIllumination({
        cols: 32,
        rows: 32,
        cellSize: 8,
        intensity,
      });

      expect(encoded).not.toBeNull();
      expect(decodeIllumination(encoded!)).toEqual(intensity);
    }
  );

  it('decodes legacy RAW illumination', () => {
    const illumination: PlayerIllumination = {
      cols: 2,
      rows: 2,
      cellSize: 512,
      intensity: btoa(
        String.fromCharCode(255, 128, 64, 0)
      ),
    };

    expect(decodeIllumination(illumination)).toEqual(
      Uint8Array.from([255, 128, 64, 0])
    );
  });

  it('decodes explicit RAW illumination', () => {
    const illumination: PlayerIllumination = {
      cols: 2,
      rows: 2,
      cellSize: 8,
      encoding: 'raw',
      intensity: btoa(
        String.fromCharCode(255, 143, 64, 0)
      ),
    };

    expect(decodeIllumination(illumination)).toEqual(
      Uint8Array.from([255, 143, 64, 0])
    );
  });

  it('rejects invalid raster dimensions', () => {
    expect(encodeIllumination({
      cols: 0,
      rows: 4,
      cellSize: 8,
      intensity: new Uint8Array(0),
    })).toBeNull();

    expect(encodeIllumination({
      cols: 4,
      rows: 4,
      cellSize: -1,
      intensity: new Uint8Array(16),
    })).toBeNull();

    expect(encodeIllumination({
      cols: 1.5,
      rows: 4,
      cellSize: 8,
      intensity: new Uint8Array(6),
    })).toBeNull();
  });

  it('rejects mismatched raster lengths', () => {
    expect(encodeIllumination({
      cols: 4,
      rows: 4,
      cellSize: 8,
      intensity: new Uint8Array(8),
    })).toBeNull();
  });

  it('rejects oversized rasters', () => {
    expect(encodeIllumination({
      cols: MAX_ILLUMINATION_CELLS + 1,
      rows: 1,
      cellSize: 8,
      intensity: new Uint8Array(1),
    })).toBeNull();

    expect(decodeIllumination({
      cols: MAX_ILLUMINATION_CELLS + 1,
      rows: 1,
      cellSize: 8,
      intensity: 'AAAA',
    })).toBeNull();
  });

  it('rejects invalid Base64 data', () => {
    expect(decodeIllumination({
      cols: 2,
      rows: 2,
      cellSize: 8,
      intensity: '!!!!!!!!',
    })).toBeNull();
  });

  it('rejects RAW data with incorrect decoded length', () => {
    expect(decodeIllumination({
      cols: 4,
      rows: 4,
      cellSize: 8,
      intensity: btoa('abc'),
    })).toBeNull();
  });

  it('rejects RLE runs with zero length', () => {
    expect(decodeIllumination({
      cols: 8,
      rows: 8,
      cellSize: 8,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(0, 143, 64, 255)
      ),
    })).toBeNull();
  });

  it('rejects RLE data exceeding raster size', () => {
    expect(decodeIllumination({
      cols: 8,
      rows: 8,
      cellSize: 8,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(65, 143)
      ),
    })).toBeNull();
  });

  it('rejects incomplete RLE data', () => {
    expect(decodeIllumination({
      cols: 8,
      rows: 8,
      cellSize: 8,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(32, 143)
      ),
    })).toBeNull();
  });

  it('rejects RLE data with an incomplete pair', () => {
    expect(decodeIllumination({
      cols: 8,
      rows: 8,
      cellSize: 8,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143, 1)
      ),
    })).toBeNull();
  });

  it('rejects unsupported encoding', () => {
    const illumination = {
      cols: 8,
      rows: 8,
      cellSize: 8,
      encoding: 'unsupported',
      intensity: 'AAAA',
    } as unknown as PlayerIllumination;

    expect(decodeIllumination(illumination)).toBeNull();
  });

});
