<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import type { LayerInstance, LayerLegendEntry, LayerStyle } from '@gis-kit/gis-core';
import LegendAction from '../../components/LegendAction.vue';
import LegendColor from '../../components/LegendColor.vue';
import LegendEditor from '../../components/LegendEditor.vue';
import {
  normalizeLegendDraft,
  type LegendEditorDraft,
} from '../../components/legend-editor-types.js';
import LegendSwatch from '../../components/LegendSwatch.vue';
import GisSwitch from '../../components/GisSwitch.vue';
import OpacitySlider from '../../components/OpacitySlider.vue';
import LegendColorBand from './LegendColorBand.vue';
import PanelEmpty from '../../components/PanelEmpty.vue';
import SvgIcon from '../../components/SvgIcon.vue';
import Tooltip from '../../components/Tooltip.vue';
import { legendEditorLabels } from '../legend/editor-labels.js';
import { useGISUI } from '../../use-gis-ui.js';
import { legendBaselines, useLayerEditSession } from '../legend/use-layer-edit-session.js';

const { layer, initialDraft, initialVersion } = defineProps<{
  layer: LayerInstance;
  initialDraft?: LegendEditorDraft;
  initialVersion?: number;
}>();
const emit = defineEmits<{ close: [saved: boolean] }>();
const { locale } = useGISUI();
const t = (key: string) => locale.t(key);
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
const { alive, conflict, saving, error, reload, save } = useLayerEditSession(
  layer,
  () => emit('close', true),
  initialVersion
);
type StyleDraft = { -readonly [Key in keyof LayerStyle]: LayerStyle[Key] };
const geometry = ref(layer.getMetadata().styleGeometry);
const original = ref<LayerStyle>({ ...layer.style });
const draft = ref<StyleDraft>({ ...original.value, ...initialDraft?.style });
const invalid = ref(false);
const styleDirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(original.value));
const thematicTypes =
  layer.getThematicLegendTypes?.() ??
  (layer.supportsThematicEditing?.() ? (['category', 'interval'] as const) : []);
const thematic = thematicTypes.length > 0;
const originalLegends = ref(layer.legends);
const originalActiveLegendId = ref(layer.activeLegendId);
const originalDefaultLegendId = ref(layer.defaultLegendId);
const recoverableLegend = computed(() => {
  if (originalActiveLegendId.value || originalDefaultLegendId.value) return undefined;
  const baseline = legendBaselines.get(layer);
  return baseline?.activeLegendId || baseline?.defaultLegendId ? baseline : undefined;
});
const inheritedLegend = initialDraft?.legend;
const inheritedId = layer.activeLegendId ?? layer.defaultLegendId;
const inheritedRemoval = inheritedLegend === null && inheritedId !== null;
const legends = ref(
  inheritedRemoval
    ? layer.legends.filter(({ id }) => id !== inheritedId)
    : inheritedLegend && inheritedId !== null
      ? layer.legends.map((legend) =>
          legend.id === inheritedId ? { ...inheritedLegend, id: inheritedId } : legend
        )
      : layer.legends
);
const activeLegendId = ref(
  inheritedRemoval && inheritedId === layer.activeLegendId ? null : layer.activeLegendId
);
const defaultLegendId = ref(
  inheritedRemoval && inheritedId === layer.defaultLegendId ? null : layer.defaultLegendId
);
const defaultLegend = computed(() => legends.value.find(({ id }) => id === defaultLegendId.value));
const schemes = computed(() => legends.value.filter(({ id }) => id !== defaultLegendId.value));
const defaultName = ref<string | null>(null);
const defaultNameInvalid = ref(false);
const editingId = ref<string>();
const editingLegend = computed(() => legends.value.find(({ id }) => id === editingId.value));
let nextLegend = 0;
const rules = ref<InstanceType<typeof LegendEditor>>();
const tab = ref<'base' | 'thematic'>('base');
function editableRules(legend: LayerLegendEntry) {
  return (
    (legend.type === 'category' || legend.type === 'interval') &&
    thematicTypes.includes(legend.type)
  );
}
const labels = computed(() => legendEditorLabels(locale));
const legendsDirty = computed(
  () =>
    activeLegendId.value !== originalActiveLegendId.value ||
    defaultLegendId.value !== originalDefaultLegendId.value ||
    JSON.stringify(legends.value) !== JSON.stringify(originalLegends.value)
);
const dirty = computed(
  () =>
    styleDirty.value || legendsDirty.value || defaultName.value !== null || rules.value?.rulesDirty
);
const line = computed(() => geometry.value === 'line');
const point = computed(() => geometry.value === 'point');
const sector = computed(() => geometry.value === 'sector');
const symbol = computed(() =>
  sector.value ? 'sector' : line.value ? 'line' : point.value ? 'circle' : 'fill'
);
const symbolStyle = computed<LayerStyle>(() => ({
  ...draft.value,
  fillColor: draft.value.fillColor ?? '#ffffff66',
  strokeColor: draft.value.strokeColor ?? '#3399cc',
}));
const patterns = ['solid', 'dashed', 'dotted'] as const;
const caps = ['round', 'butt', 'square'] as const;

