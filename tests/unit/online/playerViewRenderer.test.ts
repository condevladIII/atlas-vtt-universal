import { describe, expect, it, vi } from 'vitest';
import { SCENE_LAYER_ORDER, type SceneLayer } from '@atlas-vtt/shared/draw';
import { CAMERA_SETTLE_MS } from '../../../src/app/online/view/CameraController';
import { CameraController } from '../../../src/app/online/view/CameraController';
import { NO_TOKEN_OVERLAY, type PlayerLayer, type TokenOverlay } from '../../../src/app/online/view/layers/layerTypes';
import { pixelRatioFor, PlayerViewRenderer, VIEW_BACKGROUND } from '../../../src/app/online/view/PlayerViewRenderer';
import { fakeFrames, RecordingSurface } from './recordingSurface';
import { playerScene } from './sceneFixtures';
import { drawIllumination } from '../../../src/app/online/view/layers/lightingLayer';
import type { PlayerIllumination } from '../../../src/app/online/scene/sceneTypes';


function setup(options: { hidden?: boolean; throwing?: SceneLayer } = {}) {
  let time = 0;
  let hidden = options.hidden ?? false;
  const frames = fakeFrames();
  const surface = new RecordingSurface();
  const drawn: string[] = [];
  const disposed: string[] = [];
  const overlays: TokenOverlay[] = [];
  const layers = Object.fromEntries(SCENE_LAYER_ORDER.map((name): [SceneLayer, PlayerLayer] => [name, {
    draw: (target, frame) => {
      if (name === options.throwing) {
        target.push(1, 1, 0, 1);
        throw new Error('layer failed');
      }
      drawn.push(name);
      if (name === 'tokens') overlays.push(frame.overlay);
    },
    dispose: () => { disposed.push(name); },
  }])) as Record<SceneLayer, PlayerLayer>;
  const camera = new CameraController({ now: () => time, onChange: () => renderer.invalidate() });
  const renderer = new PlayerViewRenderer({
    surface, camera, images: () => null, layers, requestFrame: frames.request, cancelFrame: (handle) => frames.cancel(handle),
    isHidden: () => hidden,
  });
  const show = (screen = { width: 800, height: 600 }, ratio = 1): void => {
    const scene = playerScene();
    camera.setScreen(screen);
    renderer.setSize(screen, ratio);
    camera.setScene(scene);
    renderer.setScene(scene);
  };
  return {
    surface, camera, renderer, frames, drawn, disposed, overlays, show,
    advance: (ms: number): void => { time += ms; },
    setHidden: (value: boolean): void => { hidden = value; },
  };
}

