<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { GISUIContextKey } from '../../ui-context.js';
import {
  clamp,
  hexToHsv,
  hsvToHex,
  normalizeHex,
  parsePickerColor,
  colorWithAlpha,
  defaultPresets,
} from './color.js';

defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{
    modelValue: string;
    opacity?: number;
    separateOpacity?: boolean;
    label: string;
    disabled?: boolean;
    presets?: readonly string[];
    showValue?: boolean;
    placeholder?: string;
  }>(),
  {
    presets: () => defaultPresets,
  }
);
const emit = defineEmits<{
  'update:modelValue': [color: string];
  'update:opacity': [value: number | undefined];
}>();
const ui = inject(GISUIContextKey, null);
const zh = computed(() => ui?.locale.get() === 'zh');
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const host = shallowRef<HTMLElement>();
const position = ref({ left: '0px', top: '0px' });
const open = ref(false);
const baseColor = computed(() => parsePickerColor(props.modelValue).hex);
const hsv = ref(hexToHsv(baseColor.value));
const color = computed(() => hsvToHex(hsv.value));
const hexText = ref(baseColor.value);
let initialColor = props.modelValue;
let initialOpacity = props.opacity;
let appliedColor = initialColor;
const appliedOpacity = ref(initialOpacity);
const alpha = ref(1);
const percent = computed(() => Math.round(alpha.value * (appliedOpacity.value ?? 1) * 100));
const opacityLabel = computed(() => (zh.value ? '不透明度' : 'Opacity'));
const invalidHex = computed(() => !normalizeHex(hexText.value));
const palette = computed(() => [
  ...new Set(props.presets.map(normalizeHex).filter((item): item is string => !!item)),
]);
const instructions = computed(() => {
  const saturation = Math.round(hsv.value.s * 100);
  const brightness = Math.round(hsv.value.v * 100);
  return zh.value
    ? `饱和度 ${saturation}%，明度 ${brightness}%。使用方向键调节`
    : `Saturation ${saturation}%, brightness ${brightness}%. Use arrow keys to adjust`;
});
function applyColor(value: string, opacity: number | undefined) {
  if (props.disabled) {
    return;
  }
  if (value !== appliedColor) {
    appliedColor = value;
    emit('update:modelValue', value);
  }
  if (opacity !== appliedOpacity.value) {
    appliedOpacity.value = opacity;
    emit('update:opacity', opacity);
  }
}

function restore() {
  const original = parsePickerColor(initialColor);
  hsv.value = hexToHsv(original.hex, hsv.value.h);
  hexText.value = original.hex;
  alpha.value = original.alpha;
  applyColor(initialColor, initialOpacity);
}

function setOpacity(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  if (!Number.isFinite(value) || !input.validity.valid) {
    return;
  }
  // Layer renderers multiply embedded alpha by the separate fill/stroke opacity.
  // When editing the combined value, write it to one channel only.
  alpha.value = props.separateOpacity ? 1 : value / 100;
  const opacity = props.separateOpacity ? value / 100 : appliedOpacity.value;
  applyColor(colorWithAlpha(color.value, alpha.value), opacity);
}

function setHex(input: string, typing = false) {
  const hex = normalizeHex(input);
  hexText.value = typing ? input : (hex ?? input);
  if (hex) {
    hsv.value = hexToHsv(hex, hsv.value.h);
    applyColor(colorWithAlpha(hex, alpha.value), appliedOpacity.value);
  }
}

function setHsv(changes: Partial<typeof hsv.value>) {
  Object.assign(hsv.value, changes);
  hexText.value = color.value;
  applyColor(colorWithAlpha(color.value, alpha.value), appliedOpacity.value);
}

function drag(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement;
  if (props.disabled || !event.isPrimary) {
    return;
  }
  if (event.type === 'pointerdown') {
    if (event.button !== 0) {
      return;
    }
    target.setPointerCapture(event.pointerId);
    target.focus({ preventScroll: true });
  } else if (!target.hasPointerCapture(event.pointerId)) {
    return;
  }
  const box = target.getBoundingClientRect();
  setHsv({
    s: clamp((event.clientX - box.left) / box.width),
    v: clamp(1 - (event.clientY - box.top) / box.height),
  });
}

function move(event: KeyboardEvent) {
  if (props.disabled) {
    return;
  }
  const step = event.shiftKey ? 0.1 : 0.01;
  const { s: saturation, v: brightness } = hsv.value;
  switch (event.key) {
    case 'ArrowUp':
      setHsv({ v: clamp(brightness + step) });
      break;
    case 'ArrowDown':
      setHsv({ v: clamp(brightness - step) });
      break;
    case 'ArrowLeft':
      setHsv({ s: clamp(saturation - step) });
      break;
    case 'ArrowRight':
      setHsv({ s: clamp(saturation + step) });
      break;
    default:
      return;
  }
  event.preventDefault();
}

