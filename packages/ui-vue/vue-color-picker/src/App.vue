<script setup lang="ts">
import { computed, ref } from 'vue'
import { ColorPicker, type ColorValue } from './components/ColorPicker'
import MapPreview from './MapPreview.vue'

const bands = ref([
  { name: 'L1800', color: '#3265F5', opacity: 0.75 },
  { name: 'N3500', color: '#15B981', opacity: 0.65 },
  { name: 'N2600', color: '#FF952B', opacity: 0.8 }
])
const outline = ref<ColorValue>({ color: '#FFFFFF', opacity: 1 })
const dark = ref(false)
const theme = computed(() => (dark.value ? 'dark' : 'light'))
const active = ref(0)
const selected = computed(() => bands.value[active.value])
const draft = ref<ColorValue>()
const strokeDraft = ref<ColorValue>()
const preview = computed(() =>
  bands.value.map((b, i) => (i === active.value && draft.value ? { ...b, ...draft.value } : b))
)
const message = ref('')
let timer: ReturnType<typeof setTimeout>
function notify(text: string) {
  clearTimeout(timer)
  message.value = text
  timer = setTimeout(() => {
    message.value = ''
  }, 1800)
}
function select(i: number) {
  if (i === active.value) return
  active.value = i
  draft.value = undefined
}
function commit() {
  draft.value = undefined
  notify('已更新 ' + selected.value.name + ' 填充色')
}

function commitStroke() {
  strokeDraft.value = undefined
  notify('已更新所有频段的描边')
}

function config() {
  const stroke = strokeDraft.value ?? outline.value
  return JSON.stringify(
    {
      mode: 'unique',
      field: 'band',
      title: '频段',
      items: preview.value.map(({ name, color, opacity }) => ({
        value: name,
        label: name,
        style: {
          fillColor: color,
          fillOpacity: opacity,
          strokeColor: stroke.color,
          strokeOpacity: stroke.opacity,
          strokeWidth: 2
        }
      }))
    },
    null,
    2
  )
}
const fallback = ref<HTMLDialogElement>()
const json = ref('')
async function copyConfig() {
  json.value = config()
  try {
    await navigator.clipboard.writeText(json.value)
    notify('已复制预览中的图例 JSON')
  } catch {
    fallback.value?.showModal()
    fallback.value?.querySelector('textarea')?.select()
  }
}
</script>

