<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { clamp, hexToHsv, hsvToHex, normalizeHex, type ColorValue } from './color'

defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{
    color?: string
    opacity?: number
    inline?: boolean
    showOpacity?: boolean
    disabled?: boolean
    label?: string
    theme?: 'light' | 'dark' | 'auto'
    presets?: readonly string[]
  }>(),
  {
    color: '#3265F5',
    opacity: 1,
    showOpacity: true,
    theme: 'auto',
    label: '颜色',
    presets: () => [
      '#EF4444',
      '#FF822E',
      '#F7BF15',
      '#24BD72',
      '#06B6BC',
      '#329AF5',
      '#3265F5',
      '#8757ED',
      '#ED4899',
      '#334155'
    ]
  }
)

const emit = defineEmits<{
  'update:color': [color: string]
  'update:opacity': [opacity: number]
  preview: [value: ColorValue]
  confirm: [value: ColorValue]
  cancel: []
}>()

const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const position = ref({ left: '0px', top: '0px' })
const open = ref(false)
const baseColor = computed(() => normalizeHex(props.color) ?? '#3265F5')
const baseAlpha = computed(() =>
  props.showOpacity && Number.isFinite(props.opacity) ? clamp(props.opacity) : 1
)
const hsv = ref(hexToHsv(baseColor.value))
const color = computed(() => hsvToHex(hsv.value))
const alpha = ref(baseAlpha.value)
const hexText = ref(baseColor.value)
const percent = (a: number) => String(Math.round(a * 10000) / 100)
const alphaText = ref(percent(alpha.value))
const invalidHex = computed(() => !normalizeHex(hexText.value))
const invalidAlpha = computed(
  () => !alphaText.value.trim() || !(+alphaText.value >= 0 && +alphaText.value <= 100)
)
const palette = computed(() => [
  ...new Set(props.presets.map(normalizeHex).filter((s): s is string => !!s))
])
const value = (): ColorValue => ({ color: color.value, opacity: alpha.value })

function resetDraft() {
  hsv.value = hexToHsv(baseColor.value, hsv.value.h)
  alpha.value = baseAlpha.value
  hexText.value = baseColor.value
  alphaText.value = percent(alpha.value)
}

function restore() {
  resetDraft()
  emit('preview', value())
}

function setHex(input: string, typing = false) {
  const hex = normalizeHex(input)
  hexText.value = typing ? input : (hex ?? input)
  if (!hex) return
  hsv.value = hexToHsv(hex, hsv.value.h)
  emit('preview', value())
}

function setAlpha(input: string, typing = false) {
  alphaText.value = input
  if (invalidAlpha.value) return
  alpha.value = +input / 100
  if (!typing) alphaText.value = percent(alpha.value)
  emit('preview', value())
}

function setHsv(changes: Partial<typeof hsv.value>) {
  Object.assign(hsv.value, changes)
  hexText.value = color.value
  emit('preview', value())
}

function drag(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement
  if (props.disabled || !event.isPrimary) return
  if (event.type === 'pointerdown') {
    if (event.button !== 0) return
    target.setPointerCapture(event.pointerId)
    target.focus({ preventScroll: true })
  } else if (!target.hasPointerCapture(event.pointerId)) return
  const box = target.getBoundingClientRect()
  setHsv({
    s: clamp((event.clientX - box.left) / box.width),
    v: clamp(1 - (event.clientY - box.top) / box.height)
  })
}

function move(event: KeyboardEvent) {
  if (props.disabled) return
  const d = event.shiftKey ? 0.1 : 0.01
  const { s, v } = hsv.value
  switch (event.key) {
    case 'ArrowUp':
      setHsv({ v: clamp(v + d) })
      break
    case 'ArrowDown':
      setHsv({ v: clamp(v - d) })
      break
    case 'ArrowLeft':
      setHsv({ s: clamp(s - d) })
      break
    case 'ArrowRight':
      setHsv({ s: clamp(s + d) })
      break
    default:
      return
  }
  event.preventDefault()
}

