
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ControlMessage } from '../../../src/app/online/protocol';
import { decodeIllumination } from '../../../src/app/online/scene/illuminationCodec';
import { decodeControl, encodeControl } from '../../../src/app/online/protocol';
import { DARKNESS_FOG_ID } from '../../../src/app/online/scene/darknessFog';
import { SPLIT_LIMITS } from '../../../src/app/online/split/splitLimits';
import { ready } from './lightingFixtures';
import { character, lastSceneId, MAP, splitWorld, tab, tabScene, TOKEN, typesOf, VIEW, type SplitWorld } from './splitFixtures';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const ALL_SEEN = (): ReturnType<typeof ready> => ready({ [TOKEN.a]: 'seen', ambushguard: 'seen' }, () => true, MAP);

/** Anna on the presented Ambush, lit, which she has seen with both tokens; then the GM went to Bridge (Ambush parked) and back. */
async function backOnAmbush(): Promise<{ w: SplitWorld; anna: Awaited<ReturnType<SplitWorld['join']>>; from: number }> {
  const w = await splitWorld({ lighting: true });
  w.atlas.views.setSnapshot(VIEW, tabScene('a', { ambushguard: character('ambushguard', 600) }, true));
  w.atlas.lighting.setVisibility(VIEW, ALL_SEEN());
  await w.present('a');
  const anna = await w.join('anna');
  expect(Object.keys(lastSnapshot(anna.received)?.tokens ?? {}).sort()).toEqual(['ambushguard', TOKEN.a]);
  await w.switchTo('b');
  const from = anna.received.length;
  await w.switchTo('a');
  return { w, anna, from };
}

function lastSnapshot(messages: readonly ControlMessage[]): { tokens: Record<string, unknown> } | null {
  const snapshot = [...messages].reverse().find((message) => message.type === 'scene-snapshot');
  return snapshot?.type === 'scene-snapshot' ? snapshot.scene : null;
}

