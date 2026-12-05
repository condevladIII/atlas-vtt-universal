
/**
 * Atlas VTT Universal - Visual dynamic lighting.
 * Draws RAW or RLE illumination received from the GM.
 * Reuses decoded raster images between renders.
 * Visibility and fog remain independently controlled.
 */

import type { PlayerIllumination } from '../../scene/sceneTypes';
import { decodeIllumination } from '../../scene/illuminationCodec';
import type { ViewSurface, RasterImage } from '../ViewSurface';

interface CachedIllumination {
  readonly source: PlayerIllumination;
  readonly image: RasterImage;
  readonly width: number;
  readonly height: number;
}

/** Keep only the latest illumination for each rendering surface. */
const illuminationCache = new WeakMap<
  ViewSurface,
  CachedIllumination
>();

/** Compare illumination without decoding its contents. */
function sameIllumination(
  previous: PlayerIllumination,
  next: PlayerIllumination
): boolean {
  return previous === next || (
    previous.cols === next.cols &&
    previous.rows === next.rows &&
    previous.cellSize === next.cellSize &&
    previous.intensity === next.intensity &&
    (previous.encoding ?? 'raw') ===
      (next.encoding ?? 'raw')
  );
}

/** Decode illumination and build its RGBA raster. */
function buildIllumination(
  illumination: PlayerIllumination
): CachedIllumination | null {
  const decoded = decodeIllumination(illumination);

  if (!decoded) return null;

  const { cols, rows, cellSize } = illumination;
  const cells = cols * rows;

  const data = new Uint8ClampedArray(cells * 4);

  // RGB channels are already initialized to zero.
  // Only the alpha channel needs to be updated.
  for (let i = 0; i < cells; i++) {
    data[i * 4 + 3] = 255 - decoded[i]!;
  }

  const image: RasterImage = {
    data,
    width: cols,
    height: rows,
  };

  return {
    source: illumination,
    image,
    width: cols * cellSize,
    height: rows * cellSize,
  };
}

/** Draw illumination, reusing its raster when unchanged. */
export function drawIllumination(
  surface: ViewSurface,
  illumination: PlayerIllumination | null | undefined
): void {
  if (!illumination) {
    illuminationCache.delete(surface);
    return;
  }

  let cached = illuminationCache.get(surface);

  if (
    !cached ||
    !sameIllumination(cached.source, illumination)
  ) {
    const next = buildIllumination(illumination);

    if (!next) {
      illuminationCache.delete(surface);
      return;
    }

    cached = next;
    illuminationCache.set(surface, cached);
  }

  surface.raster(
    cached.image,
    0,
    0,
    cached.width,
    cached.height
  );
}