<template>
  <div class="demo" :class="{ dark }">
    <header class="bar">
      <div class="brand">
        <svg viewBox="0 0 36 36" aria-hidden="true" width="32">
          <path fill="#224acf" d="M2 23L18 15 34 23 18 32Z" />
          <path fill="#5083ff" stroke="var(--bg)" stroke-width="1.6" d="M1 17L18 8 35 17 18 26Z" />
          <path fill="#386afa" stroke="var(--bg)" stroke-width="1.6" d="M1 11L18 2 35 11 18 20Z" />
        </svg>
        Agentic GIS <span>组件示例</span>
      </div>
      <button class="icon" :aria-label="dark ? '切换浅色模式' : '切换深色模式'" @click="dark = !dark">
        <svg viewBox="0 0 24 24">
          <path v-if="!dark" d="M20.5 14.1A9 9 0 0 1 10 3.5a8.7 8.7 0 1 0 10.5 10.6Z" />
          <g v-else>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
          </g>
        </svg>
      </button>
    </header>
    <main>
      <div class="heading">
        <h1>颜色选择器 <span>ColorPicker</span></h1>
        <button class="copy" @click="copyConfig" title="复制预览中的图例配置">
          <svg viewBox="0 0 24 24">
            <rect x="8" y="8" width="12" height="13" rx="2" />
            <path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2" />
          </svg>
          复制图例 JSON
        </button>
      </div>
      <div class="workspace">
        <ColorPicker
          :key="active"
          class="card"
          inline
          :theme="theme"
          label="填充颜色"
          v-model:color="selected.color"
          v-model:opacity="selected.opacity"
          @preview="draft = $event"
          @cancel="draft = undefined"
          @confirm="commit"
        />
        <section class="card preview">
          <div class="row-head">
            <h2>地图预览</h2>
            <div class="outline">
              描边
              <ColorPicker
                label="描边颜色"
                :theme="theme"
                v-model:color="outline.color"
                v-model:opacity="outline.opacity"
                @preview="strokeDraft = $event"
                @confirm="commitStroke"
                @cancel="strokeDraft = undefined"
              />
            </div>
          </div>
          <MapPreview :items="preview" :outline="strokeDraft ?? outline" :active="active" />
          <div class="legend-title"><strong>频段图例</strong><span>选择频段编辑填充色</span></div>
          <div class="bands">
            <button
              v-for="(band, i) in preview"
              :key="band.name"
              :aria-pressed="i === active"
              @click="select(i)"
            >
              <span class="swatch"
                ><i :style="{ backgroundColor: band.color, opacity: band.opacity }"
              /></span>
              <b>{{ band.name }}</b
              ><code>{{ band.color }}</code>
              <code>{{ Math.round(band.opacity * 10000) / 100 }}%</code>
              <svg v-if="i === active" viewBox="0 0 24 24"><path d="M4 13l5 5L20 6" /></svg>
            </button>
          </div>
        </section>
      </div>
      <p class="tip">拖动实时预览，点击「确定」保存。切换频段会放弃未确认的填充色。</p>
    </main>
    <div class="toast" v-if="message" role="status">{{ message }}</div>
    <dialog ref="fallback">
      <h2>图例 JSON</h2>
      <p>浏览器未授权自动复制，请手动复制。</p>
      <textarea readonly :value="json" aria-label="图例配置"></textarea>
      <button class="copy" @click="fallback?.close()">关闭</button>
    </dialog>
  </div>
</template>