describe('SceneHub going live on a lit scene (P8)', () => {
  // Atlas VTT Universal - Live visual lighting synchronization.
  it('sends visual illumination updates without changing token visibility', async () => {
    const w = await splitWorld({ lighting: true });

    w.atlas.views.setSnapshot(
      VIEW,
      tabScene('a', {}, true),
    );

    const initial = {
      ...ALL_SEEN(),
      illumination: {
        cols: Math.ceil(MAP.width / 512),
        rows: Math.ceil(MAP.height / 512),
        cellSize: 512,
        intensity: new Uint8Array(
          Math.ceil(MAP.width / 512) *
          Math.ceil(MAP.height / 512),
        ).fill(255),
      },
    };

    const visibility = {
      ...ready(
        { [TOKEN.a]: 'seen', ambushguard: 'seen' },
        () => true,
        MAP,
        512,
      ),
      illumination: initial.illumination,
    };

    w.atlas.lighting.setVisibility(VIEW, visibility);

    await w.present('a');

    const anna = await w.join('anna');

    const snapshot = [...anna.received]
      .reverse()
      .find((message) => message.type === 'scene-snapshot');

    expect(snapshot?.type).toBe('scene-snapshot');

    if (snapshot?.type !== 'scene-snapshot') {
      throw new Error('Expected initial scene snapshot');
    }

    expect(snapshot.scene.illumination?.intensity).toBe(
      btoa(String.fromCharCode(
        ...visibility.illumination.intensity,
      )),
    );

    const from = anna.received.length;

    const updated = {
      ...visibility,
      illumination: {
        ...visibility.illumination,
        intensity: new Uint8Array(
          visibility.illumination.intensity.length,
        ).fill(143),
      },
    };

    w.atlas.lighting.setVisibility(VIEW, updated);

    await vi.advanceTimersByTimeAsync(500);

    const patch = anna.received
      .slice(from)
      .find((message) => message.type === 'scene-patch');

    expect(patch).toBeDefined();

    if (patch?.type !== 'scene-patch') {
      throw new Error('Expected visual lighting patch');
    }

    expect(JSON.stringify(patch)).toContain(
      btoa(String.fromCharCode(
        ...updated.illumination.intensity,
      )),
    );

    expect(patch.remove.tokens ?? []).toEqual([]);
    expect(Object.keys(patch.upsert.tokens ?? {})).toEqual([]);
  });

  // Atlas VTT Universal - Compressed illumination transmission.
  it('sends compressed illumination and avoids redundant updates', async () => {
    const w = await splitWorld({ lighting: true });

    w.atlas.views.setSnapshot(
      VIEW,
      tabScene('a', {}, true),
    );

    const cellSize = 8;
    const cols = Math.ceil(MAP.width / cellSize);
    const rows = Math.ceil(MAP.height / cellSize);
    const cells = cols * rows;

    const visibility = {
      ...ready(
        { [TOKEN.a]: 'seen', ambushguard: 'seen' },
        () => true,
        MAP,
        cellSize,
      ),
      illumination: {
        cols,
        rows,
        cellSize,
        intensity: new Uint8Array(cells).fill(255),
      },
    };

    w.atlas.lighting.setVisibility(VIEW, visibility);

    await w.present('a');

    const anna = await w.join('anna');

    const snapshot = [...anna.received]
      .reverse()
      .find((message) => message.type === 'scene-snapshot');

    if (snapshot?.type !== 'scene-snapshot') {
      throw new Error('Expected compressed scene snapshot');
    }

    const initial = snapshot.scene.illumination;

    if (!initial) {
      throw new Error('Expected initial illumination');
    }

    // The initial illumination must use RLE.
    expect(initial.encoding).toBe('rle');

    expect(initial.cols).toBe(cols);
    expect(initial.rows).toBe(rows);
    expect(initial.cellSize).toBe(cellSize);

    expect(decodeIllumination(initial)).toEqual(
      visibility.illumination.intensity,
    );

    // Confirm that the snapshot passes protocol validation.
    expect(
      decodeControl(encodeControl(snapshot)).kind,
    ).toBe('message');

    // Compare compressed and uncompressed payload sizes.
    const rawLength = 4 * Math.ceil(cells / 3);

    expect(initial.intensity.length).toBeLessThan(
      rawLength / 10,
    );

    const from = anna.received.length;

    // Change ambient illumination from 100% to 56%.
    const updated = {
      ...visibility,
      illumination: {
        ...visibility.illumination,
        intensity: new Uint8Array(cells).fill(143),
      },
    };

    w.atlas.lighting.setVisibility(VIEW, updated);

    await vi.advanceTimersByTimeAsync(500);

    const patch = anna.received
      .slice(from)
      .find((message) => message.type === 'scene-patch');

    if (patch?.type !== 'scene-patch') {
      throw new Error('Expected compressed illumination patch');
    }

    const illumination = patch.set.illumination;

    if (!illumination) {
      throw new Error('Expected updated illumination');
    }

    expect(illumination.encoding).toBe('rle');

    expect(decodeIllumination(illumination)).toEqual(
      updated.illumination.intensity,
    );

    expect(
      decodeControl(encodeControl(patch)).kind,
    ).toBe('message');

    expect(illumination.intensity.length).toBeLessThan(
      rawLength / 10,
    );

    // Compare the complete patch with an equivalent RAW patch.
    const rawPatch = {
      ...patch,
      set: {
        ...patch.set,
        illumination: {
          cols,
          rows,
          cellSize,
          intensity: btoa(String.fromCharCode(143).repeat(cells)),
        },
      },
    };

    const encoder = new TextEncoder();

    const compressedBytes = encoder.encode(
      JSON.stringify(patch),
    ).length;

    const rawBytes = encoder.encode(
      JSON.stringify(rawPatch),
    ).length;

    expect(compressedBytes).toBeLessThan(rawBytes);

    // Lighting changes must not change token visibility.
    expect(patch.remove.tokens ?? []).toEqual([]);
    expect(Object.keys(patch.upsert.tokens ?? {})).toEqual([]);

    const afterUpdate = anna.received.length;

    // Notify again with identical illumination values.
    const unchanged = {
      ...updated,
      illumination: {
        ...updated.illumination,
        intensity: Uint8Array.from(
          updated.illumination.intensity,
        ),
      },
    };

    w.atlas.lighting.setVisibility(VIEW, unchanged);


    await vi.advanceTimersByTimeAsync(500);

    // Unchanged illumination must not be retransmitted.
    const redundant = anna.received
      .slice(afterUpdate)
      .some((message) =>
        message.type === 'scene-patch' &&
        Object.hasOwn(message.set, 'illumination'),
      );

    expect(redundant).toBe(false);
  });


  it('going live on a lit scene keeps the parked projection until sight is ready, then patches', async () => {
    const { w, anna, from } = await backOnAmbush();
    // The tab loaded and sight is pending: nothing new is sent, no darkness flash.
    await vi.advanceTimersByTimeAsync(500);
    expect(anna.received.slice(from)).toEqual([]);
    // Sight is ready: the guard has walked out of sight meanwhile.
    w.atlas.lighting.setVisibility(VIEW, ready({ [TOKEN.a]: 'seen' }, () => true, MAP));
    await vi.advanceTimersByTimeAsync(0);
    expect(typesOf(anna, from)).toEqual(['scene-patch', 'scene-state']);
    const patch = anna.received[from];
    expect(patch?.type === 'scene-patch' ? patch.remove.tokens : null).toEqual(['ambushguard']);
    expect(anna.received.at(-1)).toEqual({ v: 1, type: 'scene-state', sceneId: lastSceneId(anna), paused: false });
  });

  it('still pending after 2 s projects closed (P8)', async () => {
    const { anna, from } = await backOnAmbush();
    await vi.advanceTimersByTimeAsync(SPLIT_LIMITS.goLiveWaitMs - 10);
    expect(anna.received.slice(from)).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(typesOf(anna, from)).toEqual(['scene-patch', 'scene-state']);
    const patch = anna.received[from];
    // Fail closed: every token gone and the darkness over the map.
    expect(patch?.type === 'scene-patch' ? [...(patch.remove.tokens ?? [])].sort() : null).toEqual(['ambushguard', TOKEN.a]);
    expect(patch?.type === 'scene-patch' ? Object.keys(patch.upsert.fog ?? {}) : null).toContain(DARKNESS_FOG_ID);
  });

  it('an unlit scene goes live at once', async () => {
    const w = await splitWorld();
    await w.present('a');
    const anna = await w.join('anna');
    await w.switchTo('b');
    const from = anna.received.length;
    // The GM left a token on Ambush's file: back on it, it shows at once.
    w.atlas.views.setTabScene(VIEW, 'a', tabScene('a', { ambushguard: character('ambushguard', 600) }));
    await w.switchTo('a');
    expect(typesOf(anna, from)).toEqual(['scene-patch', 'scene-state']);
  });

  it('a first presentation of a lit scene is sent at once, closed while sight is pending, as before', async () => {
    const w = await splitWorld({ lighting: true });
    w.atlas.views.setSnapshot(VIEW, tabScene('a', {}, true));
    const anna = await w.join('anna');
    await w.present('a');
    expect(typesOf(anna)).toEqual(['scene-clear', 'scene-snapshot', 'scene-fog']);
    expect(lastSnapshot(anna.received)?.tokens).toEqual({});
    // A never-live tab of a lit scene: no parked projection to keep, so closed at once too.
    expect(w.tabs.tab(tab('a'))).not.toBeNull();
  });
});
