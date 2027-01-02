import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createGISApp,
  type GISApp,
  type AppContext,
  type TimeService,
  type TimeState,
} from '../src/index.js';
import { fakeClock } from './fake-playback-clock.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const range = { start: 0, end: 2000 };

it('retains the legacy structural contracts and exposes one clock through a chained factory', async () => {
  expectTypeOf<Omit<GISApp, 'time'>>().toMatchTypeOf<GISApp>();
  expectTypeOf<Omit<AppContext, 'time'>>().toMatchTypeOf<AppContext>();
  const app = createGISApp().use({
    name: 'clock',
    install(host) {
      expectTypeOf(host.time).toEqualTypeOf<TimeService | undefined>();
      expect(host.time).toBe(host.context.time);
    },
  });
  expectTypeOf(app.time).toEqualTypeOf<TimeService>();
  expectTypeOf(app.context.time).toEqualTypeOf<TimeService>();
  expect(app.time).toBe(app.context.time);
  expect(app.time.getState()).toEqual({
    range: null,
    currentTime: null,
    speed: 1,
    playing: false,
    loop: false,
  });
  const listener = vi.fn();
  const unsubscribe = app.time.subscribe(listener);
  expect(listener).not.toHaveBeenCalled();
  expect(() => app.time.play()).toThrow(expect.objectContaining({ code: 'APP_INVALID_STATE' }));
  await app.init({ time: { range, currentTime: -1 } });
  expect(listener).toHaveBeenCalledTimes(1);
  const snapshot = listener.mock.calls[0][0];
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot.range)).toBe(true);
  expect(snapshot.currentTime).toBe(0);
  app.time.seek(0);
  app.time.pause();
  app.time.setLoop(false);
  app.time.setSpeed(1);
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  unsubscribe();
  app.time.seek(4000);
  expect(snapshot.currentTime).toBe(0);
  expect(app.time.getState().currentTime).toBe(2000);
  expect(listener).toHaveBeenCalledTimes(1);
  await app.dispose();
  expect(() => app.time.stop()).toThrow(expect.objectContaining({ code: 'APP_DISPOSED' }));
  unsubscribe();
});

it('uses one monotonic clock, reanchors speed and ignores cancelled callbacks', async () => {
  const clock = fakeClock();
  const app = createGISApp();
  await app.init({ time: { range, speed: 2 } });
  const time = app.time;
  time.play();
  time.play();
  expect(clock.pending.size).toBe(1);
  clock.advance(250);
  expect(time.getState().currentTime).toBe(500);
  const stale = [...clock.pending.values()][0];
  time.setSpeed(4);
  stale(800);
  expect(clock.pending.size).toBe(1);
  expect(time.getState().currentTime).toBe(500);
  clock.advance(250);
  expect(time.getState().currentTime).toBe(1500);
  time.pause();
  clock.advance(4000);
  expect(time.getState()).toMatchObject({ currentTime: 1500, playing: false });
  time.play();
  clock.advance(125);
  expect(time.getState()).toMatchObject({ currentTime: 2000, playing: false });
  expect(clock.pending.size).toBe(0);
  time.play();
  expect(time.getState().currentTime).toBe(0);
  time.seek(500);
  clock.advance(20);
  expect(time.getState()).toMatchObject({ currentTime: 580, playing: true });
  time.stop();
  expect(time.getState()).toMatchObject({ currentTime: 0, playing: false });
  expect(clock.pending.size).toBe(0);
  await app.dispose();
});

it('plays after ready, preserves the closed end and wraps arbitrary overshoots', async () => {
  const clock = fakeClock();
  const app = createGISApp();
  const beforeAuto = vi.fn(() => app.time.getState().playing);
  app.events.on('app:ready', beforeAuto);
  await app.init({ time: { range: { start: -100, end: 100 }, autoPlay: true, loop: true } });
  expect(beforeAuto).toHaveReturnedWith(false);
  expect(clock.pending.size).toBe(1);
  clock.advance(200);
  expect(app.time.getState()).toMatchObject({ currentTime: 100, playing: true });
  clock.advance(605);
  expect(app.time.getState().currentTime).toBe(-95);
  app.time.setLoop(false);
  clock.advance(5000);
  expect(app.time.getState()).toMatchObject({ currentTime: 100, playing: false });
  expect(clock.pending.size).toBe(0);
  await app.dispose();
});