<style scoped>
.demo {
  --bg: #f4f7fb;
  --card: white;
  --ink: #162238;
  --sub: #62718a;
  --line: #dfe5ef;
  --hover: #f6f8fc;
  --tint: #eff4ff;
  --accent: #265dee;
  --outline: #b1c8ff;
  color: var(--ink);
  background: var(--bg);
  min-height: 100vh;
  font:
    14px/1.4 -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
}
.dark {
  --bg: #101624;
  --card: #1b2232;
  --ink: #edf3ff;
  --sub: #a9b8d2;
  --line: #333e55;
  --hover: #222f48;
  --tint: #24385c;
  --accent: #8aafff;
  --outline: #446298;
  color-scheme: dark;
}
.bar,
.brand,
.icon,
.copy,
.heading,
.row-head,
.legend-title,
.outline,
h1 {
  display: flex;
  align-items: center;
}
.bar,
.heading,
.row-head,
.legend-title {
  justify-content: space-between;
}
.bar {
  background: var(--card);
  border-bottom: 1px solid var(--line);
  padding: 0 5%;
  height: 66px;
}
.brand {
  gap: 10px;
  font-size: 18px;
  letter-spacing: -0.4px;
  font-weight: 700;
}
.brand span {
  border-left: 1px solid var(--line);
  padding-left: 16px;
  margin-left: 6px;
  letter-spacing: 0.4px;
  color: var(--sub);
  font-size: 14px;
  font-weight: 400;
}
main {
  max-width: 870px;
  padding: clamp(28px, 7vh, 82px) 22px 22px;
  margin: auto;
}
h1,
h2,
p {
  margin: 0;
}
h1 {
  gap: 14px;
  font-size: 28px;
  letter-spacing: -0.6px;
  font-weight: 680;
}
h1 span {
  font:
    400 16px ui-monospace,
    Consolas,
    monospace;
  color: var(--sub);
  letter-spacing: -0.4px;
  padding-top: 5px;
}
h2 {
  font-size: 16px;
  font-weight: 650;
}
button {
  font: inherit;
  cursor: pointer;
  color: inherit;
  border: 0;
  padding: 0;
  background: none;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
button svg {
  width: 18px;
  stroke: currentColor;
  stroke-width: 1.8;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.icon,
.copy {
  background: var(--card);
  height: 36px;
  border-radius: 9px;
  justify-content: center;
}
.icon {
  width: 36px;
  color: var(--sub);
}
.icon svg {
  width: 21px;
}
.copy {
  gap: 8px;
  border: 1px solid var(--line);
  padding: 0 14px;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 1px 2px #26365b08;
}
.copy:hover,
.icon:hover,
.bands button:hover {
  background: var(--hover);
}
.heading {
  margin-bottom: 24px;
}
.workspace {
  display: grid;
  grid-template-columns: minmax(320px, 364px) minmax(340px, 1fr);
  gap: 22px;
}
.workspace :deep(.card) {
  box-sizing: border-box;
  box-shadow:
    0 8px 26px #1c346208,
    0 2px 6px #19356906;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--card);
}
.preview {
  padding: 22px 24px 20px;
}
.row-head {
  height: 24px;
  margin-bottom: 18px;
}
.outline {
  color: var(--sub);
  font-size: 13px;
  gap: 9px;
}
.outline :deep(.cp-trigger) {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: 1px solid var(--line);
  box-shadow:
    0 0 0 2px var(--card),
    0 0 0 3px var(--line);
}
.legend-title {
  margin: 19px 0 10px;
}
.legend-title span,
.tip {
  font-size: 12px;
  color: var(--sub);
}
.bands {
  display: grid;
  gap: 4px;
}
.bands button {
  display: grid;
  grid-template-columns: 20px 1fr 80px 60px 18px;
  gap: 10px;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 9px;
  height: 49px;
  padding: 0 12px;
  text-align: left;
}
.bands code {
  color: var(--sub);
  font:
    13px ui-monospace,
    Consolas,
    monospace;
}
.bands b {
  font-size: 14px;
  font-weight: 600;
}
.bands button[aria-pressed='true'] {
  border-color: var(--outline);
  background: var(--tint);
}
.bands svg {
  stroke: var(--accent);
  stroke-width: 2.5;
}
.swatch {
  background: repeating-conic-gradient(#dce1e8 0 25%, #fff 0 50%) 0 0/10px 10px;
  border-radius: 5px;
  overflow: hidden;
}
.swatch i {
  display: block;
  width: 20px;
  height: 20px;
}
.tip {
  text-align: center;
  margin-top: 20px;
  line-height: 1.7;
}
.toast {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--ink);
  color: var(--card);
  padding: 10px 18px;
  border-radius: 10px;
  pointer-events: none;
  white-space: nowrap;
}
dialog {
  width: min(450px, 80vw);
  border: 0;
  border-radius: 14px;
  padding: 22px;
  background: var(--card);
  color: var(--ink);
}
dialog::backdrop {
  background: #10192c66;
}
dialog p {
  color: var(--sub);
  margin: 10px 0;
}
textarea {
  width: 100%;
  height: 45vh;
  box-sizing: border-box;
  margin-bottom: 10px;
}
@media (max-width: 755px) {
  main {
    max-width: 440px;
    padding: 24px 14px;
  }
  .workspace {
    grid-template-columns: 100%;
    gap: 16px;
  }
  .heading {
    margin-bottom: 16px;
  }
  h1 {
    font-size: 22px;
  }
  h1 span {
    display: none;
  }
  .copy {
    font-size: 12px;
    padding: 0 10px;
  }
  .brand {
    font-size: 16px;
  }
  .bar {
    height: 54px;
  }
  .preview {
    padding: 18px;
  }
  .bands button {
    grid-template-columns: 20px 1fr 64px 52px 16px;
    gap: 6px;
    padding: 0 7px;
  }
}
</style>
