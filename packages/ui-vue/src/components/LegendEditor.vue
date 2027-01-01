<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import {
  type FieldObservation,
  type LayerField,
  type LayerLegend,
  type LayerStyle,
  type LegendItem,
  type LegendRange,
  type LegendValue,
} from '@gis-kit/gis-core';
import {
  normalizeLegendDraft,
  type LegendEditorDraft,
  type LegendEditValue,
  type UniformLayerStyle,
} from './legend-editor-types.js';
import { selectValueKey } from './select-values.js';
import { legendItemName, legendRangeText } from './legend-rule-labels.js';
import { generateThematicRules } from './thematic-legend-rules.js';
import LegendColor from './LegendColor.vue';
import LegendSwatch from './LegendSwatch.vue';
import { legendItemSymbol } from './legend-symbol.js';
import LegendAction from './LegendAction.vue';
import LegendRuleActions from './LegendRuleActions.vue';
import GisSelect from './GisSelect.vue';
import GisMultiSelect from './GisMultiSelect.vue';
import GisSwitch from './GisSwitch.vue';
import SvgIcon from './SvgIcon.vue';
import Tooltip from './Tooltip.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  legend?: LayerLegend;
  persistedLegend?: LayerLegend;
  layerStyle?: UniformLayerStyle;
  symbolStyle?: LayerStyle;
  fields?: readonly LayerField[];
  thematicTypes?: readonly ('category' | 'interval')[];
  getFieldValues?: (field: string) => readonly LegendValue[];
  getFieldObservations?: (field: string) => readonly FieldObservation[] | undefined;
  symbol?: string;
  title?: string;
  saving?: boolean;
  blocked?: boolean;
  suspended?: boolean;
  error?: string;
  labels?: Readonly<Record<string, string>>;
  rulesOnly?: boolean;
  quick?: boolean;
  defaultLegend?: boolean;
  styleSettings?: boolean;
  menuHost?: HTMLElement;
  rulesLayerId?: string;
}>();
const emit = defineEmits<{
  submit: [value: LegendEditValue];
  cancel: [];
  openSettings: [draft: LegendEditorDraft, opener: HTMLButtonElement];
}>();
const defaults: Record<string, string> = {
  title: 'Legend',
  color: 'Color',
  category: 'Category',
  interval: 'Interval',
  continuous: 'Continuous',
  image: 'Image',
  field: 'Metric',
  value: 'Matching values',
  item: 'Label',
  noData: 'No data',
  addNoData: 'Add no-data entry',
  editNoData: 'Edit no-data name',
  removeNoData: 'Delete no-data entry',
  layerColor: 'Layer color',
  add: 'Add rule',
  addRange: 'Add interval',
  remove: 'Delete',
  editRuleName: 'Edit display name',
  resetRuleName: 'Restore default name',
  deleteRule: 'Delete rule',
  done: 'Done',
  save: 'Save',
  cancel: 'Close',
  invalid: 'Check matching values, non-overlapping intervals and valid colors.',
  min: 'Minimum',
  max: 'Maximum',
  uniform: 'No classification',
  selectField: 'Select a field',
  emptyRules: 'Add or generate rules for this field.',
  search: 'Search values',
  clear: 'Clear selection',
  empty: 'No matching values',
  missing: 'Not in current data',
  used: 'Used by',
  inclusive: 'Include upper boundary',
  styleSettings: 'Style settings',
  noActiveLegend: 'Use Style settings to create a legend.',
  undo: 'Undo',
  undoRemove: 'Undo removal',
  undoRuleDelete: 'Undo deletion',
  type: 'Classification type',
  generate: 'Generate rules',
  palette: 'Generation palette',
  paletteCategorical: 'Categorical',
  paletteBlue: 'Light to dark blue',
  classificationMethod: 'Classification method',
  equalInterval: 'Equal interval',
  quantile: 'Quantile',
  generationEmpty: 'This field has no suitable values.',
  generationNumeric: 'Interval rules require all valid values to be numeric.',
  generationConstant: 'This field has one distinct number. Switch to category classification.',
  generationFailed: 'Could not read observations or generate rules.',
  generationQuantileUnavailable: 'Quantile classification requires full field observations.',
  generationLimit: 'Use a field with at most 12 different values, or add rules manually.',
};
const text = (key: string) => props.labels?.[key] ?? defaults[key] ?? key;
const uid = useId();
let sequence = 0;
function copyLegend(legend = props.legend): LayerLegend {
  const copy = JSON.parse(JSON.stringify(legend ?? { type: 'category', items: [] })) as LayerLegend;
  return {
    ...copy,
    ...(copy.items
      ? {
          items: copy.items.map(({ value, ...item }) =>
            value === undefined ? item : { ...item, values: [value] }
          ),
        }
      : {}),
  };
}
const originalLegend = copyLegend(props.persistedLegend);
const draft = ref(copyLegend());
const defaultLegendRemoved = ref(false);
const beforeClear = ref<LayerLegend>();
const heading = computed(
  () =>
    (props.quick && !props.defaultLegend && draft.value.title?.trim()) ||
    props.title ||
    draft.value.title ||
    text('title')
);
const subtitle = computed(() =>
  [props.title !== heading.value ? props.title : undefined, draft.value.field]
    .filter(Boolean)
    .join(' · ')
);
let lastGeneratedLegend = originalLegend;
const style = ref<UniformLayerStyle>({
  fillColor: '#ffffff66',
  strokeColor: '#3399cc',
  strokeWidth: 1.25,
  ...props.layerStyle,
});
const initialStyle = { ...style.value };
const swatchStyle = computed(() => props.symbolStyle ?? style.value);
const validation = ref(''),
  candidates = ref<readonly LegendValue[]>([]);
