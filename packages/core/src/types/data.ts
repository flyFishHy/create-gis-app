import type { JsonValue, Unsubscribe } from './common.js';
import type { AppContext } from './app.js';

export interface DataSourceConfig {
  readonly id?: string;
  readonly type: 'url' | 'inline';
  readonly url?: string;
  readonly data?: JsonValue;
  readonly format?: 'json' | 'text';
}

export interface DataLoadOptions {
  readonly id?: string;
  readonly signal?: AbortSignal;
  readonly processor?: string;
}

/** Synchronous engine work prepared before a DataSet write. Rollback covers partial writes. */
export interface PreparedDataChange {
  apply(): void;
  rollback(): void;
  /** Finalize fallible work after every apply. Rollback must undo this work too. */
  commit?(): void;
  /** Notify after data and consumer work have committed. */
  afterCommit?(): void;
  /** Release temporary resources whether or not the write succeeds. */
  dispose?(): void;
}

export type DataChangeParticipant<T> = (next: T) => PreparedDataChange;

export interface DataSet<T = unknown> {
  readonly id: string;
  readonly status: 'loading' | 'ready' | 'error' | 'disposed';
  readonly data?: T;
  readonly error?: Error;
  subscribe(listener: (data: T) => void): Unsubscribe;
  /** Pure synchronous validation before update commits; throwing preserves old data. */
  validate(validator: (data: T) => void): Unsubscribe;
  registerUpdateParticipant?(prepare: DataChangeParticipant<T>): Unsubscribe;
  /** Prevent removal while a consumer holds this instance. Updates remain writable. */
  retain?(): Unsubscribe;
  update(data: T): void;
  dispose(): Promise<void>;
}

export interface DataService {
  load<T = unknown>(source: DataSourceConfig, options?: DataLoadOptions): Promise<DataSet<T>>;
  get<T = unknown>(id: string): DataSet<T> | undefined;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

export interface DataProcessor<Input = unknown, Output = unknown> {
  process(input: Input, context: AppContext): Output | Promise<Output>;
}
