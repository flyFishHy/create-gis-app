import { vi } from 'vitest';

export function fakeClock() {
  let now = 0;
  let serial = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
    const id = serial++;
    pending.set(id, frame);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  return {
    pending,
    advance(ms: number) {
      now += ms;
      for (const [id, frame] of [...pending]) {
        pending.delete(id);
        frame(now);
      }
    },
  };
}