const items = computed(() => draft.value.items ?? []);
const ranges = computed(() => draft.value.ranges ?? []);
const classified = computed(
  () => !!draft.value.field && (draft.value.type === 'category' || draft.value.type === 'interval')
);
const thematicCleared = computed(() => props.quick && !!beforeClear.value);
const removalPending = computed(() => defaultLegendRemoved.value || thematicCleared.value);
const uniform = computed(() => !draft.value.field && draft.value.type === 'category');
const ruleSignature = () => JSON.stringify(draft.value);
const initialRules = ruleSignature();
const rulesDirty = computed(() => !props.legend || ruleSignature() !== initialRules);
const convertingToUniform = computed(() => uniform.value && !!props.legend?.field);
const defaultColor = computed({
  get: () => (props.symbol === 'line' ? style.value.strokeColor : style.value.fillColor),
  set: (color) => {
    if (props.symbol === 'line') {
      style.value.strokeColor = color;
    } else {
      style.value.fillColor = color;
    }
  },
});
function itemColor(item: LegendItem): string {
  const line = legendItemSymbol(props.symbol, item.symbol) === 'line';
  return (
    item.color ??
    (line ? swatchStyle.value.strokeColor : swatchStyle.value.fillColor) ??
    defaultColor.value
  );
}
function isNumericField(field: LayerField) {
  return field.type === 'number' && (field.valueTypes?.every((type) => type === 'number') ?? true);
}

