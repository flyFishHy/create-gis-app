import { computed, reactive, shallowRef, toRefs } from 'vue';
import type { LayerInstance, LayerStyle } from '@gis-kit/gis-core';
import type { LegendEditorDraft } from '../../components/legend-editor-types.js';

function captureAppearance(layer: LayerInstance) {
  return {
    style: { ...layer.style },
    highlightStyle: layer.highlightStyle ?? null,
    legends: layer.legends,
    activeLegendId: layer.activeLegendId,
    defaultLegendId: layer.defaultLegendId,
  };
}
type Appearance = ReturnType<typeof captureAppearance>;

function applyInheritedDraft(appearance: Appearance, draft?: LegendEditorDraft): Appearance {
  const appearanceWithStyle = { ...appearance, style: { ...appearance.style, ...draft?.style } };
  const id = appearance.activeLegendId ?? appearance.defaultLegendId;
  if (!id || draft?.legend === undefined) {
    return appearanceWithStyle;
  }
  const inherited = draft.legend;
  if (inherited === null) {
    return {
      ...appearanceWithStyle,
      legends: appearance.legends.filter((entry) => entry.id !== id),
      activeLegendId: appearance.activeLegendId === id ? null : appearance.activeLegendId,
      defaultLegendId: appearance.defaultLegendId === id ? null : appearance.defaultLegendId,
    };
  }
  return {
    ...appearanceWithStyle,
    legends: appearance.legends.map((entry) => (entry.id === id ? { ...inherited, id } : entry)),
  };
}

export function useLayerStyleDraft(layer: LayerInstance, inherited?: LegendEditorDraft) {
  const original = shallowRef(captureAppearance(layer));
  const draft = reactive(applyInheritedDraft(original.value, inherited));
  const styleDirty = computed(
    () => JSON.stringify(draft.style) !== JSON.stringify(original.value.style)
  );
  const highlightDirty = computed(
    () =>
      draft.highlightStyle?.strokeColor !== original.value.highlightStyle?.strokeColor ||
      draft.highlightStyle?.strokeWidth !== original.value.highlightStyle?.strokeWidth
  );
  const legendsDirty = computed(
    () =>
      draft.activeLegendId !== original.value.activeLegendId ||
      draft.defaultLegendId !== original.value.defaultLegendId ||
      JSON.stringify(draft.legends) !== JSON.stringify(original.value.legends)
  );
  function restore() {
    Object.assign(draft, { ...original.value, style: { ...original.value.style } });
  }
  function reload() {
    original.value = captureAppearance(layer);
    restore();
  }
  return { original, ...toRefs(draft), styleDirty, highlightDirty, legendsDirty, restore, reload };
}

export function isValidLayerStyle(style: LayerStyle): boolean {
  const { fillColor, strokeColor, fillOpacity, strokeOpacity, pointRadius, strokeWidth } = style;
  const probe = document.createElement('span').style;
  const colorsAreValid = [fillColor, strokeColor].every((color) => {
    if (color === undefined) {
      return true;
    }
    probe.color = '';
    probe.color = color;
    return !!probe.color;
  });
  const sizesAreValid = [pointRadius, strokeWidth].every(
    (value) => value === undefined || (Number.isFinite(value) && value > 0)
  );
  const opacitiesAreValid = [fillOpacity, strokeOpacity].every(
    (value) => value === undefined || (Number.isFinite(value) && value >= 0 && value <= 1)
  );
  return colorsAreValid && sizesAreValid && opacitiesAreValid;
}
