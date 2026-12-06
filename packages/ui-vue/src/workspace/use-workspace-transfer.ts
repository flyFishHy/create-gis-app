import { onBeforeUnmount, shallowRef, useTemplateRef } from 'vue';
import { GISRuntimeError, parseGISAppConfig, type GISApp } from '@gis-kit/gis-core';
import type { LocaleService, VueUIOptions } from '../types.js';
import {
  browserWorkspaceOptions,
  captureWorkspaceConfig,
  stageWorkspaceImport,
} from '../workspace-config.js';

type TransferOptions = Pick<
  VueUIOptions,
  'workspaceStorageKey' | 'workspaceConfig' | 'prepareWorkspaceImport'
>;

export function useWorkspaceTransfer(app: GISApp, locale: LocaleService, options: TransferOptions) {
  const workspaceError = shallowRef('');
  const importing = shallowRef(false);
  const importInput = useTemplateRef<HTMLInputElement>('workspaceImport');
  let disposed = false;
  onBeforeUnmount(() => {
    disposed = true;
  });

  function exportWorkspace() {
    workspaceError.value = '';
    try {
      const config = captureWorkspaceConfig(app, browserWorkspaceOptions(options.workspaceConfig));
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'gis-workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (cause) {
      const detail =
        cause instanceof GISRuntimeError && cause.stage === 'scene-export'
          ? ' ' + cause.message
          : '';
      workspaceError.value = locale.t('workspace.exportFailed') + detail;
    }
  }

  async function importWorkspace() {
    const input = importInput.value;
    const file = input?.files?.[0];
    const key = options.workspaceStorageKey;
    if (!file || !input || !key || importing.value) {
      return;
    }
    input.value = '';
    workspaceError.value = '';
    importing.value = true;
    try {
      const incoming = parseGISAppConfig(JSON.parse(await file.text()));
      const prepared = await options.prepareWorkspaceImport?.(incoming);
      const config = prepared ? parseGISAppConfig(prepared) : incoming;
      app.layers.validateConfig(config.layers ?? []);
      if (disposed) {
        return;
      }
      stageWorkspaceImport(key, config);
      window.location.reload();
    } catch (cause) {
      const quota = cause instanceof DOMException && cause.name === 'QuotaExceededError';
      workspaceError.value = locale.t(quota ? 'workspace.storageFull' : 'workspace.importFailed');
    } finally {
      importing.value = false;
    }
  }

  return { workspaceError, importing, importInput, exportWorkspace, importWorkspace };
}
