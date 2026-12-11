# GridWebGLLayer 公共边描边等宽修复 — 详细设计与 Codex 实施方案

> 版本：v1.0 · 2026-12-11  
> 范围：`@gis-kit/ol-extensions` 的 GridWebGLLayer；原生渲染、图例过滤、拾取、测试与性能回归。  
> 基线：[`75411a503aa96ae473e9c2f2220065c48b0f5837`](https://github.com/flyFishHy/create-gis-app/commit/75411a503aa96ae473e9c2f2220065c48b0f5837)，提交消息 `gridwebgllayer`，GitHub main 本次核对结果。  
> 状态：设计待实施；本文不代表已修改源码、已运行浏览器或已经通过新方案验收。

## 1. 目标与结论

当前相邻网格的公共边明显比外轮廓粗。例如 `strokeWidth: 1` 时，相邻格内部的公共边约为 2 CSS px，孤立边约为 1 CSS px。

**采用「邻接感知的单 Pass 半宽描边」作为最终实施方案。** 保留现有 Quad 实例化、geometry/palette 分离和 GPU uniform 图例过滤，不另建线图层，不增加描边 Pass，不改变空间分析 SDK。

- 两个可见网格相邻：公共边两侧各承担 `strokeWidth / 2`，合计为 `strokeWidth`。
- 孤立格、空洞、缺失邻居、被图例过滤的邻居：剩余网格承担完整 `strokeWidth`，向自身内部绘制。
- 利用现有单一规则过滤语义，预先编码「邻居存在」和「邻居与本格同规则」两组 4 bit mask；过滤时仅修改原有 uniform，无需 CPU 重算、上传 Buffer 或重新聚合。
- 四条边仍在各自不重叠的 Quad 范围内计算；角点用最大覆盖度合并，不累加透明度。这里的去重指视觉描边带不再重复占用两份宽度，并非生成唯一线段几何。
- 同步调整仅描边模式的 CPU 拾取；高亮独立、图层样式 API 不变。

优先级 P0（本次收尾的渲染正确性）。非目标：六边形网格、LOD、边界合并成面、边界拓扑导出、外扩/居中描边 API、修改 Core/Adapter 通用架构、跨图层公共边去重。

## 2. 当前实现核对（源码证据）

以下链接均固定在本次审查提交，实施前应核对本地 HEAD；如果 HEAD 已变化，先检查相关契约是否仍一致。

| 模块 | 当前事实 | 本次影响 |
|---|---|---|
| [`grid-program.ts:38–74`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-program.ts#L38-L74) | `min(v_local, 1-v_local) * v_size` 计算内部四边距离，统一使用 `u_width` | 根因；修改普通描边覆盖度 |
| [`grid-program.ts:179–198`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-program.ts#L179-L198) | `u_filter`、`u_width`、`u_stroke`、`u_fillOpacity` 已是 uniform | 沿用，不增加过滤 API |
| [`grid-renderer.ts:231–265`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-renderer.ts#L231-L265) | 每个可见 Chunk 一次 `drawArraysInstanced(TRIANGLE_STRIP, 0, 4, count)`，再独立绘制高亮 | Draw Call 不变 |
| [`layout.ts`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/layout.ts) | 32 B/实例高低位格界，128×128 tile 排序，8192 实例/Chunk；`rows` 是实例→结果行，`instances` 是结果行→实例 | 全局邻接不能按 tile 排序后的实例相邻关系判断 |
| [`grid-result.ts:155–208`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-result.ts#L155-L208) | 校验结果按 `iy, ix` 严格升序，且每格非空；格号安全整数 | 可线性扫描水平和垂直邻接 |
| [`palette.ts:108–169`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/palette.ts#L108-L169) | 8 B/实例：RGBA8 + Uint32 rule；0 是 unmatched / 基础样式，noData 有内部独立规则号 | 扩展为 12 B/实例；不把 0 当成不存在 |
| [`grid-buffers.ts`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-buffers.ts) | palette VAO location 3/4；geometry/palette 分离、失败清理 | 新增一个整数 attribute location 5 |
| [`grid-state.ts:100–183`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-state.ts#L100-L183) | 数据/分类重建 palette，经 stage/commit 后发布；过滤只发布 filter，不上传 | flags 与 palette 同一事务，保持取消语义 |
| [`grid-picking.ts`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-picking.ts) | `locateGridCell` + `findGridCell`，仅描边时 `edgeDistance <= strokeWidth` | 需同步成按边宽度判断 |
| [`grid-frame.ts:95–117`](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions/src/grid/grid-frame.ts#L95-L117) | 使用 CSS 像素的欧氏比例 `cssUnits`；小格描边抑制 `max(3,2w+1)` | 保留抑制阈值、变换和裁剪语义 |
| [`grid-style.ts`（Plugin）](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/packages/ol-extensions-plugins/src/grid/grid-style.ts) | Runtime 基础样式映射 strokeColor/Opacity/Width，分类沿用现有契约 | 无需新增配置字段或 UI |

现有浏览器测试 `examples/grid-webgl/test/renderer.ts` 有相邻格填充、旋转/DPR、孤立边描边、高精度格界及上下文恢复，但没有比较公共边与外边的实际线宽。这就是现有测试通过仍可能出现视觉问题的原因。

原 Workflow `005-grid-webgl-layer` 在基线记录中为 9/11 完成，GW-09 进行中、GW-10 待执行。应先核实当前工作区真实状态，再将本修复作为有记录的需求/设计变更或独立修复任务，不能篡改历史通过证据。

## 3. 问题机理：不是简单的 Alpha 叠加

当前 Shader 核心：

```glsl
vec2 edge = min(v_local, vec2(1.0) - v_local) * v_size;
float soft = 0.5 / u_dpr;
stroke = ink.a * (1.0 - smoothstep(
  width - soft, width + soft, min(edge.x, edge.y)
));
```

Quad 本身没有向外扩张，描边是在每格内部产生的。对两个正常相邻、坐标精确的 Quad，GPU 栅格化共享边通常不会把同一个像素重复混合两次；真正的主要问题是两侧各占一份线宽，形成约 `2w` 的连续描边带。若仅调整 blendFunc 或 strokeOpacity，只会改变颜色，无法消除线宽差异。

以 `w=2 CSS px` 为例（竖线表示理论格界）：

```text
旧：                A             B
                  ░░██│██░░       共享边 4px
      空白 │██░░                  外边   2px

新：                A             B
                  ░░░█│█░░░       共享边 2px
      空白 │██░░                  外边   2px

B 被过滤：         A             空白
                  ░░██│           外边   2px
```

相邻格可以有不同填充颜色；本次统一的是描边的名义宽度与自身 alpha。半透明 stroke 覆盖不同底色时，最终 RGB 可能不同，这是正常合成结果，不应误认为仍有重复描边。

## 4. 方案对比及取舍

| 方案 | 共享边等宽 | 图例过滤 | 渲染/数据开销 | 结论 |
|---|---|---|---|---|
| 全部边固定减半 | 内部正常，孤立边变细 | 隐藏邻居后外边仍细 | 极低 | 不采用 |
| 单一 owner + 完整内描边 | 等宽，但公共边偏向 owner 一侧 | 需要动态归属 | 低 | 不采用；不对称，拾取改变 |
| CPU 唯一线段 + Fill/Border 双 Pass | 可居中 | 需邻居可见性、端点去重 | 新 Buffer、几何外扩、Draw Call、连接点混色 | 当前不必要 |
| 邻接感知单 Pass 半宽 | 等宽，公共边对称 | 仅现有 uniform | +4 B/格，分类时额外 O(C) | **采用** |

上一轮讨论过双 Pass 和唯一边界归属。实际源码已采用精确且不外扩的 Quad 内描边，现有业务只需要线宽统一，因此优先选更小的修改，而不是把边界升级为独立线段渲染器。将来只有明确要求外轮廓也以格界为中心、几何线段输出或复杂线型时才重新评估双 Pass。

## 5. 渲染语义（需要固定）

### 5.1 正常边界

`strokeWidth` 仍使用 CSS px，代表整条可见网格线的目标宽度。公共边向两格内侧各占 w/2；暴露边完全向本格内侧占 w；不在数据网格之外产生新像素。

| 当前格 | 该方向邻居 | 当前格该侧名义宽度 |
|---|---|---:|
| 可见 | 存在且通过过滤 | w/2 |
| 可见 | 不存在（包括空洞、稀疏数据） | w |
| 可见 | 存在但被过滤 | w |
| 被过滤 | 任意 | 不渲染 |

- 左/下/右/上四个方向独立判断；对角接触不是相邻边。
- 同一图层内跨 Chunk、跨 tile 必须一致；不能在每个 Chunk 单独推断邻接。
- `u_filter == 0u` 表示不过滤；当前格通过非零过滤时，只有同 rule ID 的邻居才通过过滤。
- `noData`、unmatched、透明填充都按现有规则编号处理，不引入可选图例条目。stroke 是全图层统一样式；fillOpacity=0 或填充颜色透明不等于网格不可见，只要描边开启，仍应参与邻接。
- 当 strokeWidth=0、strokeOpacity=0 或 strokeColor alpha=0 时不画描边。填充逻辑不变。
- 小格抑制保留 `min(v_size.x,v_size.y) > max(3, 2*w+1)`，使用配置的完整 w，不改成半宽。这样缩小地图时仍保持现有整体抑制规则，避免视觉噪声。实际格界浮点误差临界处沿用原有精度容差和判断，不另引入新的 LOD。

### 5.2 图层裁剪和视口

本期约定：邻接是数据/图例语义，不是视口或 `layer.extent` 的裁剪语义。当前 renderer 的 frame extent、clip、Chunk culling 只负责裁切，不重新生成边。地图平移/缩放/旋转不改变 flags。

若 layer.extent 刚好沿公共格界裁剪另一半，共享线可能只留下半侧，这是既有裁剪蒙版对已定义描边的正常截断；不在裁剪边人为补线。本期明确接受此行为，并补测试，避免将 clip 变化误当成数据/图例过滤。若以后业务要求裁剪后形成新的完整边界，应单独设计 clip-aware stroke，不在本次范围内。

### 5.3 高亮

现有高亮为单独绘制的 2 CSS px 黄色内描边（`u_highlight`）。保留独立高亮、现有选择/过滤可见性语义。高亮不参与普通边 mask，不改变邻格的正常描边；高亮覆盖普通线是有意设计。

## 6. 数据结构：两组 mask 合并到 palette

### 6.1 为什么不用四个邻居 ID？

当前过滤器只支持 `0`（全部）或一个具体的数字规则号。对任一已通过过滤的格 A：

```ts
// 概念表达，当前格已经通过过滤
const shared = filter === 0
  ? neighborExists
  : neighborExists && neighborRule === currentRule;
```

当过滤非零且 A 可见，必然有 `currentRule === filter`，因此仅需记录邻居是否与 A 同规则。不必上传四个邻居 ID（4×Uint32），也不必在 Shader 内访问全局纹理或保存永久邻接索引。

### 6.2 内部格式（小端/视图按现有 TypedArray 写法）

建议新增 `grid-palette-format.ts` 集中管理二进制 ABI，避免 `palette.ts`、picking、buffer 和测试各自硬编码 8/12 或 2/3。

```ts
export const PALETTE_STRIDE = 12;
export const PALETTE_WORDS = PALETTE_STRIDE / Uint32Array.BYTES_PER_ELEMENT;
export const COLOR_OFFSET = 0;
export const ALPHA_OFFSET = 3;
export const RULE_OFFSET = 4;
export const EDGE_FLAGS_OFFSET = 8;
export const RULE_WORD = RULE_OFFSET / 4;
export const EDGE_FLAGS_WORD = EDGE_FLAGS_OFFSET / 4;

export const EDGE_LEFT = 1;
export const EDGE_BOTTOM = 2;
export const EDGE_RIGHT = 4;
export const EDGE_TOP = 8;
export const EDGE_MASK = 0x0f;
export const SAME_RULE_SHIFT = 4;
```

| 偏移 | 类型 | 字节数 | 内容 |
|---|---|---:|---|
| 0–3 | RGBA8 | 4 | 填充颜色（不变） |
| 4–7 | Uint32 | 4 | 本格规则号（不变） |
| 8–11 | Uint32 | 4 | edgeFlags（只使用低 8 bit；高 24 bit 保留为 0） |

`palette.ts` 保留 `PALETTE_STRIDE` 原内部导入路径的 re-export（若有需要）；其他常量集中复用。无需新增公共 package API 或公共 GridStyle 字段。

```text
edgeFlags: 00000000 00000000 00000000 SSSSPPPP
P：邻居存在；S：邻居存在且同规则；两组均为 T R B L（从高位到低位）。

例：A 右边存在同规则邻居，其他方向不存在：
P=0100, S=0100 → 0x44。
B 左边存在异规则邻居：P=0001, S=0000 → 0x01。
```

必须维持不变量 `sameRuleMask & ~presentMask === 0`。规则号 `0` 是合法的基础样式/未匹配状态，不是不存在。不得借用 rule ID 的特定位作为 sentinel；mask 显式表示存在性。匹配使用数字 rule ID，而不是颜色、指标值、规则标题或字符串 ID。

### 6.3 内存预算（50 万非空格，十进制 MB）

| 项 | 原实现 | 新设计 | 增量 |
|---|---:|---:|---:|
| Geometry | 16 MB | 16 MB | 0 |
| Palette | 4 MB | 6 MB | 2 MB |
| 单个提交的 GPU 实例 VBO | 20 MB | 22 MB | 2 MB |
| CPU palette | 4 MB | 6 MB | 2 MB |
| 行映射 rows/instances | 4 MB | 4 MB | 0 |
| 永久邻接表 | 0 | 0 | 0 |

新 ABI 为 44 B/格，较原 40 B/格增加 10%。换色 staging 与 active 的 palette 可短暂共存，因此 50 万格单图层换色的几何+两套 palette 约 28 MB GPU VBO（原 24 MB），不含 VAO、共享 Quad、高亮、Canvas、驱动、GridResult 等。全量换数据的双份 staging 另计；报告必须记录真实峰值，不能把 22 MB 宣称为总内存。

## 7. 邻接计算：利用 GridResult 已排序列

### 7.1 数据流

```mermaid
flowchart TD
  A[GridResult: iy/ix 已排序] --> B[layoutGrid: rows/instances/geometry]
  B --> C[packPalette 第一遍: RGBA + rule]
  A --> D[全局水平和垂直邻接线性扫描]
  C --> D
  D --> E[写入双方 present/sameRule flags]
  E --> F[stage: geometry + palette VAO]
  F --> G[commit snapshot]
  G --> H[Renderer: shader 读取 flags]
  G --> I[CPU picking: 同样的边宽判断]
  J[setLegendFilter: uniform] --> H
  J --> I
```

`C` 表示非空格数量，而不是原始点数。保持现有 `packPalette` 第一遍生成颜色和规则号；第二阶段只扫描结果行并通过 `layout.instances[row]` 回写实例序的 flags。

### 7.2 新文件与函数职责

建议新增 `grid-edges.ts`，仅依赖 GridResult 类型、GridLayout 类型、palette format 和 `gridTimeSlice`，不依赖 Renderer、DOM、Core、Plugin。职责：

- `buildGridEdgeFlags(result, layout, palette, signal?)`：原地写入**尚未提交**的新 palette 的 flags 列。
- `linkEdge(...)`：记录一对相邻格的两个相反边；同规则则同时设置对应高 4 bit。
- `linkHorizontal(...)` / `linkVertical(...)`：线性扫描，分别异步时间片。
- `sharedEdgeMask(flags, filter)` / `edgeWidth(width, sharedMask, side)`：CPU 侧可复用的纯函数。

不保存 `Map<string, row>`、不创建 C 个对象、不调用 C 次二分查找；不新增 Worker（此处为轻量 O(C) 操作）。

### 7.3 双向标记

以下为实现参考（不是完整可编译 patch；实施时按 ESLint 方法行数和复杂度拆分）。

```ts
function linkEdge(
  words: Uint32Array,
  instances: Uint32Array,
  aRow: number,
  bRow: number,
  aSide: number,
  bSide: number,
): void {
  const a = instances[aRow] * PALETTE_WORDS;
  const b = instances[bRow] * PALETTE_WORDS;
  const same = words[a + RULE_WORD] === words[b + RULE_WORD];
  words[a + EDGE_FLAGS_WORD] |= aSide | (same ? aSide << SAME_RULE_SHIFT : 0);
  words[b + EDGE_FLAGS_WORD] |= bSide | (same ? bSide << SAME_RULE_SHIFT : 0);
}
```

实际函数可传入窄职责上下文对象以满足 max-params。`packPalette` 每次新建 ArrayBuffer，flags 初始为零；如果单测或以后需要复用 builder，明确调用契约为已清零的新 palette，或提供分片清零步骤。不可在 active snapshot palette 上执行。

### 7.4 水平邻接 O(C)

原始结果按 `iy, ix` 严格排序，水平邻居必是同一 iy 行内紧邻的两条记录。

```ts
for (let row = 1; row < result.ix.length; row++) {
  const pause = slice.pause(row);
  if (pause) await pause;
  const left = row - 1;
  if (result.iy[row] === result.iy[left] &&
      result.ix[row] === result.ix[left] + 1) {
    linkEdge(words, layout.instances, left, row, EDGE_RIGHT, EDGE_LEFT);
  }
}
```

仅判断索引差 1，不比较投影坐标距离，不跨行连接。负格号同样成立，安全整数约束沿用 `validateGridResult` 和 `getGridCellBounds`。

### 7.5 垂直邻接 O(C)

把每条结果行 `(ix,iy)` 的目标看成 `(ix,iy+1)`；目标序列同样按 `(iy,ix)` 严格递增。两个指针归并即可，不用为每行建立 Map，也不用为稀疏巨大格号范围分配二维数组。

```ts
let lower = 0;
let upper = 0;
let step = 0;
while (lower < count && upper < count) {
  const pause = slice.pause(step++);
  if (pause) await pause;

  const ty = result.iy[lower] + 1;
  const tx = result.ix[lower];
  const cmp = compareCell(result.iy[upper], result.ix[upper], ty, tx);
  if (cmp < 0) {        // 候选格在目标之前
    upper++;
  } else if (cmp > 0) { // 目标格不存在
    lower++;
  } else {
    linkEdge(words, layout.instances, lower, upper, EDGE_TOP, EDGE_BOTTOM);
    lower++;
    upper++;
  }
}
```

这里的 `<` 仅是示例代码中的比较操作。实际 `compareCell` 用 iy 优先、ix 次之的关系比较实现，避免对安全整数做位运算截断、字符串拼接或固定栅格范围假设。`upper` 不要求事先从下一行开始；归并过程会自行前进。每个指针最多前进 C 次，复杂度 O(C)，辅助空间 O(1)（除 palette）。

每个循环迭代都计入时间片进度；禁止在一次 `while` 内无界推进候选指针而跳过取消检查。使用现有 `gridTimeSlice`（约 6ms 时间片，每 512 步检查）；开始/结束检查 `AbortSignal`。目标是无新增 ≥50ms 主线程长任务，而不是宣称每片一定严格小于 6ms。

### 7.6 写入顺序与过滤语义

1. `packPalette` 选定指标列，填充完整 RGBA 与 rule；
2. 使用新 palette 的 rule 进行邻接扫描；
3. flags 完整后才返回 palette；
4. `GridState` 按原流程 stage、commit、publish；
5. GPU 与 CPU 都读取当前已提交 palette。

重新分类、指标切换、基础色修改（当前已有 paletteChanged 路径）均可重算 flags，保证数据与规则同版本。即便仅改颜色仍重扫 O(C)，首版接受；不额外增加分类缓存或复杂 dirty flags。图例过滤不进入 `packPalette`。

## 8. WebGL attribute 与 Shader

### 8.1 VAO 属性

`grid-buffers.ts` 中已有 location 0 基础 Quad、1/2 高低位格界、3 RGBA、4 rule。新增 5，保留已有几何 ABI。

```ts
// 此处 ARRAY_BUFFER 已绑定当前 batch 的 palette。
gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, PALETTE_STRIDE, COLOR_OFFSET);
gl.vertexAttribIPointer(4, 1, gl.UNSIGNED_INT, PALETTE_STRIDE, RULE_OFFSET);
gl.enableVertexAttribArray(5);
gl.vertexAttribIPointer(5, 1, gl.UNSIGNED_INT, PALETTE_STRIDE, EDGE_FLAGS_OFFSET);
gl.vertexAttribDivisor(5, 1);
```

继续使用整数 attribute，不把 flags 当 float 或 normalized color。位置 3/4 原有 enable/divisor 保持。`GridRenderer.makeBatch` 现用 `PALETTE_STRIDE` 计算切片，高亮 palette 也按常量分配；随 ABI 升级自动改变长度。现有 `createBatch` 错误清理、sharedGeometry 复用机制不得破坏。

### 8.2 顶点 Shader

```glsl
layout(location=5) in uint a_edgeFlags;
flat out uint v_edgeFlags;
// main 中：
v_edgeFlags = a_edgeFlags;
```

其余 a_corner、boundsHi/Lo、v_local、v_size、v_world 和坐标变换不变。Fragment 声明 `flat in uint v_edgeFlags;`。现有 WebGL2 / GLSL ES 3.00 支持整数位操作，沿用 highp int/float。没有新增 uniform。

### 8.3 片元 Shader：按方向选择线宽

```glsl
const uint LEFT = 1u;
const uint BOTTOM = 2u;
const uint RIGHT = 4u;
const uint TOP = 8u;

uint sharedEdges(uint flags, uint filter) {
  return filter == 0u ? (flags & 15u) : ((flags >> 4u) & 15u);
}

// v_local.y 从南(0)到北(1)，与基础 Quad 一致。
vec4 sideDistances(vec2 uv, vec2 size) {
  return vec4(uv.x * size.x,
              uv.y * size.y,
              (1.0 - uv.x) * size.x,
              (1.0 - uv.y) * size.y);
}
```

先保留原有 clip 和 `u_filter` discard，后计算 sharedEdges。注意 `sharedEdges` 非零过滤模式只允许对本格已经通过过滤时使用。四个距离分别对应 L/B/R/T，不能误用屏幕 Y 方向。

### 8.4 抗锯齿与细线覆盖度

保留现有 `v_size` 的欧氏 CSS px 换算以及 `soft = 0.5 / u_dpr`，不直接改用 L1 `fwidth()`（原设计已指出旋转 45° 会导致厚度偏差）。在当前非 MSAA、Quad 内绘制约束下，建议暴露边保留旧 smoothstep；共享边使用居中细线的一维像素覆盖率近似，避免 0.5px 等亚像素宽度时两侧各自将格界当成透明外边，出现中间接缝。

```glsl
// d >= 0，表示当前格内距真实格界的 CSS px 距离。
float exposedCoverage(float d, float w, float soft) {
  return 1.0 - smoothstep(w - soft, w + soft, d);
}

// 公共边完整线段是 [-w/2, +w/2]；像素中心位于 d，
// 用长度交集近似该像素的覆盖率。Quad 栅格化只负责本侧像素。
float sharedCoverage(float d, float w, float soft) {
  float h = 0.5 * w;
  float span = 2.0 * soft;
  float high = clamp((h + soft - d) / span, 0.0, 1.0);
  float low = clamp((-h + soft - d) / span, 0.0, 1.0);
  return max(0.0, high - low);
}

float sideCoverage(float d, float w, float soft, uint mask, uint bit) {
  return (mask & bit) != 0u
    ? sharedCoverage(d, w, soft)
    : exposedCoverage(d, w, soft);
}

float gridStrokeCoverage(vec2 uv, vec2 size, float w, float soft, uint mask) {
  vec4 d = sideDistances(uv, size);
  float x = max(sideCoverage(d.x, w, soft, mask, LEFT),
                sideCoverage(d.z, w, soft, mask, RIGHT));
  float y = max(sideCoverage(d.y, w, soft, mask, BOTTOM),
                sideCoverage(d.w, w, soft, mask, TOP));
  return max(x, y);
}
```

将原 `stroke` 段替换为如下逻辑（其他计算保留）：

```glsl
float stroke = 0.0;
if (ink.a > 0.0 && width > 0.0 && min(v_size.x, v_size.y) > suppress) {
  float soft = 0.5 / u_dpr;
  uint mask = u_highlight ? 0u : sharedEdges(v_edgeFlags, u_filter);
  stroke = ink.a * gridStrokeCoverage(v_local, v_size, width, soft, mask);
}
float uncovered = fill * (1.0 - stroke);
outColor = vec4(ink.rgb * stroke + v_color.rgb * uncovered, stroke + uncovered);
```

说明：

- mask 为 0 时，四边均使用旧 smoothstep，`max` 与原最小距离公式等价（除浮点舍入）。高亮因此仍是旧效果。
- 共享边覆盖度按完整居中带计算，但只由原 Quad 覆盖的像素输出，不扩张几何、不产生两个独立 blend Pass。对于 1 CSS px、DPR 1，若线刚好位于两个像素之间，两侧可能各显示约 0.5 覆盖度，视觉总宽约 1px，而不是错误地各显示整条线。
- L/T/十字接头使用 `max` 合并四个边的覆盖度，避免同一片元多条边 alpha 累加；不额外绘制接头几何。
- 外边没有扩展 Quad，抗锯齿过渡只在内部完成；在任意旋转/亚像素相位下外边与共享边的单个像素强度不是严格相等的，正确性以名义宽度、覆盖度和容差衡量。不能为了追求任意角度逐像素完全相同而扩大 Quad 或引入双 Pass。共享线的 AA 也只是欧氏距离的一维覆盖近似，不声称精确计算旋转像素方形面积。
- 背景/填色不同的半透明线不能直接通过最终 RGB 判断重复；以透明填充的 alpha 扫描为主。
- 可在 GPU 性能测试发现明显回退时尝试 mask==0 的旧公式快路径；必须与新语义像素一致，不预先引入额外 Shader program。

## 9. CPU 拾取与选择一致性

现有 `grid-picking.ts:38–48` 用 `instance*2+1` 读规则号、`instance*8+3` 读 alpha，这些必须同时迁移。建议内部 helper `readRuleAtInstance`、`readEdgeFlagsAtInstance`、`readAlphaAtInstance` 复用 format 常量，避免 hardcode。

### 9.1 仅描边时改为每边独立命中

普通填充仍按原逻辑命中整个 half-open 格子。只有 `fill === false && stroke === true` 时才进入精确描边判断：

```ts
export function hitGridStroke(
  bounds: GridBounds,
  point: readonly [number, number],
  scale: readonly [number, number],
  width: number,
  sharedMask: number,
): boolean {
  const [minX, minY, maxX, maxY] = bounds;
  const [x, y] = point;
  const [sx, sy] = scale;
  return (x-minX)*sx <= edgeWidth(width, sharedMask, EDGE_LEFT)
      || (y-minY)*sy <= edgeWidth(width, sharedMask, EDGE_BOTTOM)
      || (maxX-x)*sx <= edgeWidth(width, sharedMask, EDGE_RIGHT)
      || (maxY-y)*sy <= edgeWidth(width, sharedMask, EDGE_TOP);
}
```

建议放 `grid-frame.ts` 或 `grid-edges.ts` 的纯 helper，按项目规则拆分参数/表达式。`hitPaint` 的调用顺序为 `cellPaint` → 填充直接命中 → `strokeVisible(bounds, frame.cssUnits, fullWidth)` → 从 palette 获取本实例 flags → 依据 filter 获取 sharedMask → 四边独立距离判断。

**命中使用名义线宽，不包含 AA 过渡尾部**，与原 `edgeDistance <= width` 一致。不可在公共边仍使用完整 width 判定，否则会拾取到不属于视觉描边的内侧区域。CPU 不需要逐帧检查邻居，只读取当前实例 flags；复杂度仍为格号二分 O(log C)，边判断 O(1)。

### 9.2 稳定边界归属

`locateGridCell` 使用半开区间 `[min,max)`；点击恰好位于公共边时仍由 SDK 确定唯一格号。公共边左/右半侧分别属于所在格，且最多返回一个 hit。保持 featureKey、ownerId、resultVersion、drawn snapshot、clip、过期帧防护不变。

当一个格被过滤时，邻居恢复完整宽度，但不会在隐藏格的范围内新建线。点击隐藏格不命中。无填充且描边被小格抑制时不命中。`canSelectCell` 与 `#boundsForHighlight` 现有「有填充或有效描边」格级判断原则可保留：任一正常显示描边的格至少有一侧正宽度，不需要再扫描四个方向；不得误把高亮效果计作普通描边可拾取范围。

## 10. 生命周期、兼容与改动范围

### 10.1 更新路径（禁止回归）

| 操作 | 聚合 | 布局/geometry | Palette（包含 flags） | 每帧 Draw Call |
|---|---|---|---|---|
| setData / setResult | setData 是，setResult 否 | 重建 | 重建 | 原规则 |
| 指标/规则/基础填色变化 | 否 | 复用 | 重建 | 不变 |
| 仅 strokeWidth/Color/Opacity | 否 | 不上传 | 不上传 | 不变 |
| fillOpacity / layer opacity | 否 | 不上传 | 不上传 | 不变 |
| setLegendFilter / clear filter | 否 | 不上传 | 不上传 | 不变 |
| pan / zoom / rotate / DPR | 否 | 不上传 | 不上传 | 随可见 Chunk 原规则变化 |
| context restored | 否 | 从已提交 CPU layout 恢复 | 从同一已提交 CPU palette 恢复 | 原规则 |
| highlight | 否 | 普通 geometry 不变 | 普通 palette 不变 | 现有额外 1 次（实际高亮可见时） |

当前 `GridUpdateQueue` 的同类 latest-wins、不同类 busy 拒绝以及 `setFilter` 的 idle 约束均不改。邻接扫描中途取消、GPU 上传失败、dispose、context loss 时不得发布部分 flags 或更换当前快照；释放暂存资源，不得释放 active 共享 geometry。恢复路径应使用提交的完整 palette，而非重新扫描原始点。

`grid-state.ts` 原本已经对 palette 做 stage/commit/publish，原则上不必改生产实现；只在实际验证发现 ABI/时序问题时做局部修改。保留 `GridRenderError` 结构、`GridStyle`、`GridLayerConfig`、Workspace JSON 兼容性。没有需要迁移的持久化 palette，palette 是运行期内部派生数据。

### 10.2 文件级任务表

| 文件 | 处理 | 说明 |
|---|---|---|
| `packages/ol-extensions/src/grid/grid-palette-format.ts` | 新增 | stride、offset、bit 定义与读写 helper |
| `packages/ol-extensions/src/grid/grid-edges.ts` | 新增 | 水平/垂直扫描、mask 与边宽函数 |
| `packages/ol-extensions/src/grid/palette.ts` | 修改 | 12B ABI，两阶段打包、时间片与取消 |
| `packages/ol-extensions/src/grid/grid-buffers.ts` | 修改 | location 5 整数 attribute、常量偏移 |
| `packages/ol-extensions/src/grid/grid-program.ts` | 修改 | flat flags、共享边半宽 AA、角点合成 |
| `packages/ol-extensions/src/grid/grid-picking.ts` | 修改 | 新 ABI 读取、分边 nominal hit |
| `packages/ol-extensions/src/grid/grid-frame.ts` | 按需修改 | 纯距离函数；保留既有 edgeDistance 测试和小格抑制 |
| `packages/ol-extensions/src/grid/grid-renderer.ts` | 核验/按需 | stride 切片、highlights、stage/restore；不新增绘制 Pass |
| `packages/ol-extensions/src/grid/GridWebGLLayer.ts` | 核验/按需 | 诊断读取实际 byteLength、可选择性语义 |
| `packages/ol-extensions/src/grid/layout.ts` | 不改 | 32B geometry、tile/chunk、行映射不变 |
| `packages/ol-extensions/src/grid/grid-state.ts` | 原则不改 | 原事务路径自动消费新 palette |
| `packages/ol-extensions-plugins`、Core、Adapter、Vue UI | 原则不改 | 公开样式/过滤契约不变；运行集成回归 |
| `packages/ol-extensions/test/grid-edges.test.ts` | 新增 | 纯 CPU 邻接/ABI/取消测试 |
| `packages/ol-extensions/test/grid-layout.test.ts` | 修改 | 旧 palette 断言、拾取用例 |
| `examples/grid-webgl/test/renderer.ts` | 修改 | 真实 WebGL2 描边像素回归 |
| `examples/grid-webgl/test/layer.ts` | 按需修改 | filter、context、取消与原生 pick |
| `examples/grid-webgl/test/benchmark.ts` | 修改 | 44B 实例预算、描边开启稳态专项 |
| `examples/grid-webgl/test/browser-runner.mjs` | 按需修改 | 记录新像素专项结果 |
| `examples/grid-webgl/README.md`、原设计文档、Runtime 文档 | 更新适用部分 | CSS px 语义、过滤、内存新预算 |

无需新增第三方依赖。所有源码路径为本次基线；新增文件是设计建议，可在同职责下按现有 lint 规则小幅调整。

## 11. 正确性验收设计

### 11.1 邻接与 ABI 单元测试

使用真实 `aggregateGrid` 构造小结果，测试 `layoutGrid + packPalette` 全链路；另对线性算法使用小型独立参考 oracle（测试代码可用 Map/穷举，生产代码不可用）。

| ID | 场景 | 预期 |
|---|---|---|
| E01 | 空结果/单个格 | 无越界；单格 flags=0 |
| E02 | 两个水平相邻，同规则 | 左格 0x44，右格 0x11 |
| E03 | 两个水平相邻，异规则 | 左格 0x04，右格 0x01 |
| E04 | 垂直相邻、负 iy/ix | 下格 top、上格 bottom；同规则时 0x88/0x22 |
| E05 | 2×2 同规则 | SW=0xCC、SE=0x99、NW=0x66、NE=0x33 |
| E06 | L/T 形、中央空洞、对角格 | 只标记实际四邻接，不能连接空洞/对角 |
| E07 | 不连续行和巨大负/正 safe integer 格号 | 不跨行误连、不 Int32 截断、不分配稠密数组 |
| E08 | unmatched(0)、noData、同颜色不同规则 | 存在性独立于 rule 0；同规则由 ID 决定 |
| E09 | 数据顺序与实例顺序不同、跨 tile/8192 Chunk | 双向对应边正确；行映射正确 |
| E10 | 同一数据反复切换分类规则 | flags 随 palette 变化，geometry identity 不变 |
| E11 | 预置 abort、扫描中 abort、50 万稀疏 | 拒绝取消请求，不发布半成品；可重新执行 |
| E12 | 固定 seed 随机稀疏图，独立 oracle 比较 | 每格每方向 mask 一致；反向对称；same 是 present 子集 |

E05 方向按地图坐标：SW 左下有 R/T，SE 右下有 L/T，NW 左上有 R/B，NE 右上有 L/B。

跨 Chunk 用例必须实证一对相邻格的 `Math.floor(layout.instances[row]/CHUNK_CAPACITY)` 不同，不能仅构造超过 8192 格就声称覆盖该场景。

旧 `grid-layout.test.ts` 使用 `new Uint32Array(palette).filter(index % 2 === 1)` 断言 rule，需改成基于 PALETTE_WORDS 和 RULE_WORD 的按实例读取。新增 ABI 断言：RGBA、rule 与 flags 均正确，保留高位为零，byteLength=C*12。

### 11.2 CPU pick 测试

构造每格至少 40 CSS px 的两个相邻格，关闭 fill，只开 strokeWidth=2。

| ID | 测试坐标距公共边/外边 | 预期 |
|---|---|---|
| P01 | 公共边内侧 0.75px | 命中所在格 |
| P02 | 公共边内侧 1.5px | 不命中（半宽=1） |
| P03 | 暴露边内侧 1.5px | 命中（全宽=2） |
| P04 | 过滤另一格后，暴露边内侧 1.5px | 命中；清过滤后恢复 P02 |
| P05 | 点恰好在公共边 | 按 SDK 半开格号，单一 hit |
| P06 | 小格抑制/透明描边/隐藏格/clip 外 | 不命中 |
| P07 | 有填充，格中心 | 仍然命中，不依赖 mask |
| P08 | DPR 1/2、旋转、旧帧、跨 Chunk | 与既有拾取语义一致 |

不要直接用 device pixel 作为世界距离。测试应从 frame cssUnits 与 world→pixel 变换构造坐标；避开角点或明确测试角点 union。测试中保留 CPU 仅名义线宽的契约，不强求命中 AA 微弱边缘。

### 11.3 真实 WebGL2 像素测试：关键门禁

复用现有 `examples/grid-webgl/test/renderer.ts` 的真实 Chrome WebGL2、`readPixels`、`observeUploads`。不要仅用 Shader 字符串断言，也不要仅提供截图。

先写能够在原 8B/四边完整 stroke 实现上失败的回归用例，再修改实现：

- 使用透明 fill (`fillOpacity=0`)、白色 stroke、透明 Canvas 背景；设置 `strokeOpacity=1` 与 `0.5` 两组。选连续两格，格宽约 40 CSS px，保证未触发小格抑制。
- 构造直线中段扫描：外边和公共边各取远离角点的法线剖面；旋转 0° 时用实际 framebuffer 的连续列/行读取，避免同一像素被采样多次。固定锚点令格界与像素边界对齐，再做 0.25/0.5/0.75 framebuffer px 偏移。旋转 45°/90° 时按法线、去重像素并可取多条平行剖面平均。
- 把每个 alpha 除以 255 和配置 strokeAlpha，得到覆盖率。对于轴对齐且像素对齐的名义宽度测试，用 `sum(coverage)/DPR` 估算 CSS 宽度。外边扫描必须包含透明区域，不能重复采集线内部。
- 旧实现公共边积分约 2w，新实现应约 w。主门禁使用 w=2、4 且整像素对齐、DPR 1/2：公共边与外边等效宽度之差不超过 `0.25 CSS px + 量化误差`（量化误差应按采样数量和 alpha 明确计算），两者都在目标 w 的相同容差内。禁止把容差放宽到可接受 2w。
- w=1、0.5 的亚像素测试验证公共边覆盖积分、无中央异常透明裂缝、线不会翻倍；外边受 Quad 硬裁切/像素相位影响允许不超过约一个 framebuffer 像素的边缘误差，报告原始数值。对于亚像素线不能机械要求每个像素 alpha 相等。
- 旋转/非整数 DPR 测试与独立解析参考比较名义宽度及采样覆盖范围；允许栅格化误差（建议每条剖面至多一个 framebuffer 像素的边缘偏差，再用多剖面覆盖度检查系统性翻倍）。额外使用 w=4 检测旋转时不会出现近 8px 粗线。不要为通过测试改 Shader 语义或静默提高容差。
- 2×2、L/T 接头，strokeOpacity=0.5 时任一点 alpha 不应因普通 stroke 叠加超过配置值（允许 1–2 个 8bit 量化误差）；同样检查同一公共边不产生裂缝。
- 异规则格：不过滤时两侧半宽，过滤 A/B 任一方后剩余格暴露边恢复全宽，清除过滤回到半宽。另测同规则过滤仍保持半宽、unmatched/noData 正常、填充透明但 stroke 开启。
- 跨 Chunk、跨 tile、EPSG:3857 大坐标 1mm 高缩放（现有 `verifyFineGrid`），旋转、DPR1/2、非整数 DPR1.5。无描边原测试必须继续通过。
- layer.extent 裁剪只做蒙版；clip 恰沿格界时保留原共享半边被裁切的行为。高亮保持完整 2px，不修改正常边邻接。

测试报告至少记录：DPR、rotation、strokeWidth、strokeOpacity、相位偏移、outer/shared width、滤前后对比、最大 alpha、截图（辅助）、失败用例与 GPU backend。保留失败基线与修复后的原始数据。

### 11.4 事务与资源测试

- 初始化 palette 上传：3 格由 `[96,24]` 改为 `[96,36]`，geometry 仍 96B；换色应只上传 36B palette，不上传 geometry。使用 format 常量生成期望值，而不是四处硬编码。
- `setLegendFilter` 连续切换、描边宽度/透明度、pan/zoom/rotation 不应触发 `bufferData` 或 `bufferSubData`。诊断 Draw Call 与 GL probe 一致。
- 新扫描阶段取消，保留旧图层；同类请求覆盖旧请求；GPU 上传错误保留旧 geometry/palette/flags；Context loss/restore 后输出相同共享边和过滤边。
- dispose/reload 20 轮，活跃 Worker/VBO/VAO 回到基线；测试中对 palette 字节和高亮暂存的断言随 ABI 更新，不放松释放门禁。
- Runtime `basic-vue` 的图层样式、分类、过滤、拾取、高亮及 Workspace 往返继续通过；不加新公共配置。

## 12. 性能回归（实际数据与建议预算分开）

原报告：[performance.md](https://github.com/flyFishHy/create-gis-app/blob/75411a503aa96ae473e9c2f2220065c48b0f5837/.workflow/runs/005-grid-webgl-layer/performance.md)。环境 GTX 960 / Xeon E3-1231 v3 / Chrome 158 / 1280×720。50 万独立格 DPR1：62 Draw Call、准备 P50/P95 745.9/929.5ms，换色 65.6/66.7ms，最差 RAF P95 8.4ms、绘制 CPU P95 0.2ms，拾取 P95 0.1ms。原生报告 inline GeoJSON 结构化克隆约 613ms Long Task，本次不修复该独立问题。

注意：现有 `benchmark.ts` 在稳态 `steady` 后才在 `interact` 中设置 strokeOpacity，不能直接用原 RAF 数据证明开启新描边时 GPU 仍同样快。应同时记录旧版描边开启的对照基线与新版结果，stroke 关闭场景也需保留。

| 指标 | 本次验收预算（目标，尚未测量） |
|---|---|
| 50 万格 geometry/palette | 16 MB / 6 MB，44 B/格 |
| 50 万格全视口无高亮 | 至多 62 Draw Call（保持每 Chunk 一次） |
| 构建 flags | O(C)，无永久邻接 Map/数组；50 万 P50 增量建议 ≤150ms，同机同数据测量 |
| 50 万预聚合准备 | 保持原 P50 ≤1500ms 的设计预算 |
| 50 万换色 | 保持原 P50 ≤700ms；同时报告相对旧版实际增幅，建议 ≤1.5×+20ms |
| 过滤、样式 uniform | CPU P95 ≤2ms，0 次 buffer 上传；不重新聚合 |
| 单格拾取 | CPU P95 ≤1ms |
| 稳态帧间隔 | DPR1 P95 ≤20ms；DPR2 P95 ≤33ms，并对比相同设备与 stroke 状态旧版 |
| GPU 时间 | 支持 timer query 时记录 P50/P95；同状态同视口对比，建议 P95 增幅 ≤20% 或绝对 ≤1ms；不可用标 N/A 并给原因 |
| 主线程长任务 | flags/换色新路径不引入 ≥50ms Long Task；不把已知 inline clone 归为本方案 |

性能预算是本次设计选择，不是当前实现测试结论。若单机噪声/刷新率/驱动差异使相对阈值失真，应记录环境和重复测试结果，先修复可复现回归；任何预算调整需在交付报告中说明而非直接改测试通过条件。

建议用现有 1/10/50 万 fixture（uniform、clustered、unique、wide-sparse）跑原全矩阵；增加 50 万 unique、uniform 和 wide-sparse 的 stroke on/off 专项，DPR1/2、远中近视距、strokeWidth 1/2（放大到超过小格抑制阈值的视距必须纳入）。原报告配置为每视距 30 帧热身、120 帧采样、三次重复，准备/换色一次热身五个样本。保持相同 seed/视口。记录：

- 实际非空格数、可见格数、提交实例、Draw Call、GL buffer 上传次数和字节数；
- flags 构建阶段耗时（测试内部打点或单独测 builder 即可，不强制新增公共 diagnostics 字段）；
- 准备、换色、过滤、拾取、RAF、GPU timer、Long Task、资源峰值；
- strokeWidth / strokeOpacity / filter / DPR / rotation / GPU backend；
- 正确性 checksum 不变；错误、取消、context loss 与释放回归。

`examples/grid-webgl/test/benchmark.ts` 现有 `expected * 8`、`expected * 40`、结果 JSON `paletteBytes: count*8` 必须改为新 ABI。共享 sector probe 以 Float32Array 识别 geometry、Uint8Array 识别颜色上传，当前继续用 Uint8Array 上传完整 palette 即可，不需要改 Sector probe 的分类语义。不得为本修复修改 Sector 的数据结构或报告。历史 JSONL/报告保持原样，新结果单独存档。

## 13. Codex 执行任务（按依赖推进）

使用仓库现有 `frontend-dev-workflow-v2.2`，在当前真实 HEAD 上执行；核实已有 005 run 状态，依据其变更控制机制更新需求/设计/测试，或新开本次修复 run。不要覆盖历史 run 的原始报告。以下是本次建议的任务 DAG，不冒充旧 GW-00~10 的既有任务。

| 任务 | 优先级 | 依赖 | 内容 | 验收 |
|---|---|---|---|---|---|
| GS-00 | P0 | — | 核对 HEAD、dirty diff、旧 run、真实 GL 环境；建立公共边失败测试和 stroke-on 基线 | 原实现能够稳定复现约 2w；记录失败证据 |
| GS-01 | P0 | GS-00 | palette ABI、双向邻接扫描、两组 mask、取消 | E01–E12；无重复聚合和永久邻接表 |
| GS-02 | P0 | GS-01 | VAO/Shader、半宽与暴露边、AA、高亮 | 真实像素宽度、alpha、过滤和接头通过 |
| GS-03 | P0 | GS-01/02 | CPU picking 新 ABI 和每边命中 | P01–P08，旧拾取/高亮/clip 不退化 |
| GS-04 | P0 | GS-02/03 | stage/rollback、context restore、过滤零上传、Runtime/UI 生产集成 | 资源与事务回归通过 |
| GS-05 | P1 | GS-04 | 1/10/50 万性能矩阵、stroke 开启专项、内存记录 | 实测预算证据，报告差异 |
| GS-06 | P1 | GS-05 | 全仓 lint/quality/format/typecheck/test/build、独立审查、文档交付；衔接 GW-09/10 | 所有必需门禁通过或诚实记录阻塞 |

### 13.1 可执行命令（仓库根目录）

按基线 package scripts 核实实际可用命令；本次不擅自调整 pnpm 版本、ESLint 规则或已有测试阈值。优先复用现有 runner。

```powershell
# 针对纯 CPU 逻辑
pnpm exec vitest run packages/ol-extensions/test/grid-layout.test.ts packages/ol-extensions/test/grid-edges.test.ts

# 生产构建 + 原生 WebGL2 像素、生命周期与示例
pnpm --filter @gis-kit/example-grid-webgl... build
pnpm --filter @gis-kit/example-grid-webgl verify

# 50 万独立格聚焦回归（现有 runner 支持 size/distribution/dpr）
node examples/grid-webgl/test/benchmark-runner.mjs --size 500000 --distribution unique --dpr 1
node examples/grid-webgl/test/benchmark-runner.mjs --size 500000 --distribution unique --dpr 2

# 原全矩阵；新增 stroke on/off 参数或专项由实施代码明确定义，勿假设现有 CLI 已支持
pnpm --filter @gis-kit/example-grid-webgl benchmark

# 最终全仓门禁
pnpm check
```

按 `examples/basic-vue/package.json` 与原 GW-08 命令运行生产 Runtime 集成验证（执行前核对实际脚本名，不能把仅存在的 `grid-browser.mjs` 猜成未核实的 pnpm script）。Chrome 路径可通过现有 `CHROME_PATH` 或 `--chrome` 传入。若当前环境只有软件 GL 或无 WebGL2，纯 CPU/构建可继续；硬件性能和真实像素验收不得标为通过，须明确阻塞并提供本机复验命令。

### 13.2 质量约束

- 保持现有严格 ESLint、方法行数、圈复杂度、嵌套限制；不要以单个巨大 `packPalette` 塞入全部逻辑。
- 生产路径使用 TypedArray 和纯函数，避免每格对象、string key、逐帧 JS 邻接扫描。不得新增大型 Map 或几何生成库。
- 现有样式接口、Runtime Capability、GridResult、数据聚合行为和 Sector 不变。
- 不用 `gl.LINE_LOOP` 或平台依赖的原生线宽；不设置 Canvas CSS 缩放来掩盖描边问题。
- 单元测试和真实像素测试先证明正确性，再优化 GPU 分支；不得以截图替代量化测试。
- 保持现有失败保留旧画面、异步取消、资源释放和拾取快照语义。所有硬编码的旧 palette stride/word offset 做全仓搜索，但不要错误地把 geometry 的 `*8` Float32 组件数改为 12。
- 控制 workflow token 开销：按任务读取相关文件，保留摘要、变更文件及测试证据路径，不重复输出整份仓库文件或大体积历史 JSONL。

## 14. 最终验收清单（Definition of Done）

- [ ] `strokeWidth=1/2/4`，相邻公共边与外轮廓名义等宽，真实像素证明不存在 2w 粗边。
- [ ] 稀疏、空洞、2×2、L/T 接头、跨 tile/Chunk 正确；正常 stroke 的角点 alpha 不累加。
- [ ] 任意正常单规则图例过滤/清除后无需几何或 palette 上传，暴露边自动恢复完整宽度。
- [ ] DPR 1/1.5/2、旋转、亚像素、精度、裁剪语义与小格抑制通过；普通无描边填充不回归。
- [ ] 仅描边模式的 CPU pick 与名义半宽/全宽一致，featureKey 和半开格号归属不变。
- [ ] 原生 context restore、取消、失败回滚、20 轮资源释放通过。
- [ ] 50 万格普通几何保持 16 MB，palette 6 MB，Draw Call 无新增；性能与 GPU/RAF 数据真实记录。
- [ ] Runtime 插件与 Vue 样式/图例/拾取/Workspace 继续可用，不新增公共配置。
- [ ] 全仓 check、独立代码审查与交付报告完成；未完成事项明确标识，不把 P0 修复前报告当成本次验收。

## 15. 交付报告模板

```md
# GridWebGLLayer 公共边等宽修复交付
- 基线 HEAD / 最终 HEAD / 工作区状态：
- Workflow run 与完成任务：
- 变更文件与 ABI（旧 40B/格 → 新 44B/格）：
- 像素回归（外边/共享边/过滤后，DPR、宽度、角度、alpha）：
- CPU pick / 事务 / context / 资源回归：
- 1/10/50 万实测：准备、flags、换色、Draw Call、RAF、GPU、Long Task：
- GL 上传次数、CPU/GPU buffer 及峰值：
- Runtime/Workspace 与全仓门禁命令及退出码：
- 预算差异、限制、遗留问题：
- 状态：completed / partial / blocked（按实际证据）
```

## 16. 直接交给 Codex 的指令

> 使用当前仓库中的 frontend-dev-workflow-v2.2 Skill，基于最新实际 HEAD 完整执行本文 GS-00 至 GS-06。先复现 GridWebGLLayer 公共边约两倍粗的问题，并保留修复前像素及性能证据。采用邻接感知的单 Pass 半宽描边，现有 palette 扩展为 RGBA8 + Uint32 rule + Uint32 edgeFlags；按 GridResult 原始 iy/ix 顺序线性扫描全局四邻接，通过 layout.instances 写入双向存在/同规则 mask。非零图例过滤利用已通过过滤的本格与邻居规则相等的性质，只使用原 u_filter uniform。保持 geometry、Chunk、Worker 聚合、Runtime 配置不变，不新增 Border Pass 或独立线图层。同步修正 CPU stroke pick、stride 读取、真实 WebGL2 像素测试及性能诊断；验证跨 Chunk、过滤、稀疏、旋转、DPR、亚像素、取消和上下文恢复。遵循既有 lint 和质量门禁，不做无关重构，不降低测试标准。完成后输出实测宽度、性能、资源及最终交付报告，注明未验证项；按实际状态衔接原 GW-09/GW-10。

---

**最终原则：保留当前高性能网格渲染器，只纠正每条边实际占用的宽度。公共边是两侧各半，不是两侧各整条；图例过滤是 GPU 状态变化，而不是一次数据重建。**
