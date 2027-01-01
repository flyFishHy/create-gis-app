import { expect, it } from 'vitest';
import { highlightPaint } from '../src/highlight-style.js';

it('keeps native defaults separate and normalizes hex alpha and physical width', () => {
  expect(highlightPaint('grid', null)).toEqual({ width: 2, color: [0.9843, 0.749, 0.1412, 1] });
  expect(highlightPaint('sector', { strokeWidth: 8 })).toEqual({
    width: 8,
    color: [1, 0.72, 0.13, 1],
  });
  expect(highlightPaint('grid', { strokeColor: '#f008' }).color).toEqual([1, 0, 0, 136 / 255]);
  expect(highlightPaint('sector', { strokeColor: '#00ff0080' }).color).toEqual([
    0,
    1,
    0,
    128 / 255,
  ]);
  for (const strokeWidth of [0, NaN, Infinity, 1e-80, 1e42]) {
    expect(() => highlightPaint('grid', { strokeWidth })).toThrow();
  }
  expect(() => highlightPaint('sector', { strokeColor: 'oops' })).toThrow();
});
