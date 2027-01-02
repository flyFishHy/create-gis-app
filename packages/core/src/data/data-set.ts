import { GISRuntimeError } from '../errors.js';
import type { DataChangeParticipant, DataSet, PreparedDataChange } from '../types/data.js';
import { applyEngineEffects } from '../layers/layer-engine-effects.js';
import type { Unsubscribe } from '../types/common.js';

interface DataSetOptions {
  readonly report: (cause: unknown) => void;
  readonly changed: () => void;
  readonly assertWritable: () => void;
  readonly transact: (operation: () => void) => void;
}

export class DataSetImpl<T> implements DataSet<T> {
  private readonly participants = new Set<DataChangeParticipant<T>>();
  private updating = false;
  private retained = 0;
  private readonly listeners = new Set<(data: T) => void>();
  private readonly validators = new Set<(data: T) => void>();
  private currentStatus: DataSet<T>['status'] = 'loading';
  private currentData?: T;
  private currentError?: Error;

  constructor(
    readonly id: string,
    readonly cancel: () => void,
    private readonly options: DataSetOptions
  ) {}

  get status(): DataSet<T>['status'] {
    return this.currentStatus;
  }
  get data(): T | undefined {
    return this.currentData;
  }
  get error(): Error | undefined {
    return this.currentError;
  }

  setReady(data: T): void {
    this.assertActive();
    this.currentData = data;
    this.currentError = undefined;
    this.currentStatus = 'ready';
    this.options.changed();
  }

  setError(error: Error): void {
    if (this.currentStatus === 'disposed') {
      return;
    }
    this.currentError = error;
    this.currentStatus = 'error';
    this.options.changed();
  }

  subscribe(listener: (data: T) => void): Unsubscribe {
    this.assertActive();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update(data: T): void {
    this.assertActive();
    this.assertIdle();
    this.options.assertWritable();
    this.updating = true;
    try {
      this.options.transact(() => this.commitData(data));
      for (const listener of [...this.listeners]) {
        this.notify(() => listener(data));
      }
    } finally {
      this.updating = false;
    }
  }

  private commitData(data: T): void {
    const changes: PreparedDataChange[] = [];
    try {
      for (const validator of [...this.validators]) {
        validator(data);
      }
      for (const prepare of [...this.participants]) {
        changes.push(prepare(data));
      }
      this.options.assertWritable();
      applyEngineEffects(
        [
          ...changes,
          {
            apply: () => changes.forEach((change) => change.commit?.()),
            rollback() {},
          },
        ],
        'data-update'
      );
      this.setReady(data);
      for (const change of changes) {
        this.notify(() => change.afterCommit?.());
      }
    } finally {
      for (const change of changes.reverse()) {
        this.notify(() => change.dispose?.());
      }
    }
  }

  private notify(callback: () => void): void {
    try {
      callback();
    } catch (cause) {
      this.options.report(cause);
    }
  }

  registerUpdateParticipant(prepare: DataChangeParticipant<T>): Unsubscribe {
    this.assertActive();
    this.participants.add(prepare);
    return () => {
      this.participants.delete(prepare);
    };
  }

  validate(validator: (data: T) => void): Unsubscribe {
    this.assertActive();
    this.validators.add(validator);
    return () => this.validators.delete(validator);
  }

  retain(): Unsubscribe {
    this.assertActive();
    this.retained++;
    let released = false;
    return () => {
      if (!released) {
        this.retained--;
        released = true;
      }
    };
  }

  assertDisposable(): void {
    this.assertIdle();
    if (this.retained) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        stage: 'data-remove',
        message: `DataSet "${this.id}" is still in use.`,
        detail: { dataSetId: this.id, reason: 'dataset-in-use' },
      });
    }
  }

  async dispose(): Promise<void> {
    if (this.currentStatus === 'disposed') {
      return;
    }
    this.assertDisposable();
    this.listeners.clear();
    this.validators.clear();
    this.participants.clear();
    this.cancel();
    this.currentData = undefined;
    this.currentStatus = 'disposed';
    this.options.changed();
  }

  assertIdle(): void {
    if (this.updating) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `DataSet "${this.id}" is processing an update.`,
        stage: 'data-update',
        detail: { dataSetId: this.id, reason: 'busy' },
      });
    }
  }

  private assertActive(): void {
    if (this.currentStatus === 'disposed') {
      throw new GISRuntimeError({
        code: 'APP_DISPOSED',
        message: `DataSet "${this.id}" has been disposed.`,
        stage: 'data-update',
      });
    }
  }
}
