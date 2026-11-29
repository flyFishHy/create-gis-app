import type { InjectionKey } from 'vue';
import type { GISApp } from '@gis-kit/gis-core';

export const GISAppKey: InjectionKey<GISApp> = Symbol('gis-kit.gis-app');
