<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import SvgIcon from './SvgIcon.vue';
import Tooltip from './Tooltip.vue';

const props = defineProps<{
  label: string;
  inputName: string;
  name: string;
  defaultName: string;
  resetLabel: string;
  doneLabel: string;
  disabled?: boolean;
  appendTo?: HTMLElement;
}>();
const emit = defineEmits<{ 'update:name': [name: string] }>();
const trigger = ref<HTMLButtonElement>();
const popover = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const target = ref<HTMLElement>();
const position = ref({ top: '0px', left: '0px' });
const popoverId = useId();

function close() {
  target.value = undefined;
}
async function toggle() {
  const button = trigger.value;
  if (target.value || !button) {
    close();
    return;
  }
  target.value = props.appendTo ?? button.closest<HTMLElement>('.gis-ui-root') ?? document.body;
  await nextTick();
  if (!popover.value) return;
  const anchor = button.getBoundingClientRect();
  const { width, height } = popover.value.getBoundingClientRect();
  const top = anchor.bottom + 4;
  position.value = {
    left: `${Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))}px`,
    top: `${top + height <= window.innerHeight - 8 ? top : Math.max(8, anchor.top - height - 4)}px`,
  };
  input.value?.focus({ preventScroll: true });
}
function finish() {
  close();
  trigger.value?.focus({ preventScroll: true });
}
function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  finish();
}
function focusOut(event: FocusEvent) {
  if (
    !(event.relatedTarget instanceof Node) ||
    (!popover.value?.contains(event.relatedTarget) && !trigger.value?.contains(event.relatedTarget))
  ) {
    close();
  }
}
function outside(event: PointerEvent) {
  if (
    event.target instanceof Node &&
    !popover.value?.contains(event.target) &&
    !trigger.value?.contains(event.target)
  ) {
    close();
  }
}
function cleanup() {
  document.removeEventListener('pointerdown', outside);
  window.removeEventListener('resize', close);
  window.removeEventListener('scroll', close, true);
}
watch(target, (value) => {
  cleanup();
  if (!value) return;
  document.addEventListener('pointerdown', outside);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', close, true);
});
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) close();
  }
);
onBeforeUnmount(cleanup);
</script>

<template>
  <Tooltip :content="target ? '' : name || defaultName" placement="bottom" :append-to="appendTo">
    <template #default="{ describedBy }">
      <button
        ref="trigger"
        type="button"
        class="gis-ui-legend-action gis-ui-legend-rule-tag"
        :class="{ 'is-named': name, 'is-open': target }"
        :aria-label="label"
        :aria-describedby="describedBy"
        :aria-expanded="!!target"
        :aria-controls="target ? popoverId : undefined"
        aria-haspopup="dialog"
        :disabled="disabled"
        @click="toggle"
      >
        <SvgIcon name="tag" :size="14" />
      </button>
    </template>
  </Tooltip>
  <Teleport v-if="target" :to="target">
    <div
      :id="popoverId"
      ref="popover"
      class="gis-ui-legend-rule-popover"
      role="dialog"
      :aria-label="label"
      :style="position"
      @focusout="focusOut"
      @keydown.esc.prevent.stop="finish"
    >
      <input
        ref="input"
        :name="inputName"
        :aria-label="label"
        :placeholder="defaultName"
        :value="name"
        @input="emit('update:name', ($event.target as HTMLInputElement).value)"
        @keydown.enter="onEnter"
      />
      <div class="gis-ui-legend-rule-popover-actions">
        <button
          type="button"
          :disabled="!name"
          @click="
            emit('update:name', '');
            input?.focus();
          "
        >
          {{ resetLabel }}
        </button>
        <button type="button" @click="finish">{{ doneLabel }}</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
@use '../styles/glass';

.gis-ui-legend-rule-tag {
  width: 24px;
  height: 24px;
}
.gis-ui-legend-rule-tag.is-named {
  color: var(--gis-ui-primary);
}
.gis-ui-legend-rule-tag.is-open {
  background: var(--gis-ui-hover);
}
.gis-ui-legend-rule-popover {
  @include glass.menu-surface;
  position: fixed;
  z-index: var(--gis-ui-z-dropdown, 1100);
  display: grid;
  width: min(212px, calc(100vw - 16px));
  box-sizing: border-box;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 6px;
  color: var(--gis-ui-text);
  font-size: var(--gis-ui-font-xs);
  pointer-events: auto;
}
.gis-ui-legend-rule-popover input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 28px;
  padding-inline: 6px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 4px;
  background: var(--gis-ui-surface);
  color: inherit;
  font: inherit;
}
.gis-ui-legend-rule-popover input:focus-visible {
  outline: 1px solid var(--gis-ui-primary);
  outline-offset: -1px;
}
.gis-ui-legend-rule-popover-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
}
.gis-ui-legend-rule-popover button {
  min-height: 27px;
  padding: 3px 8px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.gis-ui-legend-rule-popover button:last-child {
  color: var(--gis-ui-primary);
}
.gis-ui-legend-rule-popover button:is(:hover, :focus-visible):enabled {
  background: var(--gis-ui-hover);
}
.gis-ui-legend-rule-popover button:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