function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus({ preventScroll: true })
}
function cancel(restoreFocus = true) {
  resetDraft()
  close(restoreFocus)
  emit('cancel')
}
function confirm() {
  if (props.disabled || invalidHex.value || invalidAlpha.value) return
  hexText.value = color.value
  alphaText.value = percent(alpha.value)
  const result = value()
  if (result.color !== baseColor.value) emit('update:color', result.color)
  if (props.showOpacity && result.opacity !== baseAlpha.value) emit('update:opacity', result.opacity)
  emit('confirm', result)
  close()
}
function place() {
  if (!panel.value || !trigger.value) return
  const a = trigger.value.getBoundingClientRect()
  const p = panel.value.getBoundingClientRect()
  const below = a.bottom + 8
  const above = a.top - 8 - p.height
  const y =
    below + p.height <= innerHeight - 8
      ? below
      : above >= 8
        ? above
        : Math.min(below, innerHeight - p.height - 8)
  position.value = {
    left: Math.max(8, Math.min(a.left, innerWidth - p.width - 8)) + 'px',
    top: Math.max(8, Math.min(y, innerHeight - p.height - 8)) + 'px'
  }
}
function outside(e: Event) {
  const path = e.composedPath()
  if (!path.includes(panel.value!) && !path.includes(trigger.value!)) cancel(false)
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }
}
async function toggle() {
  if (open.value) return cancel()
  resetDraft()
  open.value = true
  await nextTick()
  if (!panel.value || !open.value) return
  place()
  panel.value.focus({ preventScroll: true })
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside, true)
  document.addEventListener('keydown', escape, true)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
}
function detach() {
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside, true)
  document.removeEventListener('keydown', escape, true)
  window.removeEventListener('resize', place)
  window.removeEventListener('scroll', place, true)
}
watch([invalidHex, invalidAlpha, palette], () => {
  if (open.value) nextTick(place)
})
watch(
  open,
  (active) => {
    if (!active) detach()
  },
  { flush: 'sync' }
)
watch([baseColor, baseAlpha, () => props.showOpacity], resetDraft)
watch([() => props.disabled, () => props.inline], () => cancel(false))
onBeforeUnmount(() => {
  if (typeof document !== 'undefined') detach()
})
</script>

<template>
  <button
    v-if="!inline"
    v-bind="$attrs"
    ref="trigger"
    type="button"
    class="cp-trigger cp-board"
    :aria-label="'编辑' + label"
    :title="'编辑' + label"
    :aria-expanded="open"
    aria-haspopup="dialog"
    :disabled="disabled"
    @click.stop="toggle"
  >
    <span :style="{ backgroundColor: baseColor, opacity: baseAlpha }" />
  </button>
  <Teleport to="body" :disabled="inline">
    <section
      v-if="inline || open"
      v-bind="inline ? $attrs : {}"
      ref="panel"
      class="cp"
      :class="{ 'cp-floating': !inline }"
      :style="inline ? {} : position"
      :data-theme="theme"
      :role="inline ? 'group' : 'dialog'"
      :aria-label="label"
      tabindex="-1"
      @keydown.esc.stop.prevent="cancel()"
      @click.stop
      @pointerdown.stop
      @dblclick.stop
    >
      <fieldset :disabled="disabled">
        <div class="cp-heading">
          <strong>{{ label }}</strong>
          <button
            type="button"
            class="cp-reset"
            title="恢复上次确认的值"
            @click="restore"
          >
            <svg viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" /></svg>还原
          </button>
        </div>

        <div
          class="cp-sv"
          :style="{ '--hue': hsv.h }"
          :tabindex="disabled ? -1 : 0"
          role="group"
          :aria-label="
            '饱和度 ' + percent(hsv.s) + '%，明度 ' + percent(hsv.v) + '%。用左右、上下方向键调节'
          "
          @pointerdown.prevent="drag"
          @pointermove="drag"
          @keydown="move"
        >
          <i :style="{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' }" />
        </div>

        <div class="cp-mix">
          <div class="cp-sample cp-board" title="当前颜色预览">
            <span :style="{ backgroundColor: color, opacity: alpha }" />
          </div>
          <div class="cp-sliders">
            <input
              class="cp-hue"
              type="range"
              aria-label="色相"
              min="0"
              max="360"
              step="1"
              :value="hsv.h"
              @input="setHsv({ h: +($event.target as HTMLInputElement).value })"
            />
            <div v-if="showOpacity" class="cp-board cp-opacity">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                :value="alpha * 100"
                aria-label="不透明度"
                :aria-valuetext="percent(alpha) + '%'"
                :style="{ background: 'linear-gradient(90deg, transparent, ' + color + ')' }"
                @input="setAlpha(($event.target as HTMLInputElement).value)"
              />
            </div>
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
                @keydown.enter.prevent="confirm"
              />
            </span>
          </label>
          <label v-if="showOpacity"
            >不透明度
            <span :class="{ error: invalidAlpha }">
              <input
                type="number"
                aria-label="不透明度百分比"
                min="0"
                max="100"
                step="any"
                :value="alphaText"
                :aria-invalid="invalidAlpha"
                @input="setAlpha(($event.target as HTMLInputElement).value, true)"
                @keydown.enter.prevent="confirm"
              />%
            </span>
          </label>
        </div>
        <small v-if="invalidHex || invalidAlpha" role="alert">{{
          invalidHex ? '请填写 3 位或 6 位 HEX 颜色' : '请输入 0 到 100 之间的数值'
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

        <div class="cp-actions">
          <button type="button" @click="cancel()">取消</button>
          <button type="button" :disabled="invalidHex || invalidAlpha" @click="confirm">确定</button>
        </div>
      </fieldset>
    </section>
  </Teleport>
</template>

<style scoped src="./picker.css"></style>
