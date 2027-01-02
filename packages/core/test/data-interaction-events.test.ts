import { describe, expect, it, vi } from 'vitest';
import { createGISApp } from '../src/index.js';
import type { DataProcessor, GISPlugin, ToolDefinition } from '../src/types.js';

describe('DataService', () => {
  it('loads inline data through a registered processor and disposes datasets', async () => {
    const app = createGISApp();
    const process = vi.fn((input: unknown, _context: Parameters<DataProcessor['process']>[1]) => ({
      result: input,
    }));
    const processor: DataProcessor = { process };
    const plugin: GISPlugin = {
      name: 'data-plugin',
      install(runtime, _options, resources) {
        runtime.registerDataProcessor('wrap', processor, resources);
      },
    };
    app.use(plugin);
    await app.init({});
    const dataSet = await app.data.load(
      { type: 'inline', data: [1, 2] },
      { id: 'numbers', processor: 'wrap' }
    );
    expect(dataSet.status).toBe('ready');
    expect(dataSet.data).toEqual({ result: [1, 2] });
    expect(process).toHaveBeenCalledOnce();
    await app.data.remove('numbers');
    expect(dataSet.status).toBe('disposed');
    expect(dataSet.data).toBeUndefined();
    await app.dispose();
  });

  it('allows updates while retained and releases each lease only once', async () => {
    const app = createGISApp();
    await app.init({});
    const data = await app.data.load<number>({ type: 'inline', data: 1 });
    const first = data.retain!();
    const second = data.retain!();
    try {
      first();
      first();
      data.update(2);
      expect(data.data).toBe(2);
      await expect(data.dispose()).rejects.toMatchObject({
        code: 'APP_INVALID_STATE',
        detail: { dataSetId: data.id, reason: 'dataset-in-use' },
      });
      second();
      await app.data.remove(data.id);
      expect(data.status).toBe('disposed');
      expect(() => data.retain!()).toThrow();
    } finally {
      first();
      second();
      await app.dispose();
    }
  });

  it('records failed loads and rejects duplicate dataset ids', async () => {
    const app = createGISApp();
    await app.init({});
    await expect(app.data.load({ type: 'url', url: '' }, { id: 'invalid' })).rejects.toMatchObject({
      code: 'DATA_LOAD_FAILED',
    });
    expect(app.data.get('invalid')?.status).toBe('error');
    await expect(
      app.data.load({ type: 'inline', data: 1 }, { id: 'invalid' })
    ).rejects.toMatchObject({ code: 'DATASET_DUPLICATE' });
    await app.dispose();
  });
});

describe('InteractionService and EventService', () => {
  it('notifies selection subscribers and emits feature events', async () => {
    const app = createGISApp();
    await app.init({});
    const selections: unknown[] = [];
    const select = app.interactions.onSelect((feature) => selections.push(feature));
    const event = vi.fn();
    app.events.on('feature:selected', event);
    app.interactions.select({
      feature: { id: 7, layerId: 'roads', properties: { class: 'primary' } },
    });
    app.interactions.clearSelection();
    expect(selections).toHaveLength(2);
    expect(selections[0]).toMatchObject({ layerId: 'roads', id: 7 });
    expect(event).toHaveBeenCalledTimes(2);
    select();
    await app.dispose();
  });

  it('activates tools exclusively and deactivates an active tool during disposal', async () => {
    const app = createGISApp();
    const events: string[] = [];
    const first: ToolDefinition = {
      id: 'first',
      activate: () => {
        events.push('first+');
      },
      deactivate: () => {
        events.push('first-');
      },
    };
    const second: ToolDefinition = {
      id: 'second',
      activate: () => {
        events.push('second+');
      },
      deactivate: () => {
        events.push('second-');
      },
    };
    app.use({
      name: 'tools',
      install(runtime, _options, resources) {
        runtime.registerTool('first', first, resources);
        runtime.registerTool('second', second, resources);
      },
    });
    await app.init({});
    await app.interactions.activateTool('first');
    await app.interactions.activateTool('second');
    expect(events).toEqual(['first+', 'first-', 'second+']);
    await app.dispose();
    expect(events).toEqual(['first+', 'first-', 'second+', 'second-']);
  });

  it('supports once listeners and unsubscribe during event dispatch', async () => {
    const app = createGISApp();
    await app.init({});
    const calls: string[] = [];
    app.events.once('app:ready', () => calls.push('once'));
    let stop: () => void = () => {};
    stop = app.events.on('app:ready', () => {
      calls.push('normal');
      stop();
    });
    app.events.emit('app:ready', { appId: app.id });
    app.events.emit('app:ready', { appId: app.id });
    expect(calls).toEqual(['once', 'normal']);
    await app.dispose();
  });
});

