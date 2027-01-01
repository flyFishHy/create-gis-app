# Vue 3 + TypeScript 颜色选择器

下载后双击 `dist/index.html`。Vue、CSS 和示意地图全部内嵌，离线可用。源码根目录的 index.html 是 Vite 开发入口。

左侧编辑当前频段填充色，右上方“描边”色块可弹出面板编辑三个频段共用的边框。点“确定”保存至本页内存，刷新恢复初始值。切换频段会放弃未提交的填充编辑。复制按钮可导出当前预览的 unique 图例 JSON，浏览器不允许写入剪贴板时可手动复制。地图是 SVG 示意图，组件本身仅依赖 Vue。

## 启动开发服务器

推荐 Node.js 22.13+ 或 24，使用项目自带的 npm lockfile。

```sh
npm ci
npm run dev
```

使用 pnpm 也可以运行 `pnpm install` 和 `pnpm dev`。执行 `npm run build` 或 `pnpm build` 会先检查 TypeScript，再生成单文件页面。

## 在自己的项目中复用

复制整个 `src/components/ColorPicker/` 到宿主项目。保留同目录的 color.ts、picker.css 和 index.ts。Vue 3.3+，需支持 Vue SFC、TypeScript 和外部 scoped 样式。示例用 Vue 3.5.22。无需注册插件、引入组件库或安装地图依赖。

```vue
<script setup lang="ts">
import { reactive } from 'vue'
import { ColorPicker, type ColorValue } from './components/ColorPicker'

const style = reactive({ fillColor: '#3265F5', fillOpacity: 0.75 })
function save(value: ColorValue) {
  console.log(value.color, value.opacity)
}
</script>

<template>
  <ColorPicker
    v-model:color="style.fillColor"
    v-model:opacity="style.fillOpacity"
    label="填充颜色"
    @confirm="save"
  />
</template>
```

默认显示色块，单击展开。加上 `inline` 可直接显示面板。切换编辑对象时建议给组件设置 `:key="item.id"` 或其他稳定唯一值，避免两个对象值相同时沿用上一项的草稿。单纯显示时，请用本地 ref 承接 preview，在 cancel 和 confirm 中将其清空，避免覆盖已提交值。详情见 src/App.vue。

| 属性 | 类型和约定 |
|---|---|
| color | 默认 #3265F5，输入支持带或不带 # 的三位或六位 HEX，输出大写 #RRGGBB |
| opacity | 默认 1，取值 0 到 1。界面显示 0 到 100% |
| inline | 默认 false，true 将面板直接放入容器 |
| showOpacity | 默认 true，关闭时以不透明预览，忽略透明度更新 |
| presets | 自定义色值数组，空数组隐藏预设 |
| theme | light、dark 或 auto，默认跟随系统 |
| label | 标题与弹出按钮的可访问名称 |
| disabled | 默认 false |

| 事件 | 时机 |
|---|---|
| preview | 实时编辑或还原，返回 { color, opacity }。仅用于临时预览 |
| update:color / update:opacity | 确认时只为变化的字段触发 |
| confirm | 点击确定或在输入框按回车，返回完整的 { color, opacity } |
| cancel | 点击取消、按 Esc、点击弹层以外的区域等，清除外层预览 |

弹层通过 Teleport 放到 body，在根节点设置 --cp-primary 和 --cp-z-index 可定制主色和弹层层级。面板聚焦时，左右键调饱和度，上下键调明度，按 Shift 增大步长。色相与不透明度滑块也可用方向键控制。

## 接入 GIS 图例

建议将当前可编辑图例克隆成局部草稿，避免直接修改 SDK 对象。示例假设图例整体替换，item.style 已初始化，字段可从图层基础样式继承。预览时不写入 SDK，确认时提交一次。如下绑定允许保留未显式设置的不透明度。

```vue
<ColorPicker
  :color="item.style.fillColor ?? layer.style.fillColor ?? '#3265F5'"
  :opacity="item.style.fillOpacity ?? layer.style.fillOpacity ?? 1"
  @update:color="item.style.fillColor = $event"
  @update:opacity="item.style.fillOpacity = $event"
  @confirm="commitLegend"
/>
```

```ts
async function commitLegend() {
  // 此例中 draftLegend 是用 reactive 创建的本地 JSON 草稿，item 来自 draftLegend.items。
  const legend = JSON.parse(JSON.stringify(draftLegend))
  await gis.patch({ layers: [{ id: layer.id, legend }] })
}
```

宿主应处理提交失败，按需要在外部配置更新时刷新草稿。若编辑期间其它端也能改图例，提交前应核对版本，以免旧草稿覆盖新图例。

## 测试

- `npm test` 验证颜色格式、灰阶、色相边界与 4096 个 HEX 往返样本。
- `npm run typecheck` 检查 Vue SFC 和 TypeScript。
- 可选浏览器测试用 Python Playwright。先运行 npm run build，再执行以下命令。已有 Chromium 时可设置 CHROMIUM_PATH 指向可执行文件。

```sh
python -m pip install playwright
python -m playwright install chromium
python test/browser.py
```
