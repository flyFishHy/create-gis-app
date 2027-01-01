import test from 'node:test'
import assert from 'node:assert/strict'
import { hexToHsv, hsvToHex, normalizeHex } from '../src/components/ColorPicker/color.ts'

test('HEX validates and normalizes shorthand', () => {
  assert.equal(normalizeHex(' aB3 '), '#AABB33')
  for (const bad of ['', '#F', '#FFF0', 'rrr', '##123456', '12345678'])
    assert.equal(normalizeHex(bad), null)
})
test('gray preserves hue', () => {
  assert.equal(hexToHsv('#454545', 220).h, 220)
})
test('primary colors and hue wrap', () => {
  for (const [i, expected] of [
    '#FF0000',
    '#FFFF00',
    '#00FF00',
    '#00FFFF',
    '#0000FF',
    '#FF00FF',
    '#FF0000'
  ].entries()) {
    assert.equal(hsvToHex({ h: i * 60, s: 1, v: 1 }), expected)
  }
})
test('HEX → HSV → HEX, 4096 samples', () => {
  for (let n = 0; n < 4096; n++) {
    const c = normalizeHex(n.toString(16).padStart(3, '0'))
    assert.equal(hsvToHex(hexToHsv(c)), c)
  }
})
