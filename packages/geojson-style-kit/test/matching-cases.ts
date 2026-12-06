export const baseColor = '#123456';
export const missingColor = '#777777';
export const categoryItems = [
  { id: 'number', label: 'Number', value: 1, color: '#ff0000', count: 1 },
  { id: 'string', label: 'String', value: '1', color: '#00ff00', count: 1 },
  { id: 'boolean', label: 'Boolean', value: true, color: '#0000ff', count: 1 },
  { id: 'empty', label: 'Empty', value: '', color: '#440044', count: 1 },
] as const;
export const intervalItems = [
  { id: 'low', label: 'Low', min: 0, max: 2, includeMax: false, color: '#00ff00', count: 1 },
  { id: 'high', label: 'High', min: 2, max: 4, includeMax: true, color: '#ff0000', count: 1 },
] as const;
type Expected = 'noData' | 'invalid' | 'unmatched' | 'matched';
interface MatchCase {
  name: string;
  value: unknown;
  status: Expected;
  color: string;
  ruleId?: string;
}
const missingAndInvalid: readonly MatchCase[] = [
  { name: 'undefined', value: undefined, status: 'noData', color: missingColor },
  { name: 'null', value: null, status: 'noData', color: missingColor },
  { name: 'NaN', value: NaN, status: 'invalid', color: baseColor },
  { name: 'infinity', value: Infinity, status: 'invalid', color: baseColor },
  { name: 'object', value: { value: 1 }, status: 'invalid', color: baseColor },
];
export const categoryCases: readonly MatchCase[] = [
  ...categoryItems.map(({ label, value, id, color }) => ({
    name: label,
    value,
    status: 'matched' as const,
    color,
    ruleId: id,
  })),
  { name: 'false', value: false, status: 'unmatched', color: baseColor },
  { name: 'typed sentinel', value: '01', status: 'unmatched', color: baseColor },
  ...missingAndInvalid,
];
export const intervalCases: readonly MatchCase[] = [
  { name: 'below minimum', value: -1, status: 'unmatched', color: baseColor },
  {
    name: 'lower endpoint',
    value: 0,
    status: 'matched',
    color: intervalItems[0].color,
    ruleId: 'low',
  },
  {
    name: 'left interval interior',
    value: 1,
    status: 'matched',
    color: intervalItems[0].color,
    ruleId: 'low',
  },
  {
    name: 'shared endpoint',
    value: 2,
    status: 'matched',
    color: intervalItems[1].color,
    ruleId: 'high',
  },
  {
    name: 'final endpoint',
    value: 4,
    status: 'matched',
    color: intervalItems[1].color,
    ruleId: 'high',
  },
  { name: 'above maximum', value: 5, status: 'unmatched', color: baseColor },
  { name: 'numeric text', value: '2', status: 'unmatched', color: baseColor },
  ...missingAndInvalid,
];
export const frequencyInputs = [3500, ' 3500 ', 1800, 'invalid', null, 0, Infinity] as const;
export const frequencyObservations = [3500, 3500, 1800] as const;
