import { expect, it, vi } from 'vitest';
import { prepareHighlight } from '../src/highlight-style.js';

it('restores the last committed overlay after multiple edits', () => {
  const target = { setHighlightStyle: vi.fn() };
  const prepare = prepareHighlight(target, { strokeWidth: 2 });
  prepare({ strokeWidth: 7 }).apply();
  const next = prepare(null);
  next.apply();
  next.rollback();
  expect(target.setHighlightStyle).toHaveBeenLastCalledWith({ strokeWidth: 7 });
});
