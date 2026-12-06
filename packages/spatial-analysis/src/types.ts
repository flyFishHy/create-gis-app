export interface GridSpec {
  readonly crs: string; // EPSG:3857 或调用方已知的平面 CRS 标识
  readonly cellSize: number; // 正、有限，单位为 grid CRS 的坐标单位
  readonly origin?: readonly [number, number]; // 默认 [0,0]
}
export type Properties = Readonly<Record<string, unknown>>;
export interface XYPoint {
  readonly x: number;
  readonly y: number;
  readonly properties?: Properties | null;
}
export interface GeoJSONPointInput {
  readonly kind: 'geojson';
  readonly data: unknown; // 入口完整校验 FeatureCollection；逐条校验 Point
}
export interface XYInput {
  readonly kind: 'xy';
  readonly crs: string;
  readonly points: readonly XYPoint[];
}
export interface PackedXYInput {
  readonly kind: 'packed-xy';
  readonly crs: string;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly fields: Readonly<Record<string, PackedNumericColumn>>;
}
export interface PackedNumericColumn {
  readonly values: Float64Array;
  readonly validity?: Uint8Array; // 0 缺失、1 数值、2 非法
}
export type GridInput = GeoJSONPointInput | XYInput | PackedXYInput;
export type GridOperation = 'count' | 'sum' | 'avg' | 'min' | 'max';
export interface GridMetric {
  readonly id: string; // 输出指标 ID，唯一
  readonly field: string; // 直接属性名，不解析嵌套路径
  readonly operation: GridOperation;
}
export interface GridAggregateOptions {
  readonly grid: GridSpec;
  readonly metrics?: readonly GridMetric[]; // 默认 []，仅统计 pointCount
  readonly extent?: readonly [number, number, number, number];
  readonly invalidPointPolicy?: 'skip' | 'error'; // 默认 skip
  readonly membership?: 'none' | 'indices'; // 默认 none
  readonly limits?: {
    readonly maxPoints?: number;
    readonly maxCells?: number;
  };
}
export interface GridMetricColumn {
  readonly metric: GridMetric;
  readonly values: Float64Array; // NaN 表示无有效聚合值；count 永远有限
  readonly validCounts: Uint32Array;
  readonly missingCounts: Uint32Array;
  readonly invalidCounts: Uint32Array;
}
export interface GridMembership {
  readonly offsets: Uint32Array; // cellCount + 1
  readonly indices: Uint32Array; // 原始输入行号，按 cell 连续排列
}
export interface GridStats {
  readonly inputCount: number;
  readonly acceptedCount: number;
  readonly invalidPointCount: number;
  readonly outsideExtentCount: number;
  readonly cellCount: number;
}
export interface GridResult {
  readonly grid: Required<GridSpec>;
  readonly bounds: readonly [number, number, number, number] | null;
  readonly stats: GridStats;
  readonly ix: Float64Array; // safe integer，不用 Int32 截断
  readonly iy: Float64Array;
  readonly pointCounts: Uint32Array;
  readonly metrics: readonly GridMetricColumn[];
  readonly membership?: GridMembership;
}

export interface GridCellIndex {
  readonly ix: number;
  readonly iy: number;
}
export type GridBounds = readonly [number, number, number, number];
export interface GridCellMetric {
  readonly value: number | null;
  readonly validCount: number;
  readonly missingCount: number;
  readonly invalidCount: number;
}
export interface GridCell extends GridCellIndex {
  readonly id: string;
  readonly bounds: GridBounds;
  readonly pointCount: number;
  readonly metrics: Readonly<Record<string, GridCellMetric>>;
}