it('rolls back every attempted data consumer in reverse order and releases prepared resources', async () => {
  const app = createGISApp();
  await app.init({});
  try {
    const dataset = await app.data.load<number>({ type: 'inline', data: 1 });
    if (!dataset.registerUpdateParticipant) throw new Error('Missing data change registration');
    const failure = new Error('second consumer wrote partially');
    const sequence: string[] = [];
    const writes = { first: 1, second: 1 };
    const observer = vi.fn();
    dataset.subscribe(observer);
    for (const key of ['first', 'second'] as const) {
      dataset.registerUpdateParticipant((next) => {
        sequence.push('prepare ' + key);
        const previous = writes[key];
        return {
          apply() {
            sequence.push('apply ' + key);
            writes[key] = next;
            if (key === 'second') throw failure;
          },
          rollback() {
            sequence.push('rollback ' + key);
            writes[key] = previous;
          },
          dispose() {
            sequence.push('dispose ' + key);
          },
        };
      });
    }
    expect(() => dataset.update(2)).toThrow(failure);
    expect(sequence).toEqual([
      'prepare first',
      'prepare second',
      'apply first',
      'apply second',
      'rollback second',
      'rollback first',
      'dispose second',
      'dispose first',
    ]);
    expect(writes).toEqual({ first: 1, second: 1 });
    expect(dataset.data).toBe(1);
    expect(observer).not.toHaveBeenCalled();
  } finally {
    await app.dispose();
  }
});

it('rejects reentrant data updates and reports observer failures after a commit', async () => {
  const app = createGISApp();
  await app.init({});
  try {
    const dataset = await app.data.load<number>({ type: 'inline', data: 1 });
    if (!dataset.registerUpdateParticipant) throw new Error('Missing data change registration');
    const reported = vi.fn();
    const cleanup = vi.fn();
    const observer = vi.fn();
    const failure = new Error('observer failed');
    app.events.on('app:error', reported);
    dataset.registerUpdateParticipant(() => ({
      apply() {
        expect(() => dataset.update(3)).toThrow('processing an update');
        expect(dataset.data).toBe(1);
      },
      rollback() {},
      dispose: cleanup,
    }));
    dataset.subscribe(() => {
      expect(() => dataset.update(4)).toThrow('processing an update');
      throw failure;
    });
    dataset.subscribe(observer);
    expect(() => dataset.update(2)).not.toThrow();
    expect(dataset.data).toBe(2);
    expect(observer).toHaveBeenCalledExactlyOnceWith(2);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(reported).toHaveBeenCalledExactlyOnceWith({
      error: expect.objectContaining({ stage: 'data-observer', cause: failure }),
    });
  } finally {
    await app.dispose();
  }
});

it('rolls back fallible consumer finalization before publishing new dataset contents', async () => {
  const app = createGISApp();
  await app.init({});
  try {
    const data = await app.data.load<number>({ type: 'inline', data: 1 });
    const observe = vi.fn();
    data.subscribe(observe);
    const failure = new Error('finalization failed');
    let engine = 1;
    let derived = 1;
    const afterCommit = vi.fn();
    data.registerUpdateParticipant!((next) => ({
      apply() {
        engine = next;
      },
      commit() {
        derived = next;
        throw failure;
      },
      rollback() {
        engine = 1;
        derived = 1;
      },
      afterCommit,
    }));
    expect(() => data.update(2)).toThrow(failure);
    expect([data.data, engine, derived]).toEqual([1, 1, 1]);
    expect(afterCommit).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  } finally {
    await app.dispose();
  }
});
