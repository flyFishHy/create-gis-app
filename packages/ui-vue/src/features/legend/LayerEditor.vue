<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import type { LayerInstance } from '@gis-kit/gis-core';
import { useGISUI } from '../../use-gis-ui.js';
import LegendEditor from '../../components/LegendEditor.vue';
import type { LegendEditorDraft, LegendEditValue } from '../../components/legend-editor-types.js';
import LayerStyleEditorDialog from '../layer-manager/LayerStyleEditorDialog.vue';
import { useLayerStyleDialog } from '../layer-manager/style-editor-ownership.js';
import { useGISApp } from '../../use-gis-app.js';
import { legendEditorLabels } from './editor-labels.js';
import { useLayerEditSession } from './use-layer-edit-session.js';
import { layerSymbol } from './layer-symbol.js';

const props = defineProps<{ layer: LayerInstance }>();
const emit = defineEmits<{ close: [] }>();
const ui = useGISUI();
const { alive, conflict, base, saving, error, editorKey, reload, submit } = useLayerEditSession(
  props.layer,
  () => emit('close')
);
const labels = computed(() => legendEditorLabels(ui.locale));
const symbol = () => layerSymbol(props.layer);
const editableUniformStyle = computed(() => {
  const descriptor = props.layer.getStyleDescriptor?.();
  const color = symbol() === 'line' ? 'strokeColor' : 'fillColor';
  return descriptor && !descriptor.editableProperties.includes(color)
    ? undefined
    : base.value.style;
});
const { editing, open, close } = useLayerStyleDialog(useGISApp());
const initialDraft = shallowRef<LegendEditorDraft>();

function openSettings(draft: LegendEditorDraft, opener: HTMLButtonElement) {
  if (!alive.value || saving.value || conflict.value || editing.value) return;
  open(props.layer, opener);
  if (editing.value) initialDraft.value = draft;
}
function submitQuick(value: LegendEditValue) {
  if (!editing.value) void submit(value);
}
function closeSettings(saved: boolean) {
  close();
  initialDraft.value = undefined;
  if (saved) emit('close');
}
</script>

<template>
  <div class="gis-ui-layer-editor">
    <p v-if="!alive" class="gis-ui-error" role="alert">
      {{ ui.locale.t('editor.removed')
      }}<button type="button" @click="emit('close')">{{ ui.locale.t('editor.cancel') }}</button>
    </p>
    <template v-else>
      <div v-if="conflict && !saving && !editing" class="gis-ui-editor-conflict" role="alert">
        {{ ui.locale.t('editor.conflict')
        }}<button type="button" @click="reload">{{ ui.locale.t('editor.reload') }}</button>
      </div>
      <LegendEditor
        :key="editorKey"
        :legend="base.legend"
        :layer-style="editableUniformStyle"
        :symbol-style="editableUniformStyle ? undefined : layer.style"
        :title="layer.title || layer.id"
        quick
        :default-legend="!!base.legend && base.legend.id === layer.defaultLegendId"
        :style-settings="layer.supportsStyleEditing?.()"
        :get-field-values="(field) => layer.getFieldValues(field)"
        :symbol="symbol()"
        :labels="labels"
        :saving="saving"
        :blocked="conflict || !!editing"
        :suspended="!!editing"
        :error="error"
        @submit="submitQuick"
        @open-settings="openSettings"
        @cancel="!editing && emit('close')"
      />
    </template>
    <LayerStyleEditorDialog
      v-if="editing"
      :layer="layer"
      :initial-draft="initialDraft"
      :initial-version="base.version"
      @close="closeSettings"
    />
  </div>
</template>
