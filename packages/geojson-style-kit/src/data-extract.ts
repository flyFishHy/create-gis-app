import { dictionary, invalidOptions, isRecord, readFeatures } from './input.js';
import type {
  DataContextValue,
  DataExtractResult,
  DataPathSegment,
  DataRecord,
  DataSourceConfig,
  GeoJSONInput,
} from './types.js';

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validateSource(source: DataSourceConfig): void {
  if (!isRecord(source) || typeof source.name !== 'string' || source.name.trim() === '') {
    invalidOptions('Expected a non-empty data source name.');
  }
  if (
    !Array.isArray(source.path) ||
    source.path.length === 0 ||
    !Array.from(source.path).every((part) => typeof part === 'string' || isIndex(part))
  ) {
    invalidOptions('Expected a non-empty path of string keys or non-negative integer indices.');
  }
  if (source.iterate !== undefined && !Array.isArray(source.iterate))
    invalidOptions('Expected traversal steps.');
  const keys = new Set<string>();
  for (const step of source.iterate ?? []) {
    if (
      !isRecord(step) ||
      step.over !== 'entries' ||
      typeof step.keyAs !== 'string' ||
      step.keyAs.trim() === '' ||
      keys.has(step.keyAs)
    ) {
      invalidOptions('Expected an entries step with a unique non-empty keyAs.');
    }
    keys.add(step.keyAs);
  }
  if (source.metricKey !== undefined && !keys.has(source.metricKey))
    invalidOptions('metricKey must refer to a traversal key.');
  if (source.where === undefined) return;
  if (!isRecord(source.where)) invalidOptions('Expected comparison conditions.');
  for (const key of Object.getOwnPropertyNames(source.where)) {
    const condition = source.where[key];
    if (
      !keys.has(key) ||
      !isRecord(condition) ||
      Reflect.ownKeys(condition).length !== 1 ||
      !Object.hasOwn(condition, 'eq') ||
      (typeof condition.eq !== 'string' && !Number.isFinite(condition.eq))
    ) {
      invalidOptions('Expected a strict equality condition for a declared traversal key.');
    }
  }
}

const pathNotFound = Symbol('path not found');

function resolvePath(root: unknown, path: readonly DataPathSegment[]): unknown {
  let value = root;
  for (const part of path) {
    if (
      Array.isArray(value) &&
      typeof part === 'number' &&
      part < value.length &&
      Object.hasOwn(value, part)
    ) {
      value = value[part] as unknown;
    } else if (isRecord(value) && typeof part === 'string' && Object.hasOwn(value, part)) {
      value = value[part];
    } else {
      return pathNotFound;
    }
  }
  return value;
}

function* entries(value: unknown): Generator<readonly [DataContextValue, unknown]> {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (Object.hasOwn(value, index)) yield [index, value[index]];
    }
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) yield [key, value[key]];
  }
}

function visitLeaves(
  node: unknown,
  steps: readonly { key: string; expected?: DataContextValue }[],
  emit: (value: unknown, context: DataRecord['context']) => void
): number {
  if (steps.length === 0) {
    emit(node, dictionary<DataContextValue>());
    return 0;
  }
  const context = dictionary<DataContextValue>();
  const stack = [{ entries: entries(node), filtered: false }];
  let filteredCount = 0;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const entry = frame.entries.next();
    if (entry.done) {
      stack.pop();
      continue;
    }
    const [key, value] = entry.value;
    const step = steps[stack.length - 1];
    const filtered = frame.filtered || (step.expected !== undefined && step.expected !== key);
    if (!filtered) context[step.key] = key;
    if (stack.length < steps.length) {
      stack.push({ entries: entries(value), filtered });
    } else if (filtered) {
      filteredCount++;
    } else {
      emit(value, Object.assign(dictionary<DataContextValue>(), context));
    }
  }
  return filteredCount;
}

export function extractDataRecords(
  input: GeoJSONInput,
  source: DataSourceConfig
): DataExtractResult {
  validateSource(source);
  const features = readFeatures(input);
  const steps = (source.iterate ?? []).map(({ keyAs }) => ({
    key: keyAs,
    expected:
      source.where && Object.hasOwn(source.where, keyAs) ? source.where[keyAs].eq : undefined,
  }));
  const records: DataRecord[] = [];
  let pathFoundFeatureCount = 0;
  let emittedFeatureCount = 0;
  let filteredRecordCount = 0;
  for (const [featureIndex, feature] of features.entries()) {
    const root = resolvePath(feature, source.path);
    if (root === pathNotFound) continue;
    pathFoundFeatureCount++;
    const previousCount = records.length;
    filteredRecordCount += visitLeaves(root, steps, (value, context) => {
      records.push({ source: source.name, featureIndex, feature, value, context });
    });
    if (previousCount !== records.length) emittedFeatureCount++;
  }
  return {
    source: source.name,
    ...(source.metricKey === undefined ? {} : { metricKey: source.metricKey }),
    records,
    statistics: {
      featureCount: features.length,
      pathFoundFeatureCount,
      emittedFeatureCount,
      recordCount: records.length,
      filteredRecordCount,
    },
  };
}