const fields = computed(() =>
  (props.fields ?? []).filter((field) => draft.value.type !== 'interval' || isNumericField(field))
);
const typeOptions = computed(() =>
  (props.thematicTypes ?? ['category', 'interval']).map((value) => ({
    value,
    label: text(value),
  }))
);
const fieldOptions = computed(() => {
  const choices = fields.value.map((field) => ({ value: field.name, label: field.name }));
  if (draft.value.field && !choices.some((field) => field.value === draft.value.field)) {
    choices.unshift({ value: draft.value.field, label: draft.value.field });
  }
  if (draft.value.type === 'category' && !props.rulesOnly) {
    choices.unshift({ value: '', label: text('uniform') });
  }
  return choices;
});
function refreshValues() {
  try {
    candidates.value = draft.value.field ? (props.getFieldValues?.(draft.value.field) ?? []) : [];
  } catch {
    candidates.value = [];
    validation.value = text('invalid');
  }
}
function options(index: number) {
  const used = new Map(
    items.value.flatMap((item, itemIndex) =>
      itemIndex === index
        ? []
        : (item.values ?? []).map(
            (value) => [selectValueKey(value), legendItemName(item, item.id)] as const
          )
    )
  );
  return candidates.value.map((value) => ({
    value,
    label: String(value) || '""',
    disabled: used.has(selectValueKey(value)),
    hint: used.has(selectValueKey(value))
      ? `${text('used')}: ${used.get(selectValueKey(value))}`
      : undefined,
  }));
}
function setField(field: string) {
  draft.value = { ...draft.value, field: field || undefined, useLayerStyle: false };
  validation.value = '';
  refreshValues();
}
function setType(type: string) {
  if (type !== 'category' && type !== 'interval') {
    return;
  }
  const field =
    type === 'category' ||
    props.fields?.some(
      (candidate) => candidate.name === draft.value.field && isNumericField(candidate)
    )
      ? draft.value.field
      : undefined;
  const { id, title, noData } = draft.value;
  draft.value = props.rulesOnly ? { id, title, noData, type, field } : { type, field, noData };
  validation.value = '';
  refreshValues();
}
const ruleColors = [
  '#2563eb',
  '#16a34a',
  '#ca8a04',
  '#9333ea',
  '#dc2626',
  '#0891b2',
  '#ea580c',
  '#4f46e5',
  '#db2777',
  '#0f766e',
  '#65a30d',
  '#64748b',
];
const blueColors = [
  '#eff6ff',
  '#dbeafe',
  '#bfdbfe',
  '#93c5fd',
  '#60a5fa',
  '#3b82f6',
  '#2563eb',
  '#1d4ed8',
  '#1e40af',
  '#1e3a8a',
  '#172554',
  '#0f172a',
];
const palette = ref('categorical');
const method = ref('equal-interval');
function generationFieldError(field: string) {
  const description = props.fields?.find((candidate) => candidate.name === field);
  return draft.value.type === 'interval' && description && !isNumericField(description)
    ? text('generationNumeric')
    : '';
}
function generate() {
  if (!classified.value || props.saving || props.blocked) return;
  const field = draft.value.field!;
  validation.value = generationFieldError(field);
  if (validation.value) {
    return;
  }
  const colors = palette.value === 'blue' ? blueColors : ruleColors;
  try {
    const observations = props.getFieldObservations?.(field);
    if (observations !== undefined) {
      const result = generateThematicRules(
        observations,
        draft.value,
        [originalLegend, lastGeneratedLegend],
        colors,
        () => uid + '-' + ++sequence,
        method.value === 'quantile' ? 'quantile' : 'equal-interval'
      );
      if ('message' in result) {
        validation.value = text(result.message);
      } else {
        draft.value = result.legend;
        lastGeneratedLegend = result.legend;
        if (result.legend.type === 'category') {
          candidates.value = result.legend.items?.flatMap((item) => item.values ?? []) ?? [];
        }
      }
      return;
    }
  } catch {
    validation.value = text('generationFailed');
    return;
  }
  if (draft.value.type === 'interval' && method.value === 'quantile') {
    validation.value = text('generationQuantileUnavailable');
    return;
  }
  refreshValues();
  if (!validation.value) {
    generateLegacyRules(colors);
  }
}
function generateLegacyRules(colors: readonly string[]) {
  if (draft.value.type === 'interval') {
    const values = candidates.value
      .filter((value) => typeof value === 'number')
      .sort((leftValue, rightValue) => leftValue - rightValue);
    if (values.length !== candidates.value.length) {
      validation.value = text('generationNumeric');
      return;
    }
    const min = values[0],
      max = values.at(-1);
    if (min === undefined || max === undefined) {
      validation.value = text('generationEmpty');
      return;
    }
    const size = Math.min(5, values.length);
    const padding = Math.max(1, Math.abs(min) * Number.EPSILON);
    const boundaries =
      min === max
        ? [min - padding, max + padding].map((value) => (Number.isFinite(value) ? value : min))
        : [
            ...new Set(
              Array.from(
                { length: size + 1 },
                (_unused, index) => min * (1 - index / size) + max * (index / size)
              )
            ),
          ].sort((leftValue, rightValue) => leftValue - rightValue);
    draft.value = {
      ...draft.value,
      ranges: boundaries.slice(0, -1).map((lower, index) => ({
        id: `${uid}-${++sequence}`,
        min: lower,
        max: boundaries[index + 1]!,
        color: colors[index]!,
        includeMax: index === boundaries.length - 2,
      })),
    };
  } else {
    if (!candidates.value.length) {
      validation.value = text('generationEmpty');
      return;
    }
    if (candidates.value.length > ruleColors.length) {
      validation.value = text('generationLimit');
      return;
    }
    draft.value = {
      ...draft.value,
      useLayerStyle: false,
      items: candidates.value.map((value, index) => ({
        id: `${uid}-${++sequence}`,
        label: String(value) || '""',
        values: [value],
        color: colors[index]!,
      })),
    };
  }
}
function add() {
  beforeClear.value = undefined;
  const id = `${uid}-${++sequence}`;
  if (draft.value.type === 'interval') {
    const min = ranges.value.length ? Math.max(...ranges.value.map((range) => range.max)) : 0;
    draft.value = {
      ...draft.value,
      ranges: [...ranges.value, { id, min, max: min + 100, color: defaultColor.value }],
    };
  } else {
    draft.value = {
      ...draft.value,
      items: [...items.value, { id, values: [], label: '', color: defaultColor.value }],
      useLayerStyle: false,
    };
  }
}
function remove(index: number) {
  if (props.quick && props.defaultLegend) {
    defaultLegendRemoved.value = true;
    return;
  }
  const previous = draft.value;
  draft.value =
    draft.value.type === 'interval'
      ? {
          ...draft.value,
          ranges: ranges.value.filter((_range, rangeIndex) => rangeIndex !== index),
        }
      : {
          ...draft.value,
          items: items.value.filter((_item, itemIndex) => itemIndex !== index),
          useLayerStyle: false,
        };
  if (
    props.quick &&
    classified.value &&
    !(previous.type === 'interval' ? ranges : items).value.length
  ) {
    beforeClear.value = previous;
  }
}
function undoRemoval() {
  defaultLegendRemoved.value = false;
  if (beforeClear.value) {
    draft.value = beforeClear.value;
    beforeClear.value = undefined;
  }
}
function addNoData() {
  draft.value = {
    ...draft.value,
    noData: { id: `${uid}-${++sequence}`, label: text('noData'), color: '#9ca3af' },
  };
}
function changeNoData(patch: Partial<LegendItem>) {
  const noData = draft.value.noData;
  if (noData) draft.value = { ...draft.value, noData: { ...noData, ...patch } };
}
function changeItem(index: number, patch: Partial<LegendItem>) {
  const usesLayerStyle =
    !draft.value.field &&
    items.value.length === 1 &&
    !!props.layerStyle &&
    (!props.quick || !!draft.value.useLayerStyle);
  if (!props.rulesOnly && usesLayerStyle && patch.color) {
    defaultColor.value = patch.color;
  }
  draft.value = {
    ...draft.value,
    useLayerStyle: props.rulesOnly || props.quick ? draft.value.useLayerStyle : usesLayerStyle,
    items: items.value.map((item, itemIndex) =>
      itemIndex === index ? { ...item, ...patch } : item
    ),
  };
}
function changeRange(index: number, patch: Partial<LegendRange>) {
  draft.value = {
    ...draft.value,
    ranges: ranges.value.map((range, rangeIndex) =>
      rangeIndex === index ? { ...range, ...patch } : range
    ),
  };
}
function readChanges(): { legend?: LayerLegend } | undefined {
  validation.value = '';
  if (!rulesDirty.value) {
    return {};
  }
  try {
    const legend = draft.value;
    if (
      !legend.field ||
      (legend.type === 'interval' ? !ranges.value.length : !items.value.length)
    ) {
      throw new Error('A field and rules are required.');
    }
    return { legend: normalizeLegendDraft(legend, props.rulesLayerId) };
  } catch {
    validation.value = text('invalid');
    return undefined;
  }
}
defineExpose({ rulesDirty, readChanges });
function openSettings(event: MouseEvent) {
  if (props.saving || props.blocked) return;
  const { fillColor, strokeColor } = style.value;
  const stylePatch = {
    ...(fillColor !== initialStyle.fillColor ? { fillColor } : {}),
    ...(strokeColor !== initialStyle.strokeColor ? { strokeColor } : {}),
  };
  emit(
    'openSettings',
    removalPending.value
      ? { legend: null }
      : { legend: props.legend && rulesDirty.value ? draft.value : undefined, style: stylePatch },
    event.currentTarget as HTMLButtonElement
  );
}
function submit() {
  if (props.saving || props.blocked || (props.quick && !props.legend)) {
    return;
  }
  validation.value = '';
  if (removalPending.value) {
    emit('submit', { legend: null });
    return;
  }
  try {
    let legend = draft.value;
    if (convertingToUniform.value) {
      const symbol = props.symbol === 'line' || props.symbol === 'circle' ? props.symbol : 'fill';
      legend = {
        ...legend,
        useLayerStyle: !!props.layerStyle,
        items: [
          {
            id: items.value[0]?.id ?? `${uid}-uniform`,
            label: props.title ?? draft.value.title ?? text('layerColor'),
            color: defaultColor.value,
            symbol,
          },
        ],
      };
    }
    emit('submit', {
      legend: normalizeLegendDraft(legend, undefined, style.value),
      ...(props.layerStyle ? { style: { ...style.value } } : {}),
    });
  } catch {
    validation.value = text('invalid');
  }
}
refreshValues();
</script>