describe('PlayerViewRenderer', () => {
  it("draws the layers in Atlas's order, once per frame however many changes arrive", () => {
    const t = setup();
    t.show();
    t.renderer.invalidate();
    expect(t.frames.pending).toBe(1);
    t.frames.run();
    expect(t.drawn).toEqual([...SCENE_LAYER_ORDER]);
    expect(t.surface.ops('begin')).toHaveLength(1);
    expect(t.frames.pending).toBe(0);
  });
  // Atlas VTT Universal - Visual lighting rendering.
  it('draws and updates visual illumination on the player map', () => {
    const t = setup();
    t.show();

    const raster = vi.spyOn(t.surface, 'raster');

    const illumination = {
      cols: 2,
      rows: 2,
      cellSize: 512,
      intensity: btoa(String.fromCharCode(255, 128, 64, 0)),
    };

    const scene = playerScene({ illumination });

    t.renderer.setScene(scene);
    t.frames.run();

    expect(raster).toHaveBeenCalledTimes(1);

    expect(raster).toHaveBeenLastCalledWith(
      {
        width: 2,
        height: 2,
        data: Uint8ClampedArray.of(
          0, 0, 0, 0,
          0, 0, 0, 127,
          0, 0, 0, 191,
          0, 0, 0, 255,
        ),
      },
      0, 0, 1024, 1024,
    );

    const updated = {
      ...illumination,
      intensity: btoa(String.fromCharCode(128, 64, 32, 0)),
    };

    t.renderer.setScene({
      ...scene,
      illumination: updated,
    });

    t.frames.run();

    expect(raster).toHaveBeenCalledTimes(2);

    expect(raster).toHaveBeenLastCalledWith(
      {
        width: 2,
        height: 2,
        data: Uint8ClampedArray.of(
          0, 0, 0, 127,
          0, 0, 0, 191,
          0, 0, 0, 223,
          0, 0, 0, 255,
        ),
      },
      0, 0, 1024, 1024,
    );

    t.renderer.setScene({
      ...scene,
      illumination: null,
    });

    t.frames.run();

    expect(raster).toHaveBeenCalledTimes(2);

    raster.mockRestore();
    t.renderer.dispose();
  });

  // Atlas VTT Universal - RLE rendering and raster cache.

  it('draws compressed RLE illumination correctly', () => {
    const t = setup();
    t.show();

    const raster = vi.spyOn(t.surface, 'raster');

    const illumination: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    t.renderer.setScene(playerScene({ illumination }));
    t.frames.run();

    expect(raster).toHaveBeenCalledTimes(1);

    const image = raster.mock.calls[0]![0];

    expect(image.width).toBe(8);
    expect(image.height).toBe(8);
    expect(image.data.length).toBe(256);

    for (let i = 0; i < 64; i++) {
      expect(image.data[i * 4]).toBe(0);
      expect(image.data[i * 4 + 1]).toBe(0);
      expect(image.data[i * 4 + 2]).toBe(0);
      expect(image.data[i * 4 + 3]).toBe(112);
    }

    expect(raster.mock.calls[0]!.slice(1)).toEqual([
      0, 0, 1024, 1024,
    ]);

    raster.mockRestore();
    t.renderer.dispose();
  });

  it('reuses the same raster when illumination is unchanged', () => {
    const surface = new RecordingSurface();
    const raster = vi.spyOn(surface, 'raster');

    const illumination: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    drawIllumination(surface, illumination);
    drawIllumination(surface, illumination);

    // A new object with identical contents must reuse the cache.
    drawIllumination(surface, { ...illumination });

    expect(raster).toHaveBeenCalledTimes(3);

    const first = raster.mock.calls[0]![0];
    const second = raster.mock.calls[1]![0];
    const third = raster.mock.calls[2]![0];

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(second.data).toBe(first.data);
    expect(third.data).toBe(first.data);

    raster.mockRestore();
  });

  it('rebuilds the raster when illumination changes', () => {
    const surface = new RecordingSurface();
    const raster = vi.spyOn(surface, 'raster');

    const illumination: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 255)
      ),
    };

    drawIllumination(surface, illumination);

    const updated: PlayerIllumination = {
      ...illumination,
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    drawIllumination(surface, updated);
    drawIllumination(surface, updated);

    expect(raster).toHaveBeenCalledTimes(3);

    const first = raster.mock.calls[0]![0];
    const second = raster.mock.calls[1]![0];
    const third = raster.mock.calls[2]![0];

    expect(second).not.toBe(first);
    expect(second.data).not.toBe(first.data);

    expect(first.data[3]).toBe(0);
    expect(second.data[3]).toBe(112);

    expect(third).toBe(second);

    raster.mockRestore();
  });

  it('clears the raster cache when illumination is disabled', () => {
    const surface = new RecordingSurface();
    const raster = vi.spyOn(surface, 'raster');

    const illumination: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    drawIllumination(surface, illumination);

    const first = raster.mock.calls[0]![0];

    drawIllumination(surface, null);
    drawIllumination(surface, undefined);

    expect(raster).toHaveBeenCalledTimes(1);

    drawIllumination(surface, illumination);

    expect(raster).toHaveBeenCalledTimes(2);

    const second = raster.mock.calls[1]![0];

    expect(second).not.toBe(first);
    expect(second.data).toEqual(first.data);

    raster.mockRestore();
  });

  it('keeps illumination caches isolated between surfaces', () => {
    const surfaceA = new RecordingSurface();
    const surfaceB = new RecordingSurface();

    const rasterA = vi.spyOn(surfaceA, 'raster');
    const rasterB = vi.spyOn(surfaceB, 'raster');

    const illumination: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    drawIllumination(surfaceA, illumination);
    drawIllumination(surfaceB, illumination);

    const imageA = rasterA.mock.calls[0]![0];
    const imageB = rasterB.mock.calls[0]![0];

    expect(imageA).not.toBe(imageB);
    expect(imageA.data).toEqual(imageB.data);

    drawIllumination(surfaceA, null);
    drawIllumination(surfaceB, illumination);

    expect(rasterA).toHaveBeenCalledTimes(1);
    expect(rasterB).toHaveBeenCalledTimes(2);

    expect(rasterB.mock.calls[1]![0]).toBe(imageB);

    rasterA.mockRestore();
    rasterB.mockRestore();
  });

  it('rejects invalid RLE without drawing stale illumination', () => {
    const surface = new RecordingSurface();
    const raster = vi.spyOn(surface, 'raster');

    const valid: PlayerIllumination = {
      cols: 8,
      rows: 8,
      cellSize: 128,
      encoding: 'rle',
      intensity: btoa(
        String.fromCharCode(64, 143)
      ),
    };

    drawIllumination(surface, valid);

    const first = raster.mock.calls[0]![0];

    const invalid: PlayerIllumination = {
      ...valid,
      intensity: btoa(
        String.fromCharCode(65, 143)
      ),
    };

    // The invalid run exceeds the 64-cell raster.
    drawIllumination(surface, invalid);

    expect(raster).toHaveBeenCalledTimes(1);

    // Valid illumination must be rebuilt after rejection.
    drawIllumination(surface, valid);

    expect(raster).toHaveBeenCalledTimes(2);
    expect(raster.mock.calls[1]![0]).not.toBe(first);

    raster.mockRestore();
  });

  it('hands the token overlay to the layers, and draws again when it changes', () => {
    const t = setup();
    t.show();
    t.frames.run();
    expect(t.overlays.at(-1)).toBe(NO_TOKEN_OVERLAY);
    const overlay: TokenOverlay = { controlled: new Set(['t1']), positions: new Map() };
    t.renderer.setOverlay(overlay);
    expect(t.frames.pending).toBe(1);
    t.frames.run();
    expect(t.overlays.at(-1)).toBe(overlay);
  });

  it('still draws the fog, and resets the surface, when an earlier layer throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup({ throwing: 'tokens' });
    t.show();
    t.frames.run();
    t.renderer.invalidate();
    t.frames.run();
    expect(t.drawn.slice(-1)).toEqual(['fog']);
    expect(t.drawn).toEqual(['map', 'grid', 'texts', 'drawings', 'fog', 'map', 'grid', 'texts', 'drawings', 'fog']);
    // Each failure sets the camera again, which drops the unmatched push.
    expect(t.surface.ops('camera')).toHaveLength(4);
    expect(t.surface.calls.findIndex((call) => call.op === 'push')).toBeLessThan(t.surface.calls.findLastIndex((call) => call.op === 'camera'));
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('blanks the frame when the fog layer itself throws, so nothing under fog shows', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup({ throwing: 'fog' });
    t.show();
    t.frames.run();
    // The frame is begun once, then begun again blank after the fog failed.
    expect(t.surface.ops('begin')).toHaveLength(2);
    expect(t.surface.calls[t.surface.calls.length - 1]?.op).toBe('begin');
    error.mockRestore();
  });

  it('draws nothing more until something changes', () => {
    const t = setup();
    t.show();
    t.frames.run();
    t.frames.run();
    expect(t.surface.ops('begin')).toHaveLength(1);
  });

  it('draws nothing while the page is hidden, and catches up once it is visible', () => {
    const t = setup({ hidden: true });
    t.show();
    expect(t.frames.pending).toBe(0);
    t.setHidden(false);
    t.renderer.visibilityChanged();
    t.frames.run();
    expect(t.drawn).toEqual([...SCENE_LAYER_ORDER]);
  });

  it('keeps drawing frames while the camera glides, then stops', () => {
    const t = setup();
    t.show();
    t.frames.run();
    t.camera.setGmCamera({ sceneId: 'scene-1', centerX: 200, centerY: 200, width: 400, height: 300 });
    t.frames.run();
    expect(t.frames.pending).toBe(1);
    t.advance(CAMERA_SETTLE_MS);
    t.frames.run();
    expect(t.frames.pending).toBe(0);
  });

  it('maps world to device pixels at the pixel ratio, centred on the camera', () => {
    const t = setup();
    t.show({ width: 800, height: 600 }, 2);
    t.frames.run();
    const zoom = Math.min(768 / 1000, 568 / 800);
    expect(t.surface.ops('begin')[0]).toEqual({ op: 'begin', width: 1600, height: 1200, background: VIEW_BACKGROUND });
    const camera = t.surface.ops('camera')[0]!;
    expect(camera.scale).toBeCloseTo(zoom * 2);
    expect(camera.offsetX).toBeCloseTo(800 - 500 * zoom * 2);
    expect(camera.offsetY).toBeCloseTo(600 - 400 * zoom * 2);
  });

  it('clears to black and draws no layer without a scene', () => {
    const t = setup();
    t.renderer.setSize({ width: 100, height: 100 }, 1);
    t.renderer.setScene(null);
    t.frames.run();
    expect(t.surface.calls).toEqual([{ op: 'begin', width: 100, height: 100, background: VIEW_BACKGROUND }]);
    expect(t.drawn).toEqual([]);
  });

  it('cancels its frame and frees its layers when disposed', () => {
    const t = setup();
    t.show();
    const cancel = vi.spyOn(t.frames, 'cancel');
    t.renderer.dispose();
    expect(cancel).toHaveBeenCalled();
    expect(t.disposed).toEqual([...SCENE_LAYER_ORDER]);
  });

  it('caps the pixel ratio at 2 on phones', () => {
    expect(pixelRatioFor(3, true)).toBe(2);
    expect(pixelRatioFor(1.5, true)).toBe(1.5);
    expect(pixelRatioFor(3, false)).toBe(3);
    expect(pixelRatioFor(Number.NaN, false)).toBe(1);
  });

  it('skips a frame requested before the page was hidden', () => {
    const t = setup();
    t.show();
    t.setHidden(true);
    t.frames.run();
    expect(t.drawn).toEqual([]);
    expect(t.frames.pending).toBe(0);
    t.setHidden(false);
    t.renderer.visibilityChanged();
    t.frames.run();
    expect(t.drawn).toEqual([...SCENE_LAYER_ORDER]);
  });

  it('does nothing after dispose', () => {
    const t = setup();
    t.show();
    t.renderer.dispose();
    t.renderer.invalidate();
    t.renderer.setScene(playerScene());
    t.camera.pan(5, 5);
    expect(t.frames.pending).toBe(0);
  });

  it('treats a bad pixel ratio as 1', () => {
    const t = setup();
    t.show({ width: 100, height: 50 }, Number.NaN);
    t.frames.run();
    expect(t.surface.ops('begin')[0]).toMatchObject({ width: 100, height: 50 });
  });
});