it('keeps an empty or single-point clock paused and validates commands', async () => {
  const clock = fakeClock();
  const app = createGISApp();
  await app.init({ time: { currentTime: 45, autoPlay: true } });
  const { time } = app;
  time.play();
  time.stop();
  expect(time.getState()).toMatchObject({ range: null, currentTime: null, playing: false });
  for (const command of [
    () => time.seek(0),
    () => time.seek(0.5),
    () => time.seek(Infinity),
    () => time.setSpeed(-1),
    () => time.setSpeed(NaN),
    () => time.setLoop(1 as unknown as boolean),
  ]) {
    expect(command).toThrow(
      expect.objectContaining({ code: 'APP_INVALID_STATE', stage: 'time-control' })
    );
  }
  await app.dispose();
  const single = createGISApp();
  await single.init({ time: { range: { start: 8, end: 8 }, autoPlay: true, loop: true } });
  single.time.play();
  single.time.seek(-100);
  expect(single.time.getState()).toMatchObject({ currentTime: 8, playing: false });
  expect(clock.pending.size).toBe(0);
  await single.dispose();
});

it('supports manual commands without a browser scheduler', async () => {
  vi.stubGlobal('requestAnimationFrame', undefined);
  const app = createGISApp();
  await app.init({ time: { range } });
  app.time.seek(755);
  expect(() => app.time.play()).toThrow(
    expect.objectContaining({ stage: 'time-control', detail: { reason: 'scheduler-unavailable' } })
  );
  expect(app.time.getState()).toMatchObject({ playing: false, currentTime: 755 });
  await app.dispose();
});

it('queues subscriber commands and isolates observer errors after successful writes', async () => {
  const onError = vi.fn();
  const app = createGISApp({ onError });
  await app.init({ time: { range } });
  const seen: number[] = [];
  app.time.subscribe(({ currentTime }) => {
    if (currentTime === 1) {
      app.time.seek(2);
      app.time.seek(3);
      throw new Error('observer');
    }
  });
  app.time.subscribe((snapshot: TimeState) => {
    seen.push(snapshot.currentTime!, app.time.getState().currentTime!);
  });
  app.time.seek(1);
  expect(seen).toEqual([1, 1, 2, 2, 3, 3]);
  expect(onError).toHaveBeenCalledTimes(1);
  await app.dispose();
});

it('pauses on overflow, reports once and invalidates outstanding callbacks on disposal', async () => {
  const clock = fakeClock();
  const onError = vi.fn();
  const app = createGISApp({ onError });
  await app.init({ time: { range, speed: Number.MAX_VALUE, autoPlay: true } });
  clock.advance(2);
  expect(app.time.getState()).toMatchObject({ playing: false, currentTime: 0 });
  expect(onError).toHaveBeenCalledTimes(1);
  app.time.setSpeed(1);
  app.time.play();
  const pending = [...clock.pending.values()][0];
  const dispose = app.dispose();
  expect(clock.pending.size).toBe(0);
  pending(100);
  expect(app.time.getState()).toMatchObject({ currentTime: 0, playing: false });
  expect(() => app.time.seek(1)).toThrow(expect.objectContaining({ code: 'APP_DISPOSED' }));
  await dispose;
});

it('isolates applications and only resumes after an explicit play following unmount', async () => {
  const clock = fakeClock();
  const app = createGISApp().use({
    name: 'ui',
    install(host, _options, scope) {
      host.registerUIAdapter({ mount() {}, unmount() {}, dispose() {} }, scope);
    },
  });
  const other = createGISApp();
  await app.init({ time: { range, autoPlay: true } });
  await other.init({ time: { range, autoPlay: true, speed: 2 } });
  await app.mount('map');
  clock.advance(15);
  await app.unmount();
  await app.mount('map');
  clock.advance(20);
  expect(app.time.getState()).toMatchObject({ currentTime: 15, playing: false });
  expect(other.time.getState()).toMatchObject({ currentTime: 70, playing: true });
  app.time.play();
  clock.advance(1);
  expect(app.time.getState().currentTime).toBe(16);
  await app.dispose();
  await other.dispose();
  expect(clock.pending.size).toBe(0);
});
