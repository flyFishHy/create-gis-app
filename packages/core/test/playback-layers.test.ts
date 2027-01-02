import { afterEach, expect, it, vi } from 'vitest';
import {
  createGISApp,
  type LayerConfig,
  type MapLayerHandle,
  type PlaybackRange,
  type LayerPlaybackPort,
  type PlaybackChange,
} from '../src/index.js';
import { FakeMapAdapter, createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';
import { fakeClock } from './fake-playback-clock.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const data = { rows: { type: 'inline' as const, data: [] } };
function layer(id: string): LayerConfig {
  return {
    id,
    type: 'geojson',
    timeAxis: {
      source: { type: 'ref', key: 'rows' },
      joinField: 'id',
      timeField: 'ts',
      position: 'coord',
    },
  };
}

function binding(id: string, log: string[] = []) {
  let value: number | null = null;
  let extent: PlaybackRange | null = { start: 0, end: 100 };
  const hooks = {
    prepare: vi.fn<() => void>(),
    apply: vi.fn<() => void>(),
    rollback: vi.fn<() => void>(),
    afterCommit: vi.fn<() => void>(),
    dispose: vi.fn<() => void>(),
  };
  const prepareFrame = vi.fn((time: number | null, force: boolean): PlaybackChange => {
    const previous = value;
    log.push(`prepare:${id}:${force}`);
    hooks.prepare();
    return {
      apply() {
        log.push('apply:' + id);
        value = time;
        hooks.apply();
      },
      rollback() {
        log.push('rollback:' + id);
        value = previous;
        hooks.rollback();
      },
      afterCommit() {
        log.push('commit:' + id);
        hooks.afterCommit();
      },
      dispose() {
        log.push('dispose:' + id);
        hooks.dispose();
      },
    };
  });
  const playback: LayerPlaybackPort = { getExtent: () => extent, prepareFrame };
  const handle: MapLayerHandle = { playback, setVisible() {}, setZIndex() {}, dispose: vi.fn() };
  return {
    handle,
    prepareFrame,
    hooks,
    read: () => value,
    range: (next: PlaybackRange | null) => {
      extent = next;
    },
  };
}

function setup(handles: Record<string, MapLayerHandle>) {
  const adapter = new FakeMapAdapter();
  const onError = vi.fn();
  const app = createGISApp({ onError }).use(
    createFakeMapPlugin(adapter, {
      geojson: createFakeLayerDefinition(({ id }) => handles[id]),
    })
  );
  return { app, adapter, onError };
}

it('commits the first visible frame before ready, includes hidden extents and resynchronizes restored leaves once', async () => {
  const one = binding('a');
  const two = binding('b');
  two.range({ start: -50, end: 200 });
  const { app } = setup({ a: one.handle, b: two.handle });
  const atReady = vi.fn(() => one.read());
  app.events.on('app:ready', atReady);
  await app.init({
    data,
    time: { currentTime: 25 },
    layers: [layer('a'), { id: 'group', type: 'GROUP', visible: false, children: [layer('b')] }],
  });
  expect(atReady).toHaveReturnedWith(25);
  expect(one.prepareFrame).toHaveBeenCalledExactlyOnceWith(25, true);
  expect(two.prepareFrame).not.toHaveBeenCalled();
  expect(app.time.getState().range).toEqual({ start: -50, end: 200 });
  const instance = app.layers.get('a')!;
  const version = instance.version;
  const state = app.context.state.snapshot();
  const updated = vi.fn();
  app.events.on('layer:updated', updated);
  app.time.seek(70);
  app.time.seek(70);
  expect(one.prepareFrame).toHaveBeenCalledTimes(2);
  expect(two.prepareFrame).not.toHaveBeenCalled();
  expect(instance.version).toBe(version);
  expect(app.context.state.snapshot()).toBe(state);
  expect(updated).not.toHaveBeenCalled();
  app.layers.setVisibility('group', true);
  expect(two.prepareFrame).toHaveBeenCalledExactlyOnceWith(70, true);
  await app.layers.update('group', { visible: false });
  app.time.seek(170);
  expect(two.read()).toBe(70);
  await app.layers.update('group', { visible: true });
  expect(two.read()).toBe(170);
  expect(two.prepareFrame).toHaveBeenCalledTimes(2);
  await app.layers.remove('group');
  expect(app.time.getState()).toMatchObject({ currentTime: 100, range: { start: 0, end: 100 } });
  expect(one.read()).toBe(100);
  await app.layers.remove('a');
  expect(app.time.getState()).toMatchObject({ currentTime: null, range: null, playing: false });
  await app.dispose();
});

it('resolves the deferred initial time, synchronizes addChild before observers and clamps range updates', async () => {
  const clock = fakeClock();
  const one = binding('a');
  one.range(null);
  const two = binding('b');
  const { app } = setup({ a: one.handle, b: two.handle });
  await app.init({
    data,
    time: { currentTime: 42, autoPlay: true },
    layers: [{ id: 'g', type: 'GROUP', children: [layer('a')] }],
  });
  expect(one.prepareFrame).toHaveBeenCalledExactlyOnceWith(null, true);
  const observer = vi.fn(() => two.read());
  app.events.on('layer:added', observer);
  const instance = await app.layers.addChild('g', layer('b'));
  expect(observer).toHaveReturnedWith(42);
  expect(two.prepareFrame).toHaveBeenCalledExactlyOnceWith(42, true);
  expect(one.read()).toBe(42);
  expect(clock.pending.size).toBe(0);
  app.time.play();
  const change = (range: PlaybackRange | null) => {
    const lease = instance.beginDataChange!();
    two.range(range);
    lease.commit();
    lease.dispose();
  };
  change({ start: 7, end: 7 });
  expect(app.time.getState()).toMatchObject({ currentTime: 7, playing: false });
  expect(clock.pending.size).toBe(0);
  change(null);
  expect(two.read()).toBeNull();
  expect(app.time.getState().range).toBeNull();
  change({ start: 20, end: 90 });
  expect(two.read()).toBe(20);
  await app.dispose();
});

it('stops using a disposing ancestor immediately and isolates a replacement with the same id', async () => {
  const old = binding('a');
  const fresh = binding('a');
  const handles = { a: old.handle };
  const { app } = setup(handles);
  await app.init({
    data,
    time: { range: { start: 0, end: 500 } },
    layers: [{ id: 'g', type: 'GROUP', children: [layer('a')] }],
  });
  const removed = app.layers.remove('g');
  app.time.seek(40);
  expect(old.read()).toBe(0);
  await removed;
  handles.a = fresh.handle;
  await app.layers.add(layer('a'));
  expect(fresh.prepareFrame).toHaveBeenCalledExactlyOnceWith(40, true);
  app.time.seek(50);
  expect(old.read()).toBe(0);
  expect(fresh.read()).toBe(50);
  await app.dispose();
});

it('rejects a filter-only handle for playback and releases a partially staged group', async () => {
  const first = binding('a');
  const dispose = vi.fn();
  const legacy = { dispose, setVisible() {}, setZIndex() {}, getTimeDimensions: () => [] };
  const { app, adapter } = setup({ a: first.handle, b: legacy });
  await app.init({ data });
  await expect(
    app.layers.add({ type: 'GROUP', id: 'g', children: [layer('a'), layer('b')] })
  ).rejects.toMatchObject({
    code: 'CONFIG_INVALID',
    stage: 'time-bind',
    detail: { layerId: 'b', reason: 'missing-playback-port' },
  });
  expect(first.handle.dispose).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(first.prepareFrame).not.toHaveBeenCalled();
  expect(adapter.handles).toHaveLength(0);
  expect(app.layers.list()).toEqual([]);
  expect(app.time.getState().range).toBeNull();
  await app.layers.add({ id: 'b', type: 'geojson' });
  expect(app.layers.get('b')?.getTimeDimensions()).toEqual([]);
  await app.dispose();
});

it('rolls back even the throwing writer, releases changes in reverse order, and forces retry', async () => {
  const log: string[] = [];
  const first = binding('a', log);
  const second = binding('b', log);
  const { app, onError } = setup({ a: first.handle, b: second.handle });
  await app.init({ data, layers: [layer('a'), layer('b')] });
  const listener = vi.fn();
  app.time.subscribe(listener);
  const state = app.time.getState();
  const error = new Error('partial write');
  second.hooks.apply.mockImplementationOnce(() => {
    throw error;
  });
  log.length = 0;
  expect(() => app.time.seek(20)).toThrow(
    expect.objectContaining({ stage: 'time-frame', cause: error })
  );
  expect(log).toEqual([
    'prepare:a:false',
    'prepare:b:false',
    'apply:a',
    'apply:b',
    'rollback:b',
    'rollback:a',
    'dispose:b',
    'dispose:a',
  ]);
  expect([first.read(), second.read()]).toEqual([0, 0]);
  expect(app.time.getState()).toBe(state);
  expect(listener).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  app.time.seek(20);
  expect(first.prepareFrame).toHaveBeenLastCalledWith(20, true);
  expect(second.prepareFrame).toHaveBeenLastCalledWith(20, true);
  expect(listener).toHaveBeenCalledTimes(1);
  log.length = 0;
  second.hooks.prepare.mockImplementationOnce(() => {
    throw new Error('prepare');
  });
  expect(() => app.time.seek(45)).toThrow();
  expect(log).toEqual(['prepare:a:false', 'prepare:b:false', 'dispose:a']);
  expect(app.time.getState().currentTime).toBe(20);
  await app.dispose();
});

it('preserves a committed frame despite notification or cleanup errors, and blocks recursive writes', async () => {
  const output = binding('a');
  const { app, onError } = setup({ a: output.handle });
  await app.init({ data, layers: [layer('a')] });
  const rows = app.data.get('rows')!;
  const busy = expect.objectContaining({ code: 'APP_INVALID_STATE', detail: { reason: 'busy' } });
  output.hooks.apply.mockImplementationOnce(() => {
    expect(() => app.time.seek(40)).toThrow(busy);
    expect(() => rows.update([])).toThrow(busy);
    expect(() => app.layers.setVisibility('a', false)).toThrow(busy);
  });
  output.hooks.afterCommit.mockImplementationOnce(() => {
    throw new Error('notification');
  });
  output.hooks.dispose.mockImplementationOnce(() => {
    throw new Error('cleanup');
  });
  app.time.seek(50);
  expect(onError).toHaveBeenCalledTimes(2);
  expect(output.read()).toBe(50);
  expect(app.time.getState().currentTime).toBe(50);
  const stop = rows.registerUpdateParticipant!(() => ({
    apply: () => app.time.seek(90),
    rollback() {},
  }));
  expect(() => rows.update([])).toThrow(busy);
  stop();
  expect(app.time.getState().currentTime).toBe(50);
  await app.dispose();
});

it('pauses on automatic failure, reports once, and quarantines a failed rollback until replacement', async () => {
  const clock = fakeClock();
  const output = binding('a');
  const other = binding('b');
  const handles = { a: output.handle, b: other.handle };
  const { app, onError } = setup(handles);
  await app.init({ data, time: { autoPlay: true }, layers: [layer('a'), layer('b')] });
  const failure = new Error('rollback failure');
  output.hooks.apply.mockImplementationOnce(() => {
    throw new Error('write');
  });
  output.hooks.rollback.mockImplementationOnce(() => {
    throw failure;
  });
  clock.advance(15);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(
    expect.objectContaining({ stage: 'time-frame', cleanupErrors: [failure] })
  );
  expect(app.time.getState()).toMatchObject({ currentTime: 0, playing: false });
  expect(clock.pending.size).toBe(0);
  app.time.seek(50);
  expect(output.prepareFrame).toHaveBeenCalledTimes(2);
  expect(other.read()).toBe(50);
  await app.layers.remove('a');
  const fresh = binding('a');
  handles.a = fresh.handle;
  await app.layers.add(layer('a'));
  expect(fresh.read()).toBe(50);
  await app.dispose();
});

it('recovers a failed range change without undoing a published layer or emitting a partial frame', async () => {
  const first = binding('a');
  const second = binding('b');
  first.range({ start: 0, end: 20 });
  second.range({ start: 40, end: 80 });
  const { app, onError } = setup({ a: first.handle, b: second.handle });
  await app.init({ data, layers: [layer('a'), layer('b')] });
  app.time.seek(65);
  const listener = vi.fn();
  app.time.subscribe(listener);
  first.hooks.apply.mockImplementationOnce(() => {
    throw new Error('clamp');
  });
  await app.layers.remove('b');
  expect(app.layers.get('b')).toBeUndefined();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(listener).not.toHaveBeenCalled();
  expect(app.time.getState().currentTime).toBe(65);
  expect(first.read()).toBe(65);
  app.time.seek(60);
  expect(app.time.getState()).toMatchObject({ currentTime: 20, range: { start: 0, end: 20 } });
  expect(first.read()).toBe(20);
  expect(first.prepareFrame).toHaveBeenLastCalledWith(20, true);
  expect(listener).toHaveBeenCalledTimes(1);
  await app.dispose();
});

it('keeps the last successful frame and cancels scheduling when manual seek fails during play', async () => {
  const clock = fakeClock();
  const output = binding('a');
  const { app, onError } = setup({ a: output.handle });
  await app.init({ data, layers: [layer('a')], time: { autoPlay: true } });
  clock.advance(10);
  const stale = [...clock.pending.values()][0];
  output.hooks.prepare.mockImplementationOnce(() => {
    throw new Error('seek failed');
  });
  expect(() => app.time.seek(90)).toThrow(expect.objectContaining({ stage: 'time-frame' }));
  stale(70);
  expect(output.read()).toBe(10);
  expect(clock.pending.size).toBe(0);
  expect(app.time.getState()).toMatchObject({ playing: false, currentTime: 10 });
  expect(onError).not.toHaveBeenCalled();
  app.time.seek(10);
  expect(output.prepareFrame).toHaveBeenLastCalledWith(10, true);
  await app.dispose();
});

it('releases the tree and clock on an initial frame failure without a ready event', async () => {
  const clock = fakeClock();
  const output = binding('a');
  output.hooks.apply.mockImplementationOnce(() => {
    throw new Error('initial frame');
  });
  const { app, adapter } = setup({ a: output.handle });
  const ready = vi.fn();
  app.events.on('app:ready', ready);
  await expect(
    app.init({ data, time: { autoPlay: true }, layers: [layer('a')] })
  ).rejects.toMatchObject({ stage: 'time-frame' });
  expect(ready).not.toHaveBeenCalled();
  expect(clock.pending.size).toBe(0);
  expect(adapter.handles).toHaveLength(0);
  expect(output.handle.dispose).toHaveBeenCalledTimes(1);
  expect(app.status).toBe('error');
  await app.dispose();
});