describe('PlayerViewRenderer overlays', () => {
  function overlaySetup(overlay: { draw(): void; animating(): boolean }) {
    const frames = fakeFrames();
    const drawn: string[] = [];
    const layers = Object.fromEntries(SCENE_LAYER_ORDER.map((name): [SceneLayer, PlayerLayer] => [name, {
      draw: () => { drawn.push(name); },
    }])) as Record<SceneLayer, PlayerLayer>;
    const camera = new CameraController({ now: () => 0, onChange: () => {} });
    const renderer = new PlayerViewRenderer({
      surface: new RecordingSurface(), camera, images: () => null, layers, overlays: [overlay],
      requestFrame: frames.request, cancelFrame: (handle) => frames.cancel(handle), isHidden: () => false,
    });
    const scene = playerScene();
    camera.setScreen({ width: 800, height: 600 });
    renderer.setSize({ width: 800, height: 600 }, 1);
    camera.setScene(scene);
    renderer.setScene(scene);
    return { frames, drawn };
  }

  it('draws the overlays over the fog, and keeps drawing while one animates', () => {
    let animating = true;
    const order: string[] = [];
    const t = overlaySetup({ draw: () => { order.push('tools'); }, animating: () => animating });
    t.frames.run();
    expect([...t.drawn, ...order]).toEqual([...SCENE_LAYER_ORDER, 'tools']);
    expect(t.frames.pending).toBe(1);
    animating = false;
    t.frames.run();
    expect(t.frames.pending).toBe(0);
  });

  it('still draws the scene when an overlay throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = overlaySetup({ draw: () => { throw new Error('overlay failed'); }, animating: () => false });
    t.frames.run();
    expect(t.drawn).toEqual([...SCENE_LAYER_ORDER]);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