function close(restoreFocus = true) {
  open.value = false;
  if (restoreFocus) {
    trigger.value?.focus({ preventScroll: true });
  }
}
function place() {
  if (!panel.value || !trigger.value) {
    return;
  }
  const anchor = trigger.value.getBoundingClientRect();
  const box = panel.value.getBoundingClientRect();
  const below = anchor.bottom + 8;
  const above = anchor.top - 8 - box.height;
  const maxTop = innerHeight - box.height - 8;
  const top = below > maxTop && above >= 8 ? above : Math.min(below, maxTop);
  position.value = {
    left: Math.max(8, Math.min(anchor.left, innerWidth - box.width - 8)) + 'px',
    top: Math.max(8, top) + 'px',
  };
}
function outside(event: Event) {
  const path = event.composedPath();
  if (
    panel.value &&
    trigger.value &&
    !path.includes(panel.value) &&
    !path.includes(trigger.value)
  ) {
    close(false);
  }
}
function escape(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    restore();
    close();
  }
}
async function toggle() {
  if (open.value) {
    return close();
  }
  initialColor = props.modelValue;
  initialOpacity = props.opacity;
  appliedColor = initialColor;
  appliedOpacity.value = initialOpacity;
  restore();
  // Keep the picker in the active modal's focus tree. A manual popover escapes clipping.
  host.value =
    trigger.value?.closest<HTMLElement>('dialog, [popover], .gis-ui-root') ?? document.body;
  open.value = true;
  await nextTick();
  if (!panel.value || !open.value) {
    return;
  }
  panel.value.showPopover?.();
  place();
  panel.value.focus({ preventScroll: true });
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  document.addEventListener('keydown', escape, true);
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
}
function detach() {
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('focusin', outside, true);
  document.removeEventListener('keydown', escape, true);
  window.removeEventListener('resize', place);
  window.removeEventListener('scroll', place, true);
}

watch(invalidHex, () => {
  if (open.value) {
    nextTick(place);
  }
});
watch(
  open,
  (active) => {
    if (!active) {
      detach();
    }
  },
  { flush: 'sync' }
);
watch(
  () => props.disabled,
  () => close(false)
);
watch([() => props.modelValue, () => props.opacity], ([value, opacity]) => {
  // A parent echo during dragging must not dismiss the picker or reset its hue.
  if (open.value && (value !== appliedColor || opacity !== appliedOpacity.value)) {
    close(false);
  }
});
onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    detach();
  }
});
</script>
<template>
  <button
    v-bind="$attrs"
    ref="trigger"
    type="button"
    class="cp-trigger"
    :aria-label="label"
    :title="label"
    :aria-expanded="open"
    aria-haspopup="dialog"
    :disabled="disabled"
    @click.stop="toggle"
  >
    <slot>
      <span class="cp-board"
        ><span :style="{ backgroundColor: modelValue || baseColor, opacity }"
      /></span>
      <span v-if="showValue" class="cp-value">{{ modelValue || placeholder }}</span>
    </slot>
  </button>
  <Teleport v-if="open && host" :to="host">
    <section
      ref="panel"
      class="cp cp-floating"
      :style="position"
      v-bind="{ popover: 'manual' }"
      role="dialog"
      :aria-label="label"
      tabindex="-1"
      @click.stop
      @pointerdown.stop
      @dblclick.stop
      @keydown.stop
    >
      <fieldset :disabled="disabled">
        <div class="cp-heading">
          <strong :title="label">{{ label }}</strong>
          <button
            type="button"
            class="cp-reset"
            :title="zh ? '还原打开时的颜色' : 'Restore original color'"
            @click="restore"
          >
            <svg viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" /></svg
            >{{ zh ? '还原' : 'Reset' }}
          </button>
        </div>

        <div
          class="cp-sv"
          :style="{ '--hue': hsv.h }"
          :tabindex="disabled ? -1 : 0"
          role="group"
          :aria-label="instructions"
          @pointerdown.prevent="drag"
          @pointermove="drag"
          @keydown="move"
        >
          <i :style="{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' }" />
        </div>

        <div class="cp-mix">
          <div class="cp-sample cp-board" :title="zh ? '当前颜色预览' : 'Color preview'">
            <span :style="{ backgroundColor: color, opacity: alpha * (appliedOpacity ?? 1) }" />
          </div>
          <div class="cp-sliders">
            <input
              class="cp-hue"
              type="range"
              :aria-label="zh ? '色相' : 'Hue'"
              min="0"
              max="360"
              step="1"
              :value="hsv.h"
              @input="setHsv({ h: +($event.target as HTMLInputElement).value })"
            />
            <input
              class="cp-alpha"
              type="range"
              :aria-label="opacityLabel"
              min="0"
              max="100"
              step="1"
              :value="percent"
              :aria-valuetext="percent + '%'"
              :style="{ '--cp-rgb': color }"
              @input="setOpacity"
            />
          </div>
        </div>
        <div class="cp-fields">
          <label
            >HEX
            <span :class="{ error: invalidHex }">
              <input
                type="text"
                aria-label="HEX"
                :value="hexText"
                spellcheck="false"
                autocomplete="off"
                :aria-invalid="invalidHex"
                maxlength="12"
                @input="setHex(($event.target as HTMLInputElement).value, true)"
                @blur="!invalidHex && (hexText = color)"
                @keydown.enter.prevent="!invalidHex && close()"
              />
            </span>
          </label>
          <label
            >{{ opacityLabel }}
            <span
              ><input
                type="number"
                :aria-label="zh ? '不透明度百分比' : 'Opacity percentage'"
                min="0"
                max="100"
                step="1"
                :value="percent"
                @input="setOpacity"
                @blur="($event.target as HTMLInputElement).value = String(percent)"
                @keydown.enter.prevent="close()"
              />%</span
            >
          </label>
        </div>
        <small v-if="invalidHex" role="alert">{{
          zh ? '请填写 3 位或 6 位 HEX 颜色' : 'Enter a 3 or 6 digit HEX color'
        }}</small>
        <div v-if="palette.length" class="cp-presets">
          <button
            v-for="c in palette"
            :key="c"
            type="button"
            :aria-label="c"
            :title="c"
            :aria-pressed="c === color"
            :style="{ backgroundColor: c }"
            @click="setHex(c)"
          />
        </div>
      </fieldset>
    </section>
  </Teleport>
</template>

<style scoped lang="scss" src="./picker.scss"></style>