onMounted(() => {
  if (typeof dialog.value?.showModal === 'function') {
    dialog.value.showModal();
  } else {
    dialog.value?.setAttribute('open', '');
  }
});

function restore() {
  draft.value = { ...original.value };
  legends.value = originalLegends.value;
  activeLegendId.value = originalActiveLegendId.value;
  defaultLegendId.value = originalDefaultLegendId.value;
  cancelDefault();
  editingId.value = undefined;
  invalid.value = false;
}
function restoreOriginalLegend() {
  const baseline = recoverableLegend.value;
  if (!baseline) return;
  restore();
  legends.value = baseline.legends ?? [];
  activeLegendId.value = baseline.activeLegendId ?? null;
  defaultLegendId.value = baseline.defaultLegendId ?? null;
  if (baseline.style) draft.value = { ...baseline.style };
}
function newLegendId() {
  let id: string;
  do {
    id = 'legend-' + ++nextLegend;
  } while (legends.value.some((entry) => entry.id === id));
  return id;
}
function editDefault() {
  defaultName.value =
    defaultLegend.value?.title || defaultLegend.value?.items?.[0]?.label || layer.title || layer.id;
}
function cancelDefault() {
  defaultName.value = null;
  defaultNameInvalid.value = false;
}
function finishDefault() {
  if (defaultName.value === null) return true;
  const title = defaultName.value.trim();
  defaultNameInvalid.value = !title;
  if (!title) {
    tab.value = 'thematic';
    return false;
  }
  const existing = defaultLegend.value;
  if (existing && title === (existing.title || existing.items?.[0]?.label)) {
    cancelDefault();
    return true;
  }
  const id = existing?.id ?? newLegendId();
  const entry: LayerLegendEntry = {
    ...existing,
    id,
    title,
    type: 'category',
    useLayerStyle: true,
    items: [
      {
        id: existing?.items?.[0]?.id ?? id,
        label: title,
        symbol: line.value ? 'line' : point.value ? 'circle' : 'fill',
      },
    ],
  };
  legends.value = existing
    ? legends.value.map((legend) => (legend.id === id ? entry : legend))
    : [...legends.value, entry];
  defaultLegendId.value = id;
  cancelDefault();
  return true;
}
async function editRules(id = newLegendId()) {
  editingId.value = id;
  await nextTick();
  dialog.value
    ?.querySelector<HTMLElement>(
      '.gis-ui-legend-classification button[aria-pressed="true"], .gis-ui-legend-editor-title input'
    )
    ?.focus();
}
function finishRules() {
  const id = editingId.value;
  if (id === undefined) return true;
  const changed = rules.value?.readChanges();
  if (!changed) {
    tab.value = 'thematic';
    return false;
  }
  if (changed.legend) {
    const entry = { ...changed.legend, id };
    if (editingLegend.value) {
      legends.value = legends.value.map((legend) => (legend.id === id ? entry : legend));
    } else {
      if (!schemes.value.length) activeLegendId.value = id;
      legends.value = [...legends.value, entry];
    }
  }
  editingId.value = undefined;
  return true;
}
function deleteLegend(id: string) {
  legends.value = legends.value.filter((entry) => entry.id !== id);
  if (activeLegendId.value === id) activeLegendId.value = null;
  if (defaultLegendId.value === id) defaultLegendId.value = null;
}
function refresh() {
  reload();
  original.value = { ...layer.style };
  originalLegends.value = layer.legends;
  originalActiveLegendId.value = layer.activeLegendId;
  originalDefaultLegendId.value = layer.defaultLegendId;
  geometry.value = layer.getMetadata().styleGeometry;
  restore();
}
function close() {
  if (!saving.value) {
    emit('close', false);
  }
}
function submit() {
  if (!dirty.value || !alive.value || conflict.value || saving.value) {
    return;
  }
  const { fillColor, strokeColor, fillOpacity, strokeOpacity, pointRadius, strokeWidth } =
    draft.value;
  const colorProbe = document.createElement('span').style;
  invalid.value =
    styleDirty.value &&
    ([fillColor, strokeColor].some((color) => {
      if (color === undefined) {
        return false;
      }
      colorProbe.color = '';
      colorProbe.color = color;
      return !colorProbe.color;
    }) ||
      [pointRadius, strokeWidth].some(
        (size) => size !== undefined && (!Number.isFinite(size) || size <= 0)
      ) ||
      [fillOpacity, strokeOpacity].some(
        (opacity) =>
          opacity !== undefined && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
      ));
  if (invalid.value) {
    tab.value = 'base';
    return;
  }
  if (!finishDefault() || !finishRules()) return;
  let nextLegends = legends.value;
  if (inheritedLegend && legendsDirty.value) {
    try {
      nextLegends = nextLegends.map((legend) =>
        legend.id === inheritedId && !originalLegends.value.includes(legend)
          ? { ...normalizeLegendDraft(legend, layer.id), id: legend.id }
          : legend
      );
    } catch {
      tab.value = 'thematic';
      const entry = nextLegends.find(({ id }) => id === inheritedId);
      if (entry && thematic && entry.id !== defaultLegendId.value && editableRules(entry)) {
        void editRules(entry.id);
      }
      error.value = t('editor.invalid');
      return;
    }
  }
  const patch = {
    ...(styleDirty.value ? { style: { ...draft.value } } : {}),
    ...(legendsDirty.value
      ? {
          legends: nextLegends,
          activeLegendId: activeLegendId.value,
          defaultLegendId: defaultLegendId.value,
        }
      : {}),
  };
  if (Object.keys(patch).length) {
    void save(patch);
  } else {
    emit('close', true);
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="gis-ui-legend-style-dialog gis-ui-layer-style-dialog"
    :aria-labelledby="titleId"
    @keydown.stop
    @keydown.esc.prevent.stop="close"
    @cancel.prevent.stop="close"
  >
    <header class="gis-ui-legend-style-header">
      <div class="gis-ui-layer-style-title">
        <h3 :id="titleId">{{ t('layer.styleSettings') }}</h3>
        <span aria-hidden="true">/</span>
        <span>{{ layer.title ?? layer.id }}</span>
      </div>
      <LegendAction icon="close" :label="t('editor.close')" :disabled="saving" @click="close" />
    </header>
    <form class="gis-ui-legend-style-form" novalidate @submit.prevent="submit">
      <GisSwitch
        v-if="alive"
        class="gis-ui-layer-style-tabs"
        :group-label="t('layer.styleSettings')"
        :model-value="tab"
        :options="[
          { value: 'base', label: t('layer.baseStyle') },
          { value: 'thematic', label: t('layer.thematicStyle') },
        ]"
        @update:model-value="tab = $event === 'base' ? 'base' : 'thematic'"
      />
      <div class="gis-ui-layer-style-body">
        <p v-if="!alive" role="alert">{{ t('editor.removed') }}</p>
        <template v-else>
          <p v-if="conflict && !saving" class="gis-ui-editor-conflict" role="alert">
            {{ t('editor.conflict') }}
            <button type="button" @click="refresh">{{ t('editor.reload') }}</button>
          </p>
          <div v-show="tab === 'base'" class="gis-ui-layer-base-style">
            <section class="gis-ui-layer-style-preview" :aria-label="t('layer.stylePreview')">
              <div class="gis-ui-layer-style-preview-heading">
                <span>{{ t('layer.stylePreview') }}</span>
                <span v-if="point || line || geometry === 'area'">
                  {{
                    t(
                      point
                        ? 'layer.stylePointGeometry'
                        : line
                          ? 'layer.styleLineGeometry'
                          : 'layer.styleAreaGeometry'
                    )
                  }}
                </span>
              </div>
              <div class="gis-ui-layer-style-preview-grid">
                <LegendSwatch
                  v-if="point || line || sector || geometry === 'area'"
                  mode="preview"
                  :symbol="symbol"
                  :layer-style="symbolStyle"
                  :label="t('layer.stylePreview')"
                />
                <span v-else>{{ t('layer.styleNoPreview') }}</span>
              </div>
            </section>

            <fieldset v-if="!line" :disabled="saving || conflict" class="gis-ui-layer-style-fields">
              <legend>
                <span>{{ t('layer.styleFill') }}</span>
              </legend>
              <div class="gis-ui-layer-style-row">
                <label :for="titleId + '-fill-color'">{{ t('layer.styleColor') }}</label>
                <div class="gis-ui-layer-style-color">
                  <LegendColor
                    :model-value="draft.fillColor ?? '#ffffff66'"
                    :label="t('editor.fillColor')"
                    @update:model-value="draft.fillColor = $event"
                  />
                  <input
                    :id="titleId + '-fill-color'"
                    :value="draft.fillColor ?? '#ffffff66'"
                    name="fillColor"
                    :aria-label="t('editor.fillColor')"
                    spellcheck="false"
                    @input="draft.fillColor = ($event.target as HTMLInputElement).value"
                  />
                </div>
              </div>
              <OpacitySlider
                class="gis-ui-layer-style-transparency"
                show-label
                name="fillOpacity"
                :model-value="Math.round((draft.fillOpacity ?? 1) * 100)"
                :label="t('layer.styleOpacity')"
                @update:model-value="draft.fillOpacity = $event / 100"
              />
            </fieldset>

            <fieldset :disabled="saving || conflict" class="gis-ui-layer-style-fields">
              <legend>
                <span>{{ t(line ? 'layer.styleLine' : 'layer.styleOutline') }}</span>
              </legend>
              <div class="gis-ui-layer-style-row">
                <label :for="titleId + '-stroke-color'">{{ t('layer.styleColor') }}</label>
                <div class="gis-ui-layer-style-color">
                  <LegendColor
                    :model-value="draft.strokeColor ?? '#3399cc'"
                    :label="t(line ? 'layer.lineColor' : 'editor.strokeColor')"
                    @update:model-value="draft.strokeColor = $event"
                  />
                  <input
                    :id="titleId + '-stroke-color'"
                    :value="draft.strokeColor ?? '#3399cc'"
                    name="strokeColor"
                    :aria-label="t(line ? 'layer.lineColor' : 'editor.strokeColor')"
                    spellcheck="false"
                    @input="draft.strokeColor = ($event.target as HTMLInputElement).value"
                  />
                </div>
              </div>
              <OpacitySlider
                class="gis-ui-layer-style-transparency"
                show-label
                name="strokeOpacity"
                :model-value="Math.round((draft.strokeOpacity ?? 1) * 100)"
                :label="t('layer.styleOpacity')"
                @update:model-value="draft.strokeOpacity = $event / 100"
              />
              <label class="gis-ui-layer-style-row">
                <span>{{ t('layer.styleWidth') }}</span>
                <span class="gis-ui-layer-style-number">
                  <input
                    v-model.number="draft.strokeWidth"
                    name="strokeWidth"
                    type="number"
                    placeholder="1.25"
                    step="any"
                  />
                  <span>px</span>
                </span>
              </label>
              <div v-if="!point && !sector" class="gis-ui-layer-style-row">
                <span>{{ t('editor.lineDash') }}</span>
                <GisSwitch
                  class="gis-ui-layer-style-options"
                  :group-label="t('editor.lineDash')"
                  :model-value="draft.lineDash ?? 'solid'"
                  :options="patterns.map((value) => ({ value, label: t('editor.' + value) }))"
                  @update:model-value="draft.lineDash = patterns.find((value) => value === $event)"
                />
              </div>
              <div v-if="line" class="gis-ui-layer-style-row">
                <span>{{ t('editor.lineCap') }}</span>
                <GisSwitch
                  class="gis-ui-layer-style-options"
                  :group-label="t('editor.lineCap')"
                  :model-value="draft.lineCap ?? 'round'"
                  :options="caps.map((value) => ({ value, label: t('editor.' + value) }))"
                  @update:model-value="draft.lineCap = caps.find((value) => value === $event)"
                />
              </div>
            </fieldset>

            <fieldset v-if="point" :disabled="saving || conflict" class="gis-ui-layer-style-fields">
              <legend>
                <span>{{ t('layer.stylePointGeometry') }}</span>
              </legend>
              <label class="gis-ui-layer-style-row">
                <span>{{ t('layer.styleRadius') }}</span>
                <span class="gis-ui-layer-style-number">
                  <input
                    v-model.number="draft.pointRadius"
                    name="pointRadius"
                    type="number"
                    placeholder="5"
                    step="any"
                  />
                  <span>px</span>
                </span>
              </label>
            </fieldset>
          </div>
          <div v-show="tab === 'thematic'">
            <Tooltip
              v-if="recoverableLegend && activeLegendId === null && defaultLegendId === null"
              :append-to="dialog"
              :content="t('layer.restoreOriginalLegendHint')"
            >
              <template #default="{ describedBy }">
                <button
                  type="button"
                  class="gis-ui-layer-legend-link"
                  :aria-describedby="describedBy"
                  :disabled="conflict || saving"
                  @click="restoreOriginalLegend"
                >
                  <SvgIcon name="reset" :size="14" />{{ t('layer.restoreOriginalLegend') }}
                </button>
              </template>
            </Tooltip>
            <section class="gis-ui-layer-default-legend" :aria-label="t('layer.defaultLegend')">
              <div class="gis-ui-layer-default-legend-heading">
                <h4>{{ t('layer.defaultLegend') }}</h4>
                <Tooltip :append-to="dialog" :content="t('layer.defaultLegendLinked')">
                  <template #default="{ describedBy }">
                    <button
                      type="button"
                      class="gis-ui-layer-legend-help"
                      :aria-label="t('layer.defaultLegendHelp')"
                      :aria-describedby="describedBy"
                    >
                      <SvgIcon name="circle-help" :size="16" />
                    </button>
                  </template>
                </Tooltip>
              </div>
              <fieldset v-if="defaultName !== null" :disabled="conflict || saving">
                <label>
                  {{ t('layer.legendColumnName') }}
                  <input
                    v-model="defaultName"
                    name="defaultLegendName"
                    :aria-invalid="defaultNameInvalid"
                  />
                </label>
                <p v-if="defaultNameInvalid" role="alert">
                  {{ t('layer.defaultLegendNameRequired') }}
                </p>
                <div class="gis-ui-layer-legend-actions">
                  <button type="button" class="gis-ui-layer-legend-action" @click="cancelDefault">
                    {{ t('layer.legendCancelEdit') }}
                  </button>
                  <button
                    type="button"
                    class="gis-ui-layer-legend-action is-primary"
                    @click="finishDefault"
                  >
                    {{ t('layer.legendDone') }}
                  </button>
                </div>
              </fieldset>
              <div v-else-if="defaultLegend" class="gis-ui-layer-default-legend-row">
                <button
                  type="button"
                  class="gis-ui-layer-legend-switch"
                  :aria-label="t('layer.selectDefaultLegend')"
                  :title="t('layer.selectDefaultLegend')"
                  :aria-pressed="activeLegendId === null"
                  :aria-disabled="activeLegendId === null || undefined"
                  :disabled="conflict || saving"
                  @click="activeLegendId = null"
                />
                <LegendSwatch :symbol="symbol" :layer-style="symbolStyle" />
                <span class="gis-ui-layer-default-legend-name">{{
                  defaultLegend.title || defaultLegend.items?.[0]?.label
                }}</span>
                <span v-if="activeLegendId === null" class="gis-ui-layer-default-legend-status">{{
                  t('layer.defaultLegendShown')
                }}</span>
                <button
                  type="button"
                  class="gis-ui-layer-legend-icon"
                  :disabled="conflict || saving"
                  :aria-label="t('layer.defaultLegendEdit')"
                  :title="t('layer.defaultLegendEdit')"
                  @click="editDefault"
                >
                  <SvgIcon name="edit" :size="15" />
                </button>
                <button
                  type="button"
                  class="gis-ui-layer-legend-icon gis-ui-layer-legend-delete"
                  :disabled="conflict || saving"
                  :aria-label="t('layer.defaultLegendDelete')"
                  :title="t('layer.defaultLegendDelete')"
                  @click="deleteLegend(defaultLegend.id)"
                >
                  <SvgIcon name="clear" :size="15" />
                </button>
              </div>
              <button
                v-else
                type="button"
                class="gis-ui-layer-legend-link"
                :disabled="conflict || saving"
                @click="editDefault"
              >
                <SvgIcon name="plus" :size="15" />{{ t('layer.defaultLegendCreate') }}
              </button>
            </section>
            <section v-if="thematic">
              <div class="gis-ui-layer-legend-heading">
                <nav :aria-label="t('layer.thematicStyle')">
                  <button
                    v-if="editingId !== undefined"
                    type="button"
                    class="gis-ui-layer-legend-link gis-ui-layer-legend-crumb"
                    :disabled="saving"
                    @click="editingId = undefined"
                  >
                    {{ t('layer.thematicSchemes') }}
                  </button>
                  <span v-else aria-current="page">{{ t('layer.thematicSchemes') }}</span>
                  <template v-if="editingId !== undefined">
                    <span class="gis-ui-layer-legend-divider" aria-hidden="true">/</span>
                    <span aria-current="page">{{
                      t(editingLegend ? 'layer.legendEdit' : 'layer.legendAdd')
                    }}</span>
                  </template>
                </nav>
                <Tooltip :append-to="dialog" :content="t('layer.thematicSingleSelection')">
                  <template #default="{ describedBy }">
                    <button
                      type="button"
                      class="gis-ui-layer-legend-help"
                      :aria-label="t('layer.thematicSchemesHelp')"
                      :aria-describedby="describedBy"
                    >
                      <SvgIcon name="circle-help" :size="16" />
                    </button>
                  </template>
                </Tooltip>
              </div>
              <div v-if="editingId !== undefined">
                <LegendEditor
                  :key="editingId"
                  ref="rules"
                  rules-only
                  :rules-layer-id="layer.id"
                  :menu-host="dialog"
                  :legend="editingLegend"
                  :persisted-legend="originalLegends.find(({ id }) => id === editingId)"
                  :title="layer.title ?? layer.id"
                  :fields="layer.getFields()"
                  :thematic-types="thematicTypes"
                  :get-field-values="(field) => layer.getFieldValues(field)"
                  :get-field-observations="(field) => layer.getFieldObservations(field)"
                  :symbol="symbol"
                  :symbol-style="symbolStyle"
                  :labels="labels"
                  :blocked="conflict"
                  :saving="saving"
                >
                  <template #actions>
                    <div class="gis-ui-layer-legend-actions gis-ui-layer-legend-editor-actions">
                      <button
                        type="button"
                        class="gis-ui-layer-legend-action"
                        :disabled="saving"
                        @click="editingId = undefined"
                      >
                        {{ t('layer.legendCancelEdit') }}
                      </button>
                      <button
                        type="button"
                        class="gis-ui-layer-legend-action is-primary"
                        :disabled="conflict || saving"
                        @click="finishRules"
                      >
                        {{ t('layer.legendDone') }}
                      </button>
                    </div>
                  </template>
                </LegendEditor>
              </div>
              <div v-else-if="schemes.length">
                <div class="gis-ui-layer-legend-list">
                  <table :aria-label="t('layer.thematicStyle')">
                    <thead>
                      <tr>
                        <th scope="col" class="gis-ui-layer-legend-control-cell">
                          <span class="gis-ui-sr-only">{{ t('layer.legendColumnActive') }}</span>
                        </th>
                        <th scope="col">{{ t('layer.schemeColumnName') }}</th>
                        <th scope="col">{{ t('layer.legendColumnField') }}</th>
                        <th scope="col">{{ t('layer.legendColumnType') }}</th>
                        <th scope="col">{{ t('layer.legendColumnColor') }}</th>
                        <th scope="col">{{ t('layer.legendColumnActions') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="legend in schemes"
                        :key="legend.id"
                        :class="{ 'is-active': activeLegendId === legend.id }"
                      >
                        <td class="gis-ui-layer-legend-control-cell">
                          <button
                            type="button"
                            class="gis-ui-layer-legend-switch"
                            role="switch"
                            :aria-checked="activeLegendId === legend.id"
                            :aria-label="
                              t('layer.legendColumnActive') +
                              ' ' +
                              (legend.title || legend.field || layer.title || layer.id)
                            "
                            :disabled="conflict || saving"
                            @click="
                              activeLegendId = activeLegendId === legend.id ? null : legend.id
                            "
                          />
                        </td>
                        <th scope="row">{{ legend.title || layer.title || layer.id }}</th>
                        <td>{{ legend.field ?? '—' }}</td>
                        <td>
                          {{
                            t(
                              legend.type === 'category' && !legend.field
                                ? 'editor.singleSymbol'
                                : 'editor.' + legend.type
                            )
                          }}
                        </td>
                        <td>
                          <LegendColorBand
                            :legend="legend"
                            :layer-style="symbolStyle"
                            :symbol="symbol"
                            :label="t('layer.legendColumnColor')"
                          />
                        </td>
                        <td>
                          <div class="gis-ui-layer-legend-row-actions">
                            <button
                              type="button"
                              class="gis-ui-layer-legend-icon"
                              :aria-label="t('layer.legendEdit')"
                              :disabled="!editableRules(legend) || conflict || saving"
                              :title="
                                t(
                                  editableRules(legend)
                                    ? 'layer.legendEdit'
                                    : 'layer.thematicReadOnly'
                                )
                              "
                              @click="editRules(legend.id)"
                            >
                              <SvgIcon name="edit" :size="15" />
                            </button>
                            <button
                              type="button"
                              class="gis-ui-layer-legend-icon gis-ui-layer-legend-delete"
                              :aria-label="t('editor.remove')"
                              :title="t('editor.remove')"
                              :disabled="conflict || saving"
                              @click="deleteLegend(legend.id)"
                            >
                              <SvgIcon name="clear" :size="15" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  class="gis-ui-layer-legend-link gis-ui-layer-legend-create"
                  :disabled="conflict || saving"
                  @click="editRules()"
                >
                  <SvgIcon name="plus" :size="15" />{{ t('layer.legendCreate') }}
                </button>
              </div>
              <div v-else class="gis-ui-layer-legend-empty">
                <PanelEmpty
                  icon="legend"
                  :title="t('layer.thematicEmpty')"
                  :description="t('layer.thematicEmptyDescription')"
                />
                <button
                  type="button"
                  class="gis-ui-layer-legend-action"
                  :disabled="conflict || saving"
                  @click="editRules()"
                >
                  <SvgIcon name="plus" :size="15" />{{ t('layer.legendCreate') }}
                </button>
              </div>
            </section>
          </div>
          <p v-if="invalid || error" role="alert">
            {{ invalid ? t('layer.styleInvalid') : error }}
          </p>
        </template>
      </div>
      <footer>
        <button type="button" :disabled="!dirty || !alive || conflict || saving" @click="restore">
          <SvgIcon name="reset" :size="14" />
          {{ t('layer.styleRestoreDraft') }}
        </button>
        <button type="button" :disabled="saving" @click="close">{{ t('editor.cancel') }}</button>
        <button type="submit" :disabled="!dirty || !alive || conflict || saving">
          {{ t('editor.save') }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped lang="scss">
@use '../../styles/glass';

.gis-ui-layer-style-dialog {
  --gis-ui-layer-style-padding: 16px;
  --gis-ui-layer-edit-label-width: clamp(78px, 24%, 124px);
  width: min(720px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  box-sizing: border-box;
  padding: var(--gis-ui-layer-style-padding);
  overflow: visible;
  isolation: isolate;
  background: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
.gis-ui-layer-style-dialog::before {
  @include glass.menu-surface;
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  box-shadow: none;
  pointer-events: none;
  content: '';
}
.gis-ui-layer-style-dialog[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
}
.gis-ui-layer-style-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.gis-ui-layer-style-title h3 {
  font-size: var(--gis-ui-font-lg);
}
.gis-ui-layer-style-title span {
  color: var(--gis-ui-text-muted);
}
.gis-ui-legend-style-form {
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-height: 0;
  min-width: 0;
}
.gis-ui-layer-style-body {
  grid-row: 2;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 2px;
}
.gis-ui-layer-base-style {
  --gis-ui-style-label-width: clamp(66px, 23%, 112px);
  display: grid;
  gap: 16px;
}
.gis-ui-layer-style-fields {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.gis-ui-layer-style-fields legend {
  width: 100%;
  margin-bottom: 9px;
  padding: 0;
  font-weight: 600;
}
.gis-ui-layer-style-fields legend span {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gis-ui-layer-style-fields legend span::after,
.gis-ui-layer-default-legend-heading::after,
.gis-ui-layer-legend-heading::after {
  flex: 1;
  min-width: 16px;
  height: 1px;
  background: var(--gis-ui-border);
  content: '';
}
.gis-ui-layer-style-row {
  display: grid;
  grid-template-columns: var(--gis-ui-style-label-width) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  min-height: 32px;
}
.gis-ui-layer-style-transparency.gis-ui-layer-opacity {
  grid-template-columns: var(--gis-ui-style-label-width) minmax(30px, 1fr) auto;
}
.gis-ui-layer-style-color,
.gis-ui-layer-style-number {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gis-ui-layer-style-color :deep(.gis-ui-legend-color) {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: 6px;
}
.gis-ui-layer-style-row input {
  box-sizing: border-box;
  min-width: 0;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 6px;
  background: var(--gis-ui-surface);
  color: var(--gis-ui-text);
  font: inherit;
  font-variant-numeric: tabular-nums;
}
.gis-ui-layer-style-color input {
  flex: 1;
}
.gis-ui-layer-style-number input[type='number'] {
  width: 88px;
}
.gis-ui-layer-style-number span {
  color: var(--gis-ui-text-muted);
}
.gis-ui-layer-style-options {
  width: fit-content;
  max-width: 100%;
  flex-wrap: wrap;
}
.gis-ui-layer-style-dialog :deep(.gis-ui-switch:not(.gis-ui-layer-style-tabs)) {
  @include glass.inset-surface;
}
.gis-ui-layer-style-tabs {
  display: flex;
  grid-row: 1;
  box-sizing: border-box;
  margin-inline: calc(-1 * var(--gis-ui-layer-style-padding));
  padding: 0 calc(var(--gis-ui-layer-style-padding) + 2px);
  gap: 16px;
  border: 0;
  border-bottom: 1px solid var(--gis-ui-border);
  border-radius: 0;
  background: transparent;
}
.gis-ui-layer-style-tabs :deep(button) {
  height: 32px;
  padding: 0 0 3px;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  font-size: var(--gis-ui-font-sm);
}
.gis-ui-layer-style-tabs :deep(button.is-active) {
  border-color: var(--gis-ui-primary);
  background: transparent;
  color: var(--gis-ui-primary-text);
  box-shadow: none;
  font-weight: 600;
}
.gis-ui-layer-style-dialog :is(button, input, select):focus-visible {
  outline: 2px solid var(--gis-ui-primary);
  outline-offset: 1px;
}
.gis-ui-legend-style-form footer {
  grid-row: 3;
  flex-wrap: wrap;
}
.gis-ui-legend-style-form footer button:first-child {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-inline-end: auto;
  border-color: transparent;
}
.gis-ui-legend-style-form footer button:disabled {
  opacity: 0.5;
  cursor: default;
}
.gis-ui-legend-style-form footer button[type='submit'] {
  border-color: var(--gis-ui-primary);
  background: transparent;
  color: var(--gis-ui-primary-text);
}
.gis-ui-legend-style-form footer button[type='submit']:hover:not(:disabled) {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-style-preview {
  display: grid;
  gap: 4px;
  padding: 8px 12px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 9px;
  background: var(--gis-ui-background);
}
.gis-ui-layer-style-preview-heading {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--gis-ui-text-muted);
  font-size: var(--gis-ui-font-xs);
}
.gis-ui-layer-style-preview-grid {
  --gis-ui-preview-grid-line: color-mix(in srgb, var(--gis-ui-text-muted) 8%, transparent);
  display: grid;
  place-items: center;
  min-height: 106px;
  background-image:
    linear-gradient(to right, var(--gis-ui-preview-grid-line) 1px, transparent 1px),
    linear-gradient(var(--gis-ui-preview-grid-line) 1px, transparent 1px);
  background-position: center;
  background-size: 36px 24px;
  color: var(--gis-ui-text-muted);
  text-align: center;
}
.gis-ui-layer-style-preview svg {
  width: min(220px, 100%);
  height: 116px;
}
.gis-ui-layer-legend-list {
  overflow-x: auto;
  border: 1px solid var(--gis-ui-border);
  border-radius: 8px;
}
.gis-ui-layer-legend-list table {
  width: 100%;
  min-width: 400px;
  border-collapse: collapse;
}
.gis-ui-layer-legend-list :is(th, td) {
  padding: 8px 10px;
  text-align: start;
  overflow-wrap: anywhere;
}
.gis-ui-layer-legend-list thead {
  @include glass.inset-surface;
  color: var(--gis-ui-text-muted);
  font-size: var(--gis-ui-font-xs);
  white-space: nowrap;
}
.gis-ui-layer-legend-list tbody {
  border-top: 1px solid var(--gis-ui-border);
}
.gis-ui-layer-legend-list tbody tr + tr {
  border-top: 1px solid var(--gis-ui-border);
}
.gis-ui-layer-legend-list tbody td:nth-child(3) {
  color: var(--gis-ui-text-muted);
}
.gis-ui-layer-legend-list tbody tr.is-active {
  background: color-mix(in srgb, var(--gis-ui-primary) 13%, transparent);
}
.gis-ui-layer-legend-list tbody tr:not(.is-active):hover {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-heading,
.gis-ui-layer-legend-heading nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.gis-ui-layer-legend-heading {
  justify-content: space-between;
  margin-bottom: 8px;
  min-height: 28px;
  font-weight: 600;
}
.gis-ui-layer-default-legend {
  display: grid;
  gap: 8px;
  margin-bottom: 18px;
}
.gis-ui-layer-default-legend-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.gis-ui-layer-default-legend h4 {
  margin: 0;
  font: inherit;
  font-weight: 600;
}
.gis-ui-layer-default-legend fieldset {
  @include glass.inset-surface;
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 10px;
  min-width: 0;
  border: 1px solid var(--gis-ui-border);
  border-radius: 8px;
}
.gis-ui-layer-default-legend label {
  display: grid;
  grid-template-columns: var(--gis-ui-layer-edit-label-width) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.gis-ui-layer-default-legend input {
  box-sizing: border-box;
  min-width: 0;
  height: 34px;
  padding: 6px 8px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 5px;
  background: var(--gis-ui-surface);
  color: var(--gis-ui-text);
  font: inherit;
}
.gis-ui-layer-default-legend-row {
  @include glass.inset-surface;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
  padding: 5px 8px;
  border-radius: 8px;
}
.gis-ui-layer-default-legend-name {
  flex: 1;
  overflow-wrap: anywhere;
}
.gis-ui-layer-default-legend-status {
  color: var(--gis-ui-text-muted);
  font-size: var(--gis-ui-font-xs);
}
.gis-ui-layer-default-legend :deep(.gis-ui-layer-legend-link) {
  justify-self: start;
}
.gis-ui-layer-legend-divider {
  color: var(--gis-ui-text-muted);
}
.gis-ui-layer-legend-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--gis-ui-primary-text);
  font: inherit;
  cursor: pointer;
}
.gis-ui-layer-legend-link:hover:not(:disabled) {
  text-decoration: underline;
}
.gis-ui-layer-legend-crumb {
  color: inherit;
}
.gis-ui-layer-legend-create {
  margin-top: 8px;
  padding: 4px 8px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 7px;
}
.gis-ui-layer-legend-help {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--gis-ui-primary-text);
  cursor: help;
}
.gis-ui-layer-legend-help:hover,
.gis-ui-layer-legend-help:focus-visible {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-list .gis-ui-layer-legend-control-cell {
  width: 28px;
  padding-inline: 4px;
  text-align: center;
}
.gis-ui-layer-legend-switch {
  display: inline-grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  vertical-align: middle;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
}
.gis-ui-layer-legend-switch::after {
  box-sizing: border-box;
  width: 12px;
  height: 12px;
  border: 1px solid var(--gis-ui-text-muted);
  border-radius: 50%;
  background: var(--gis-ui-text-muted);
  content: '';
}
.gis-ui-layer-default-legend-row .gis-ui-layer-legend-switch {
  flex: 0 0 auto;
}
.gis-ui-layer-legend-switch[aria-checked='true']::after,
.gis-ui-layer-legend-switch[aria-pressed='true']::after {
  border-color: var(--gis-ui-primary-text);
  background: radial-gradient(circle, var(--gis-ui-primary-text) 50%, transparent 53%);
}
.gis-ui-layer-legend-switch:hover:not(:disabled) {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-row-actions {
  display: flex;
  gap: 2px;
}
.gis-ui-layer-legend-icon {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--gis-ui-text-muted);
  cursor: pointer;
}
.gis-ui-layer-legend-icon:hover:not(:disabled) {
  color: var(--gis-ui-primary-text);
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-delete:hover:not(:disabled) {
  color: var(--gis-ui-danger);
}
.gis-ui-layer-legend-link:disabled,
.gis-ui-layer-legend-switch:disabled,
.gis-ui-layer-legend-icon:disabled {
  opacity: 0.5;
  cursor: default;
}
.gis-ui-layer-legend-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}
.gis-ui-layer-legend-editor-actions {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--gis-ui-border);
}
.gis-ui-layer-legend-empty {
  display: grid;
  justify-items: center;
  padding-block: 4px 20px;
}
.gis-ui-layer-legend-empty :deep(.gis-ui-panel-empty) {
  min-height: 142px;
  padding-bottom: 8px;
}
.gis-ui-layer-legend-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 6px;
  background: var(--gis-ui-surface);
  color: var(--gis-ui-text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.gis-ui-layer-legend-actions .gis-ui-layer-legend-action.is-primary {
  border-color: var(--gis-ui-primary);
  background: transparent;
  color: var(--gis-ui-primary-text);
}
.gis-ui-layer-legend-actions .gis-ui-layer-legend-action:not(.is-primary) {
  @include glass.inset-surface(
    color-mix(in srgb, var(--gis-ui-text) 9%, var(--gis-ui-surface-elevated))
  );
}
.gis-ui-layer-legend-actions .gis-ui-layer-legend-action:not(.is-primary):hover:not(:disabled) {
  background-color: color-mix(in srgb, var(--gis-ui-primary) 12%, var(--gis-ui-surface-elevated));
}
.gis-ui-layer-legend-actions .gis-ui-layer-legend-action.is-primary:hover:not(:disabled) {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-action:hover:not(:disabled) {
  background: var(--gis-ui-hover);
}
.gis-ui-layer-legend-action:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