<template>
  <component
    :is="rulesOnly ? 'div' : 'form'"
    v-bind="$attrs"
    :inert="suspended"
    class="gis-ui-legend-editor gis-ui-legend-card"
    :class="{ 'gis-ui-legend-embedded-rules': rulesOnly, 'gis-ui-legend-quick-editor': quick }"
    @submit.prevent="submit"
  >
    <header v-if="!rulesOnly" class="gis-ui-legend-card-header">
      <h3 :title="heading">{{ heading }}</h3>
      <div class="gis-ui-legend-card-actions">
        <LegendAction
          icon="save"
          type="submit"
          primary
          :disabled="saving || blocked || (quick && !legend)"
          :label="text('save')"
        />
        <LegendAction
          icon="close"
          :disabled="saving || suspended"
          :label="text('cancel')"
          @click="emit('cancel')"
        />
      </div>
    </header>
    <p v-if="error || validation" class="gis-ui-error" role="alert">{{ error || validation }}</p>
    <fieldset :disabled="saving || blocked" class="gis-ui-legend-rule-settings">
      <div v-if="rulesOnly && typeOptions.length > 1" class="gis-ui-legend-classification">
        <span>{{ text('type') }}</span>
        <GisSwitch
          :group-label="text('type')"
          :model-value="draft.type"
          :options="typeOptions"
          @update:model-value="draft.type !== $event && setType($event)"
        />
      </div>
      <label v-if="rulesOnly" class="gis-ui-legend-editor-title">
        <span>{{ text('title') }}</span>
        <input
          :value="draft.title"
          name="legendTitle"
          @input="draft = { ...draft, title: ($event.target as HTMLInputElement).value }"
        />
      </label>
      <GisSelect
        v-if="!quick && !rulesOnly && !legend"
        :model-value="draft.type"
        :options="typeOptions"
        :label="text('type')"
        floating
        @update:model-value="setType"
      />
      <p v-if="quick && !legend && styleSettings" class="gis-ui-legend-empty-rules">
        {{ text('noActiveLegend') }}
      </p>
      <div
        v-if="!quick || (legend && (!uniform || subtitle))"
        class="gis-ui-legend-metric"
        :class="{ 'gis-ui-legend-editor-field': rulesOnly }"
      >
        <span v-if="rulesOnly">{{ text('field') }}</span>
        <GisSelect
          v-if="!quick && (draft.type === 'category' || draft.type === 'interval')"
          :model-value="draft.field ?? ''"
          :options="fieldOptions"
          :label="text('field')"
          :disabled="saving || blocked"
          :placeholder="text(rulesOnly ? 'selectField' : 'uniform')"
          floating
          :append-to="menuHost"
          @update:model-value="setField"
        />
        <span v-else class="gis-ui-legend-metric-value" :title="quick ? subtitle : undefined">{{
          quick ? subtitle : draft.field
        }}</span>
        <span v-if="!rulesOnly && !uniform" class="gis-ui-legend-mode">{{ text(draft.type) }}</span>
      </div>
      <template v-if="rulesOnly && classified && (getFieldObservations || getFieldValues)">
        <div class="gis-ui-legend-editor-field gis-ui-legend-metric">
          <span>{{ text('palette') }}</span>
          <GisSelect
            v-model="palette"
            :label="text('palette')"
            :options="[
              { value: 'categorical', label: text('paletteCategorical') },
              { value: 'blue', label: text('paletteBlue') },
            ]"
            floating
            :append-to="menuHost"
          />
        </div>
        <div
          v-if="draft.type === 'interval'"
          class="gis-ui-legend-editor-field gis-ui-legend-metric"
        >
          <span>{{ text('classificationMethod') }}</span>
          <GisSelect
            v-model="method"
            :label="text('classificationMethod')"
            :options="[
              { value: 'equal-interval', label: text('equalInterval') },
              { value: 'quantile', label: text('quantile') },
            ]"
            floating
            :append-to="menuHost"
          />
        </div>
      </template>
      <div v-if="!removalPending && draft.type === 'interval'" class="gis-ui-legend-rule-list">
        <p v-if="rulesOnly && !ranges.length" class="gis-ui-legend-empty-rules">
          {{ text(classified ? 'emptyRules' : 'selectField') }}
        </p>
        <div v-for="(range, index) in ranges" :key="range.id" class="gis-ui-legend-rule-row">
          <LegendColor
            :disabled="saving || blocked || suspended"
            :model-value="range.color"
            :symbol="symbol"
            :layer-style="swatchStyle"
            :label="`${text('color')} ${index + 1}`"
            @update:model-value="changeRange(index, { color: $event })"
          />
          <div class="gis-ui-legend-boundary">
            <span>[</span
            ><input
              :name="`rangeMin-${index}`"
              type="number"
              step="any"
              required
              :aria-label="`${text('min')} ${index + 1}`"
              :value="range.min"
              @input="
                changeRange(index, {
                  min:
                    rulesOnly || quick
                      ? ($event.target as HTMLInputElement).valueAsNumber
                      : Number(($event.target as HTMLInputElement).value),
                })
              "
            /><span class="gis-ui-legend-boundary-separator">{{ quick ? '-' : ',' }}</span
            ><input
              :name="`rangeMax-${index}`"
              type="number"
              step="any"
              required
              :aria-label="`${text('max')} ${index + 1}`"
              :value="range.max"
              @input="
                changeRange(index, {
                  max:
                    rulesOnly || quick
                      ? ($event.target as HTMLInputElement).valueAsNumber
                      : Number(($event.target as HTMLInputElement).value),
                })
              "
            /><button
              type="button"
              class="gis-ui-legend-endpoint"
              :aria-label="`${text('inclusive')} ${index + 1}`"
              :aria-pressed="!!range.includeMax"
              :title="text('inclusive')"
              @click="changeRange(index, { includeMax: !range.includeMax })"
            >
              {{ range.includeMax ? ']' : ')' }}
            </button>
          </div>
          <input
            v-if="rulesOnly"
            :name="`rangeLabel-${index}`"
            :aria-label="`${text('item')} ${index + 1}`"
            :placeholder="text('item')"
            :value="range.label"
            @input="changeRange(index, { label: ($event.target as HTMLInputElement).value })"
          />
          <LegendRuleActions
            v-if="quick"
            :label="`${text('editRuleName')} ${index + 1}`"
            :input-name="`rangeLabel-${index}`"
            :name="range.label ?? ''"
            :default-name="legendRangeText(range)"
            :reset-label="text('resetRuleName')"
            :done-label="text('done')"
            :disabled="saving || blocked"
            @update:name="changeRange(index, { label: $event || undefined })"
          />
          <LegendAction
            icon="close"
            :class="{ 'gis-ui-legend-rule-remove': quick }"
            :disabled="saving || blocked"
            :label="`${text(quick ? 'deleteRule' : 'remove')} ${index + 1}`"
            @click="remove(index)"
          />
        </div>
      </div>
      <div
        v-else-if="
          !removalPending &&
          draft.type === 'category' &&
          (rulesOnly || (!convertingToUniform && items.length))
        "
        class="gis-ui-legend-rule-list"
      >
        <p v-if="rulesOnly && !items.length" class="gis-ui-legend-empty-rules">
          {{ text(classified ? 'emptyRules' : 'selectField') }}
        </p>
        <div
          v-for="(item, index) in items"
          :key="item.id"
          class="gis-ui-legend-category-row"
          :class="{ 'is-uniform': !draft.field }"
        >
          <LegendColor
            :disabled="saving || blocked || suspended"
            :model-value="itemColor(item)"
            :symbol="legendItemSymbol(symbol, item.symbol)"
            :layer-style="swatchStyle"
            :label="`${text('color')} ${index + 1}`"
            @update:model-value="changeItem(index, { color: $event })"
          />
          <GisMultiSelect
            v-if="draft.field"
            :model-value="item.values ?? []"
            :options="options(index)"
            :label="`${text('value')} ${index + 1}`"
            :append-to="menuHost"
            :disabled="saving || blocked"
            :placeholder="text('value')"
            :trigger-label="quick ? item.label : undefined"
            :search-text="text('search')"
            :clear-text="text('clear')"
            :empty-text="text('empty')"
            :missing-text="text('missing')"
            @open="refreshValues"
            @update:model-value="changeItem(index, { values: $event })"
          />
          <span
            v-else-if="quick"
            class="gis-ui-legend-rule-value"
            :title="legendItemName(item, title)"
            >{{ legendItemName(item, title) }}</span
          >
          <input
            v-if="!quick"
            :name="`itemLabel-${index}`"
            :aria-label="`${text('item')} ${index + 1}`"
            :placeholder="text('item')"
            :value="item.label"
            @input="changeItem(index, { label: ($event.target as HTMLInputElement).value })"
          />
          <LegendRuleActions
            v-if="quick"
            :label="`${text('editRuleName')} ${index + 1}`"
            :input-name="`itemLabel-${index}`"
            :name="item.label"
            :default-name="legendItemName({ ...item, label: '' }, title)"
            :reset-label="text('resetRuleName')"
            :done-label="text('done')"
            :disabled="saving || blocked"
            @update:name="changeItem(index, { label: $event })"
          />
          <LegendAction
            v-if="!quick || !draft.useLayerStyle || defaultLegend"
            icon="close"
            :class="{ 'gis-ui-legend-rule-remove': quick }"
            :disabled="saving || blocked"
            :label="`${text(quick ? 'deleteRule' : 'remove')} ${index + 1}`"
            @click="remove(index)"
          />
        </div>
      </div>
      <template v-else-if="!removalPending && draft.type === 'continuous'">
        <div v-for="(stop, index) in draft.stops" :key="index" class="gis-ui-legend-stop-editor">
          <LegendColor
            :disabled="saving || blocked || suspended"
            :model-value="stop.color"
            :symbol="symbol"
            :layer-style="swatchStyle"
            :label="`${text('color')} ${index + 1}`"
            @update:model-value="
              draft = {
                ...draft,
                stops: draft.stops?.map((value, i) =>
                  i === index ? { ...value, color: $event } : value
                ),
              }
            "
          /><span>{{ stop.label ?? stop.value }}</span>
        </div>
      </template>
      <img
        v-else-if="!removalPending && draft.imageUrl"
        class="gis-ui-legend-image"
        :src="draft.imageUrl"
        :alt="draft.title"
      />
      <div
        v-if="
          !quick && !rulesOnly && layerStyle && (convertingToUniform || (uniform && !items.length))
        "
        class="gis-ui-legend-stop-editor"
      >
        <LegendColor
          v-model="defaultColor"
          :disabled="saving || blocked || suspended"
          :symbol="symbol"
          :layer-style="swatchStyle"
          :label="text('layerColor')"
        /><span>{{ text('layerColor') }}</span>
      </div>
      <div
        v-if="draft.noData && !removalPending"
        :class="quick ? 'gis-ui-legend-stop-editor' : 'gis-ui-legend-no-data-editor'"
      >
        <LegendSwatch
          v-if="quick"
          :color="draft.noData.color"
          :symbol="legendItemSymbol(symbol, draft.noData.symbol)"
          :layer-style="swatchStyle"
        />
        <LegendColor
          v-else
          :disabled="saving || blocked || suspended"
          :model-value="itemColor(draft.noData)"
          :symbol="legendItemSymbol(symbol, draft.noData.symbol)"
          :layer-style="swatchStyle"
          :label="text('noData') + ' · ' + text('color')"
          @update:model-value="changeNoData({ color: $event })"
        />
        <span class="gis-ui-legend-rule-value">{{ draft.noData.label || text('noData') }}</span>
        <LegendRuleActions
          v-if="!quick"
          :label="text('editNoData')"
          input-name="noDataLabel"
          :name="draft.noData.label"
          :default-name="text('noData')"
          :reset-label="text('resetRuleName')"
          :done-label="text('done')"
          :disabled="saving || blocked"
          :append-to="menuHost"
          @update:name="changeNoData({ label: $event })"
        />
        <LegendAction
          v-if="!quick"
          icon="close"
          class="gis-ui-legend-rule-remove"
          :disabled="saving || blocked"
          :label="text('removeNoData')"
          @click="draft = { ...draft, noData: undefined }"
        />
      </div>
      <div
        v-if="rulesOnly || classified || styleSettings || removalPending"
        class="gis-ui-legend-editor-footer"
        :class="{
          'gis-ui-legend-draft-footer': removalPending,
          'gis-ui-legend-thematic-draft-footer': thematicCleared,
        }"
      >
        <Tooltip
          v-if="rulesOnly || classified"
          :content="removalPending ? text(draft.type === 'interval' ? 'addRange' : 'add') : ''"
          placement="bottom"
        >
          <template #default="{ describedBy }">
            <button
              type="button"
              class="gis-ui-legend-add"
              :disabled="!classified"
              :aria-describedby="describedBy"
              @click="add"
            >
              <SvgIcon name="plus" :size="13" />{{
                text(quick && draft.type === 'interval' ? 'addRange' : 'add')
              }}
            </button>
          </template>
        </Tooltip>
        <Tooltip
          v-if="removalPending"
          :content="text(defaultLegendRemoved ? 'undoRemove' : 'undoRuleDelete')"
          placement="bottom"
        >
          <template #default="{ describedBy }">
            <button
              type="button"
              class="gis-ui-legend-add"
              :aria-label="text(defaultLegendRemoved ? 'undoRemove' : 'undoRuleDelete')"
              :aria-describedby="describedBy"
              @click="undoRemoval"
            >
              <SvgIcon name="undo" :size="14" />{{ text('undo') }}
            </button>
          </template>
        </Tooltip>
        <button
          v-if="!quick && (rulesOnly || classified) && (getFieldObservations || getFieldValues)"
          type="button"
          class="gis-ui-legend-add"
          :disabled="!classified"
          @click="generate"
        >
          {{ text('generate') }}
        </button>
        <button
          v-if="!quick && classified && !draft.noData"
          type="button"
          class="gis-ui-legend-add"
          @click="addNoData"
        >
          {{ text('addNoData') }}
        </button>
        <Tooltip
          v-if="styleSettings && removalPending"
          :content="text('styleSettings')"
          placement="bottom"
        >
          <template #default="{ describedBy }">
            <button
              type="button"
              class="gis-ui-legend-action gis-ui-legend-style-settings gis-ui-legend-draft-settings"
              :aria-label="text('styleSettings')"
              :aria-describedby="describedBy"
              aria-haspopup="dialog"
              @click="openSettings"
            >
              <SvgIcon name="palette" :size="14" />
            </button>
          </template>
        </Tooltip>
        <button
          v-else-if="styleSettings"
          type="button"
          class="gis-ui-legend-style-settings"
          aria-haspopup="dialog"
          @click="openSettings"
        >
          <SvgIcon name="palette" :size="16" />{{ text('styleSettings') }}
        </button>
      </div>
    </fieldset>
    <slot v-if="rulesOnly" name="actions" />
  </component>
</template>

<style scoped>
.gis-ui-legend-embedded-rules {
  --gis-ui-legend-editor-control-height: 34px;
}
.gis-ui-legend-embedded-rules .gis-ui-legend-rule-settings {
  gap: 10px;
}
.gis-ui-legend-embedded-rules .gis-ui-legend-rule-list {
  max-block-size: clamp(72px, 18dvh, 144px);
  align-content: start;
  overflow: auto;
  padding: 2px;
}
.gis-ui-legend-empty-rules {
  margin: 0;
  padding: 5px 0;
  color: var(--gis-ui-text-muted);
}
.gis-ui-legend-embedded-rules .gis-ui-legend-add:disabled {
  opacity: 0.55;
  cursor: default;
}
.gis-ui-legend-classification,
.gis-ui-legend-editor-title,
.gis-ui-legend-metric.gis-ui-legend-editor-field {
  display: grid;
  grid-template-columns: var(--gis-ui-layer-edit-label-width, 90px) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--gis-ui-text);
  font-size: var(--gis-ui-font-sm);
}
.gis-ui-legend-editor-title input,
.gis-ui-legend-editor-field :deep(.gis-ui-select-trigger) {
  box-sizing: border-box;
  width: 100%;
  height: var(--gis-ui-legend-editor-control-height);
  min-height: var(--gis-ui-legend-editor-control-height);
  padding-inline: 8px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 6px;
  background: var(--gis-ui-surface);
  font-size: var(--gis-ui-font-sm);
}
.gis-ui-legend-classification .gis-ui-switch {
  justify-self: start;
  flex-wrap: wrap;
}
.gis-ui-legend-embedded-rules .gis-ui-legend-rule-row {
  grid-template-columns: 22px minmax(0, 1.4fr) minmax(0, 0.8fr) 22px;
}
.gis-ui-legend-quick-editor {
  padding: 7px 8px;
}
.gis-ui-legend-quick-editor .gis-ui-legend-card-header {
  margin-bottom: 3px;
}
.gis-ui-legend-quick-editor .gis-ui-legend-rule-settings {
  gap: 4px;
}
.gis-ui-legend-quick-editor .gis-ui-legend-rule-list {
  gap: 2px;
}
.gis-ui-legend-quick-editor :is(.gis-ui-legend-rule-row, .gis-ui-legend-category-row) {
  grid-template-columns: 20px minmax(0, 1fr) repeat(2, 24px);
  grid-template-rows: minmax(30px, auto);
  gap: 0 4px;
  padding: 0;
}
.gis-ui-legend-quick-editor .gis-ui-legend-boundary {
  grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr) 24px;
  column-gap: 2px;
  padding-inline: 5px 2px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--gis-ui-surface) 62%, transparent);
}
.gis-ui-legend-quick-editor .gis-ui-legend-boundary input,
.gis-ui-legend-quick-editor :deep(.gis-ui-multi-select .gis-ui-select-trigger) {
  box-sizing: border-box;
  min-height: 28px;
  height: 28px;
  border-color: color-mix(in srgb, var(--gis-ui-border) 55%, transparent);
  background: color-mix(in srgb, var(--gis-ui-surface) 42%, transparent);
}
.gis-ui-legend-quick-editor .gis-ui-legend-boundary input {
  border-color: transparent;
  background: transparent;
  text-align: center;
}
.gis-ui-legend-quick-editor .gis-ui-legend-boundary-separator {
  min-width: 8px;
  text-align: center;
}
.gis-ui-legend-quick-editor .gis-ui-legend-endpoint {
  height: 24px;
  background: transparent;
  color: inherit;
}
.gis-ui-legend-quick-editor .gis-ui-legend-endpoint:is(:hover, :focus-visible) {
  background: var(--gis-ui-hover);
  color: var(--gis-ui-primary);
}
.gis-ui-legend-quick-editor :deep(.gis-ui-legend-rule-remove) {
  width: 24px;
  height: 24px;
}
.gis-ui-legend-no-data-editor {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) repeat(2, 24px);
  align-items: center;
  gap: 4px;
  min-height: 30px;
}
.gis-ui-legend-quick-editor .gis-ui-legend-add {
  color: var(--gis-ui-primary);
}
.gis-ui-legend-quick-editor .gis-ui-legend-add:hover {
  color: var(--gis-ui-primary-text);
}
.gis-ui-legend-quick-editor .gis-ui-legend-rule-value {
  overflow: hidden;
  font-size: var(--gis-ui-font-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 410px) {
  .gis-ui-legend-embedded-rules
    :is(.gis-ui-legend-category-row:not(.is-uniform), .gis-ui-legend-rule-row) {
    grid-template-columns: 22px minmax(0, 1fr) 22px;
    row-gap: 4px;
  }
  .gis-ui-legend-embedded-rules :is(input[name^='itemLabel-'], input[name^='rangeLabel-']) {
    box-sizing: border-box;
  }
  .gis-ui-legend-embedded-rules
    :is(.gis-ui-legend-category-row:not(.is-uniform), .gis-ui-legend-rule-row)
    > input {
    grid-area: 2 / 2 / auto / -1;
  }
}
</style>
