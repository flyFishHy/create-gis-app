# GridWebGLLayer 描边错位的根因与修复方案

**扩展 Quad + 统一居中描边 + 覆盖归属控制**

| 项目 | 说明 |
| --- | --- |
| 适用仓库 | [flyFishHy/create-gis-app](https://github.com/flyFishHy/create-gis-app/tree/187c7806d36ecf6ac15933a52156622f8a2a8733) |
| 分析基线 | `187c7806`，包含上一轮描边修复 [38707ba2](https://github.com/flyFishHy/create-gis-app/commit/38707ba27c32eda776de333a7d53778323da5c71) |
| 建议位置 | `doc/grid-webgl-stroke-alignment.md` |
| 范围 | `@gis-kit/ol-extensions` 规则矩形网格、CPU 拾取与 WebGL2 回归测试 |
| 优先级及状态 | P0 渲染正确性。2026-12-23 设计稿，尚未修改渲染器 |

> **结论**　当前共享边的中线在真实格界上，外露边的中线向格内缩进半个线宽。两段即使同为 8 px 宽，中心仍然相差 4 px。修复后，所有普通描边锁定同一条几何格界。Quad 提供外半带所需片元，归属规则保证同一采样点最多写入一次普通描边。

## 1. 用七个格子复现

下表按地图方向排布，北在上。空白处没有网格实例。格 7、2、6 在同一列。

| 网格行 | 第 1 列 | 第 2 列 | 第 3 列 | 第 4 列 | 第 5 列 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 北 | | **7** | | | |
| 中 | 1 | **2** | 3 | 4 | 5 |
| 南 | | **6** | | | |

复用 `examples/grid-webgl/test/stroke-pixels.ts` 的 `fixture`。输入为格索引，函数会把点放在每格中心。令第 2 格位于 (0, 0)。

```ts
const data = fixture([
  [-1, 0], [0, 0], [1, 0], [2, 0], [3, 0], // 1—5
  [0, -1], [0, 1],                          // 6、7
])
const style = normalizeGridStyle({
  fillOpacity: 0,
  strokeColor: '#ffffff',
  strokeWidth: 8,
  strokeOpacity: 0.5,
})
```

使用 `cellSize = 10`，缩放为每地图单位 4 CSS px，每格 40 CSS px。将测试帧中心调为 `[15, 5]`、画布调至 `320 × 320`、`anchorPixel = [160, 160]`，同步更新 extent 和画布尺寸。原有 160 px 的测试帧不能完整展示这一排。先关闭旋转、硬裁剪、过滤和高亮。

**测量线的位置。** 取第 1 至 5 格的中点横坐标 `-5、5、15、25、35`，在真实上界 `y = 10` 和下界 `y = 0` 沿法线扫描。下表采用屏幕 Y 向下为正，暂略抗锯齿过渡带。

| 相对真实格界的位置 | 1、3、4、5 的旧描边 | 2 的旧描边 | 修复后全部格子 |
| --- | --- | --- | --- |
| 上边覆盖区间 | [0, +8] | [−4, +4] | [−4, +4] |
| 上边中线 | +4 | 0 | 0 |
| 下边覆盖区间 | [−8, 0] | [−4, +4] | [−4, +4] |
| 下边中线 | −4 | 0 | 0 |

因此，看起来第 2 格上边向上、下边向下各突出 4 px。第 2 格本身的位置正确。需要向外移动的是其他格子的外露描边。格 6、7 消失或被图例过滤时，第 2 格的上下边也会在旧规则下发生跳动。

## 2. 代码证据与上一轮修复的边界

下文未写全路径的渲染源码均位于 `packages/ol-extensions/src/grid/`。

| 代码入口 | 当前行为 | 对本问题的影响 |
| --- | --- | --- |
| [grid-program.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-program.ts) · vertex | `a_corner` 从高低位边界选取四个角，直接投影，`v_local = a_corner` | 图元仅覆盖原格，片元着色器无法画到外侧 |
| 同文件 · `sideCoverage`、`gridCoverage` | 外露边以距离 `w` 为截止值，共享边采用 `w/2` 和像素区间覆盖率，四边取最大值 | 共享边两侧各承担半宽，外露边独占整宽，两类中心相差 `w/2` |
| [grid-edges.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-edges.ts) | 全量与同规则两组四邻接掩码，`edgeWidth` 返回 `w` 或 `w/2` | 当前邻接判断符合旧约定。扩展 Quad 后还需识别对角竞争 |
| [grid-picking.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-picking.ts) · `pickRow` | 先用原始 `result.bounds` 拒绝，再只查点所在格 | 外半带、空洞内沿、过滤掉的格内均可能漏拾取 |
| [grid-renderer.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-renderer.ts) · `visibleChunk` | 使用原 chunk 范围和视口、clip 求交 | 原几何刚离开视口时，仍然可见的半条线会被整块剔除 |
| [stroke-pixels.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/examples/grid-webgl/test/stroke-pixels.ts) · `measureStrip` | 检查 alpha 积分宽度、峰值和中心是否断裂 | 两条平移过的等宽线可同时通过，需要新增中线位置断言 |

上一轮 [描边设计稿](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/doc/gis-kit-grid-webgl-stroke-design.md) 解决了相邻格各画完整内描边形成约 `2w` 的问题。本次替换其中的外露边全内描边及相应拾取约定，保留邻接预处理、单次实例绘制和过滤切换免上传的目标。

**三个不能单独采用的修改**

- 仅把外露边也改成半宽，原 Quad 仍会截掉外半带，最终只有 `w/2`。
- 直接把 Quad 放大并沿放大后的边界描线，会同步放大填充或移动描边基准。
- 所有实例完整绘制居中宽线，交叠处会重复混合。当前预乘 alpha 使用 `ONE, ONE_MINUS_SRC_ALPHA`，两次 0.5 将得到 0.75。单个实例内取 `max` 无法排除另一个实例的写入。

## 3. 修复后的渲染契约

1. **真实格界固定。** 真实矩形按 `[left,right) × [bottom,top)` 判定归属，地图 Y 向北。共享边、外轮廓、空洞和被过滤后形成的外露边都以真实格界为中线。保持原有世界坐标、索引及聚合结果。
2. **填充不外扩。** 只有点所在的有效格可以提供填充，允许外扩的是普通描边。保留原有预乘 alpha 与填充合成顺序。
3. **像素唯一归属。** 同一普通图层、同一次绘制中，每个采样点最多一个实例写颜色。格内由本格负责，空白处由最近的有效边负责。等距时规定固定优先级，与绘制顺序无关。
4. **角点选择方角。** 外凸角使用方形连接，凹角取覆盖率并集的最大值。规则适用于当前全层统一线色、线宽、透明度。若以后支持逐格不同描边样式，需另定优先级。
5. **过滤先于归属。** 有效格指数据存在并通过当前图例过滤的格子。填充透明的格子仍可拥有描边。遮挡、裁剪和画布边界不构成新的格界。
6. **保留独立高亮。** `u_highlight` 路径仍画原有 2 CSS px 黄色内框，不参与普通描边去重。选中时允许高亮覆盖普通描边。图层 extent 始终做硬裁剪，裁掉的半带不补宽。
7. **兼容性变化。** 外轮廓将向原数据范围之外延伸约半个线宽，靠边点击也可能命中。`getGridBounds()`、定位范围和业务几何仍返回真实范围。无新增公开样式开关。

## 4. 扩展 Quad，保持几何基准

### 4.1 统一使用 CSS 像素

令 `S` 为原格在格轴方向的 CSS 尺寸，`m = min(S.x,S.y)`，`w` 为完整线宽，`h = w/2`。`r` 采用 `readGridFrame` 得到的实际限制后 pixelRatio。

```text
enabled = strokeAlpha > 0 && w > 0 && m > max(3, 2*w + 1)
soft    = min(0.5/r, m/4)
R       = enabled ? h + soft : 0
```

`soft` 为抗锯齿半径。通常就是半个物理像素折算出的 CSS 长度。`maxPixelRatio` 可低于 1，故建议以 `m/4` 封顶。结合现有小格抑制条件，确保 `R < m/2`，普通描边竞争至多涉及相邻 2×2 格。测试低 DPR 下的细线变化。抑制、透明、零宽、高亮都不外扩。抑制判断固定使用原格尺寸。

规则网格宜由 CPU 从 `grid.cellSize × frame.cssUnits` 一次算出本帧统一的 `enabled、h、soft、R`，传递给剔除、Shader 和拾取。不要让不同实例在临界缩放时由于舍入各自决定是否启用描边。当前 `GridRenderer.draw` 未直接接收 grid，需从 `GridWebGLLayer.#renderGrid` 传入或在 `GridLayout` 保存一个原始 cellSize；同步修改测试调用点。实际边界仍读取每格的高低位坐标。

### 4.2 顶点着色器

第一版对启用描边的普通 Quad 四边都扩展 `R`，保证共享边两侧都有片元可供判定。不要更改 `layout.geometry` 或在缩放时重建 VBO。以下代码为算法片段，新增的 uniform 与 varying 需同步注册、绑定。

```glsl
vec2 b0 = (a_boundsHi.xy - u_anchorHi) + (a_boundsLo.xy - u_anchorLo);
vec2 b1 = (a_boundsHi.zw - u_anchorHi) + (a_boundsLo.zw - u_anchorLo);
v_rect = vec4(b0, b1);                 // flat，原始相对世界边界
float pad = u_highlight ? 0.0 : u_radius;
vec2 signXY = 2.0 * a_corner - 1.0;
vec2 pos = mix(b0, b1, a_corner) + signXY * pad / u_scale;
vec2 pixel = u_anchorPixel + u_linear * pos;
gl_Position = vec4(pixel.x / u_size.x * 2.0 - 1.0,
                   1.0 - pixel.y / u_size.y * 2.0, 0.0, 1.0);
```

`u_scale = frame.cssUnits`。先沿地图局部格轴外扩，再通过 `u_linear` 投影。旋转时若直接向屏幕 XY 加减 pad，45° 会得到错误外轮廓。沿用现有高低位相减后求和，禁止把完整 EPSG:3857 大坐标先合成为单精度。

### 4.3 片元坐标与真实边界

不同实例必须对同一采样点使用同一坐标计算。推荐由 `gl_FragCoord` 反算相对世界坐标，边界用 `flat highp vec4 v_rect` 传递，避免两张独立插值的 Quad 在精确交界处各自做出不同判断。

```glsl
vec2 css = vec2(gl_FragCoord.x, u_backing.y - gl_FragCoord.y)
           * (u_size / u_backing);
vec2 p = u_inverse * (css - u_anchorPixel);
vec2 lo = (p - v_rect.xy) * u_scale;
vec2 hi = (v_rect.zw - p) * u_scale;
bool inside = all(greaterThanEqual(lo, vec2(0.0)))
           && all(greaterThan(hi, vec2(0.0)));
```

`u_backing` 取 resize 后的实际 drawingBuffer 宽高，避免非整数 DPR 取整误差。`u_inverse` 对应 `frame.inverse`。`u_clip` 已相对 frame.center，直接用 p 检查。保留真实 `lo/hi` 的负值，不能把局部坐标限制在 0 到 1。若选择保留旧版高亮插值，必须独立验证它与新坐标的裁剪一致。

### 4.4 所有边使用同一个覆盖率函数

```glsl
float band(float d, float h, float s) {
  float a = clamp(( h + s - d) / (2.0*s), 0.0, 1.0);
  float b = clamp((-h + s - d) / (2.0*s), 0.0, 1.0);
  return max(a - b, 0.0);
}
float d = abs(min(min(lo.x, hi.x), min(lo.y, hi.y)));
```

格内 d 是到最近边的距离，格外 d 是超出矩形的两个轴向距离的最大值，形成方角。例：在角外横向超出 1 px、纵向超出 7 px，取 7 px，避免边的无限延长线泄漏。`band` 保留原共享边的像素区间积分方法，支持亚像素细线。实际写入还必须通过下一节的归属判定。

## 5. 覆盖归属控制

### 5.1 为什么需要对角信息

在格 2 右上角附近，东北象限为空，西北是 7，东南是 3。格 7 的右边和格 3 的上边都能扩进空白象限。它们互为对角邻居，四邻接信息无法告诉格 7 此处是否还有格 3 参与竞争。

令空白象限内的点相对交点向右、向上分别为 `x、y`，线宽为 8 px。

| (x, y) CSS px | 应写入的格 | 理由 |
| --- | --- | --- |
| (1, 3) | 7 | 到格 7 的右边只有 1 px |
| (3, 1) | 3 | 到格 3 的上边只有 1 px |
| (2, 2) | 7 | 距离相同，优先沿 X 向外扩的格 |
| (5, 5) | 无 | 在 DPR 1 下已超过半宽和 AA 带 |

格 2 向东北扩出的角在上述所有点均应让位。若同时移除 7、3 且东北为空，格 2 自己补齐方角。若东北存在有效格，直接由东北格在原矩形内负责。

### 5.2 沿用现有 12 字节 palette

`grid-palette-format.ts` 已定义 RGBA8、uint32 rule 和 uint32 edgeFlags。沿用 `grid-buffers.ts` 的 location 5 和 `vertexAttribIPointer`。保留低 8 位，新增 8 位对角信息。

| 位 | bit 从低到高 | 含义 |
| --- | --- | --- |
| 0–3 | L、B、R、T | 四个正交邻居存在 |
| 4–7 | L、B、R、T | 正交邻居存在且 rule 相同 |
| 8–11 | LB、RB、RT、LT | 四个对角邻居存在 |
| 12–15 | LB、RB、RT、LT | 对角邻居存在且 rule 相同 |
| 16–31 | 预留 | 写入零 |

```ts
const shift = filter === 0 ? 0 : SAME_RULE_SHIFT
const sides = (flags >>> shift) & 0x0f
const diagonals = (flags >>> (8 + shift)) & 0x0f
```

- 在 `grid-edges.ts` 将纵向双指针归并提取为可指定横向偏移的函数。对应目标分别为 `(ix,iy+1)`、`(ix+1,iy+1)`、`(ix-1,iy+1)`，配合原水平扫描。
- 新增两个方向分别链接 RT ↔ LB、LT ↔ RB。对角标志的基础位已经左移 8 位，同规则仍再左移 4 位。比较完整 rule word，不以颜色相同代替规则相同。
- 遍历全量按 `iy、ix` 排序的结果，通过 `layout.instances[row]` 写入对应 GPU 实例，禁止逐 chunk 独立计算。沿用时间切片、AbortSignal 和新 palette 暂存提交逻辑。总复杂度 O(C)，增加两次线性归并。
- 无过滤使用存在位；单规则过滤先丢弃 `v_rule != u_filter` 的当前格，再用同规则位。保持 `setLegendFilter` 只更新过滤状态。图例重分类时重算两组同规则位。若以后允许多条规则同时可见，当前两组掩码需重新评估。

### 5.3 唯一归属算法

定义 `has(dx,dy)` 为读取**当前格**相应方向的有效邻接位，方向取 −1、0、+1；Y 正向为北。`dx、dy` 表示采样点相对于原矩形超出的方向。以下为可翻译成 GLSL 和 TypeScript 的伪代码。

```text
dx = lo.x < 0 ? -1 : (hi.x <= 0 ? 1 : 0)
dy = lo.y < 0 ? -1 : (hi.y <= 0 ? 1 : 0)

if dx == 0 and dy == 0:
    return true

if dx != 0 and dy != 0:
    return not (has(dx,0) or has(0,dy) or has(dx,dy))

if dx != 0:
    if has(dx,0): return false
    x = dx < 0 ? -lo.x : -hi.x
    if has(dx,-1) and lo.y < x: return false
    if has(dx,+1) and hi.y < x: return false
    return true

if has(0,dy): return false
y = dy < 0 ? -lo.y : -hi.y
if has(-1,dy) and lo.x <= y: return false
if has(+1,dy) and hi.x <= y: return false
return true
```

**关键不变量**

- 点在一个有效格内时，半开区间只允许该格保留填充和内半带。外扩进入此格的正交或对角实例都能检测到它，必须退出。
- 点在空格内时，沿单轴外扩的候选只需与垂直方向的候选比较。离格界最近者具有最大覆盖率。沿 X 外扩使用严格小于，沿 Y 外扩使用小于等于，保证等距只选中一个。不要给两边各自添加 epsilon。
- 双轴外扩只能补孤立方角。若存在相邻正交候选，其距离一定不大于方角距离；如果目标象限有有效格，它直接拥有该点。
- 由于 `R < m/2`，不会有沿同一轴从空格另一端赶来的第三条边。若今后放宽小格抑制或允许超宽描边，必须重验该约束。

### 5.4 最终合成顺序

1. 硬裁剪。高亮走独立旧路径，普通实例执行 rule 过滤。
2. 由真实边界求 inside 和 d。无描边时只允许原格内部输出填充。
3. 对外部片元，若 `d >= R` 或 `ownsSample(...) == false`，执行 `discard`。内部片元无需读取对角关系。
4. 使用下式合成普通描边和填充，继续使用当前预乘 alpha 混合。

```glsl
float fill = inside ? v_color.a * u_fillOpacity : 0.0;
float stroke = enabled ? u_stroke.a * band(d, h, soft) : 0.0;
float uncovered = fill * (1.0 - stroke);
outColor = vec4(u_stroke.rgb * stroke + v_color.rgb * uncovered,
                stroke + uncovered);
```

当填充颜色不同时，共享边的两半可能因底色不同而呈现不同的最终 RGB。验收中线和透明度时先关闭填充，再单独验证彩色半透明填充不会从邻格溢出。不要在合成时给落败实例保留一层透明度非零的填充。

## 6. 同步修复剔除、拾取和可选中性

### 6.1 粗剔除和硬裁剪分开处理

在 `grid-frame.ts` 提供无副作用的范围扩张函数。普通描边每侧扩张世界长度 `[R / cssUnits.x, R / cssUnits.y]`，不可就地修改原始 bounds。

- `grid-renderer.ts · visibleChunk` 用扩张后的 chunk.bounds 与 frame.extent 及 frame.clip 做保守求交。只要任意半带进入视口就保留批次。高亮仍用原始 bounds。
- 片元和拾取点严格服从原始 layer extent，clip 本身不扩张。硬裁剪截掉 4 px 线的一半时，只剩 2 px 属于正确结果。
- `GridWebGLLayer.ts · cellInLayer / canSelectCell` 对有普通描边的候选同步检查扩张范围，避免仅外半带可见时拾取成功后被选择校验拒绝。保持当前 featureKey、地图可见性与版本校验。独立高亮内框若完全在 clip 外，仍会被裁掉。
- 没有 clip 时不得把 `result.bounds` 当作硬裁剪。它只描述原始聚合范围。

### 6.2 CPU 拾取

**建议交互约定**　命中半径使用名义半宽 `h`，包括外半带，不把抗锯齿的微弱尾部视为扩大点击范围。方角沿用渲染的最大轴向距离。此项是本方案的交互选择。

1. 继续通过 `gridWorldPoint` 还原点坐标，拒绝无效点和原 clip 外的点。仅用扩张后的 result.bounds 做快速排除。
2. 用 `locateGridCell` 得到所属格索引。先查当前格，按 `cellPaint` 和原格 LOD 判断。有效格内有填充时直接命中，否则用 `d <= h` 判断内半带。位于有效格内部而远离边带时不命中。
3. 若当前格缺失或被过滤，且普通描边有效，在该索引周围 3×3 内检查候选格。使用 `findGridCell`，复用 `layout.instances`、过滤掩码、`ownsSample` 和 `d <= h`。禁止对所有结果逐行扫描。留意最外侧可表示索引，必要时从最近有效格界定位种子，仍用原点击点测距。
4. 只接受本帧 `drawn` 标记为已画的候选。若应有的所有者未画，返回未命中并排查剔除。沿用 `gridHit` 创建 featureKey，不因鼠标所在的空索引改变返回 ID。
5. 清理 `edgeWidth(width, mask, side)` 的旧全宽/半宽逻辑及其调用。共享线上严格使用半开归属。过滤后，落入隐藏格的外半带可命中旁边仍可见的格，不能返回隐藏格。

常规内部拾取一次二分查找。外部回退最多九次二分查找。高亮本身不增加命中范围。保留当前丢弃陈旧帧和过期 resultVersion 的保护。

## 7. 文件修改清单

| 顺序 | 文件 | 交付内容 |
| --- | --- | --- |
| 1 | `examples/grid-webgl/test/stroke-pixels.ts` | 七格夹具、中线、宽度与接缝采样，先证明旧版错位 |
| 2 | `grid-palette-format.ts`、`grid-edges.ts` | 增加四对角及同规则标志，保持 stride 与原低 8 位 |
| 3 | `grid-frame.ts`、`GridWebGLLayer.ts`、`grid-renderer.ts` | 统一尺寸和描边参数，传入帧、扩张剔除边界，保持高亮独立 |
| 4 | `grid-program.ts` | VS 扩展、FS 反算坐标、统一覆盖率与唯一归属。更新 uniform 名单、绑定及高亮分支 |
| 5 | `grid-picking.ts`、`GridWebGLLayer.ts` | 同步落点归属、外半带拾取、选择范围 |
| 6 | `packages/ol-extensions/test/grid-edges.test.ts`、`grid-layout.test.ts` | 对角掩码、过滤、跨块、精度、拾取及取消测试 |
| 7 | `examples/grid-webgl/test/renderer.ts` | 调整旧内描边断言，增加高精度边缘和旋转回归 |

`grid-buffers.ts` 的 attribute 位置、`layout.ts` 的每实例几何格式及 `palette.ts` 的分配尺寸保持不变。若选择在 layout 上携带 cellSize，仅新增一个元数据值。无需改 Grid 聚合算法、Core、插件注册、UI 或公开的 `strokeWidth` 配置。


## 8. 回归测试与验收

### 8.1 先证明中线错位，再证明恢复

在 `measureStrip` 中增加沿边法向的 alpha 一阶矩。令 `aᵢ` 为 0 到 1 的 alpha，`dᵢ` 为像素中心相对真实格界的带符号 CSS 距离，`L` 为切向采样长度，`α₀` 为配置线透明度。关闭填充、高亮和底图干扰，直接读当前 WebGL drawing buffer。

```text
centroid = Σ(aᵢ × dᵢ) / Σaᵢ
width    = Σaᵢ / (α₀ × L × rₓ × rᵧ)
peak     = max(aᵢ)
```

- `rₓ、rᵧ` 是实际 backing 宽高除以 CSS 宽高。保留像素中心 0.5 和 GL 的 Y 翻转。测试辅助函数把屏幕点逆变换为地图坐标时，纵向正号指北；若要和第 1 节屏幕方向对照，上下边需把 yy 取负。
- 旧测量窗写死 `abs(across) < 6`，会截断 8、12 px 旧外露边。七格用 `abs(across) < w + 2/r`，沿边只取中间 16 CSS px，避开端点和垂直边。按窗口更新 bins 的长度和偏移，避免访问越界。
- 无采样或 `Σaᵢ = 0` 的可见线必须判失败，不能让 NaN 混过。仅在可见完整线段测中线，硬裁剪另测。逐段验证中线绝对值和相邻差值，不能用上下边正负误差的平均数抵消错位。
- 旧版应在 `w = 4、8、12` 时分别出现约 2、4、6 px 的相对位移。新版要求第 1 至 5 格的上边共线，下边共线；转置七格夹具后重复检查左右边。

**建议起始验收阈值**（CSS px，供实机校准）

| 场景 | 中线绝对偏差 | 同一格界各段中线最大差 | 积分宽度误差 |
| --- | ---: | ---: | ---: |
| 轴对齐、整数宽 ≥ 2、DPR 1 或 2、像素对齐 | ≤ 0.15 | ≤ 0.20 | ≤ 0.25 |
| 旋转或非整数相位、宽 ≥ 2 | ≤ 0.35 | ≤ 0.50 | ≤ 0.30 + 0.65/r |
| 0.5、1 px 细线 | ≤ 0.55/r | ≤ 0.75/r | 沿用原细线积分阈值，同时检查无断线 |

所有 `strokeOpacity = 0.5` 纯描边夹具要求峰值 alpha ≤ 129/255。在保证存在完全覆盖采样点的粗线夹具中，峰值还应 ≥ 126/255。峰值只证明是否叠加，需同时逐点比较参考覆盖率以发现缺口。阈值变动需附具体设备和像素证据。

### 8.2 必须更新的历史断言

| 测试位置 | 必须处理的变化 |
| --- | --- |
| `grid-edges.test.ts` | 2×2、L 形、随机 oracle 加入对角和同规则位。全同规则 2×2 按左下、右下、左上、右上排序，完整 flags 分别为 `0x44cc、0x8899、0x2266、0x1133`。高 16 位为 0 |
| `grid-layout.test.ts` · `strokePickFixture` | 两格共享 x=40，w=2、缩放 1、无填充。外露左边 `x=1.5` 变为不命中，新增 `x=-0.75` 命中左格。仅保留左格时 `38.5` 不命中、`40.75` 命中左格；仅保留右格时 `41.5` 不命中、`39.25` 命中右格。两格均在时 `40` 仍归右格 |
| `renderer.ts` · `verifyFineGrid` | `dx=0.00016` 距外边 3.2 CSS px，w=4 时应透明。增加 `dx=±0.00005` 的内外命中，保留大坐标、小尺寸与共享边精度验证 |
| `renderer.ts` · 45° 测试 | 原外边的旧满覆盖采样点可能进入 AA 带。用实际采样点反算 d 并比较 `band`，或改选稳定的满覆盖点。不要整体放宽颜色容差 |
| `stroke-pixels.ts` · `verifyClipAndHighlight` | 保留 4 px 普通线截断为 2 px、2 px 独立内高亮断言。另测剪裁端点无补线、无外溢 |
| `stroke-pixels.ts` · `verifyStrokePixels` | 注册新七格中线和对角归属测试，确保现有 `verifyExtendedStroke()` 入口实际执行并在失败时退出 |

### 8.3 场景矩阵

| 用例 | 操作及必须满足的结果 |
| --- | --- |
| 七格与转置七格 | w=0.5、1、2、4、8、12，DPR=1、1.5、2，旋转 0°、30°、45°、90°，X/Y 分别移动 0、0.25、0.5、0.75 个物理像素。上、下、左、右无阶梯 |
| 图例切换 | 给 6、7 与中间行配置不同规则，依次执行全部 → 仅中间行 → 全部。第 2 格上下边中心不变，隐藏格无残留，过滤切换不重新上传 geometry 或 palette |
| 角点 | 穷举局部 2×2 的 16 种存在组合，加入对角相接、L/T/十字、单格孔洞和等距点。检查角点单次着色、无少画、无亮斑。反转批次顺序结果相同 |
| 分块 | 将第 2 格移到 tile 和 8192 实例分块边界，确认跨块对角 flags 双向正确。原 chunk 在屏外、仅外半带入屏时仍绘制和可拾取 |
| 填充与透明 | 双色半透明填充、零填充、零描边、两者全透明。相邻填充不串色，外半带下无本格填充，零宽和 LOD 抑制无外扩 |
| 精度与裁剪 | 20,000,000 量级坐标、0.001 小格、负索引、非整数 backing、DPR 上限、clip 恰好沿线与穿过格内。对比 CPU 与 GPU 的 owner |
| 运行时 | 快速改变宽度或过滤、取消 palette 任务、context lost/restore、dispose 后不再使用旧资源。验证选中态、过期 featureKey 和过滤清空 |

### 8.4 已进行的数值验证及局限

用独立 JavaScript 标量模型检查了第 5 节的归属规则。固定边长 32 CSS px，以交点为原点，分别用 `[-10,10]` 范围、步长 0.25 的 81×81 个位置，遍历 16 种有效格分布和 5 对 `(w,r)` 值。对每个点，参考值直接取全部有效矩形的方角描边覆盖率最大值，另一路按归属伪代码求和。

| 检查项 | 数值结果 |
| --- | ---: |
| 组合 | (0.5,1)、(1,1.5)、(4,2)、(8,1)、(12,0.25) |
| 检查总点次 | 524,880 |
| 含非零参考覆盖的点次 | 196,875 |
| 多个实例同时输出非零覆盖 | 0 |
| 与参考覆盖最大绝对差 | 0 |

附录给出复算脚本。该结果只验证局部矩形归属数学及对角比较符。尚未运行修改后的 WebGL Shader、浏览器像素验证和硬件性能测试。浮点插值、顶点栅格化、过滤掩码打包、裁剪和 GPU 开销仍须实测。

## 9. 性能约束与执行步骤

**优先保持普通网格单 Pass。** 复用每格 32 B 几何和 12 B palette，50 万非空格为 22,000,000 B 实例数据，不含 CPU 镜像、临时资源、画布和驱动开销。以每块 8192 个实例计算，全部可见时普通批次为 62 次绘制，高亮独立。外扩可能让视口边缘多保留少量 chunk，不应引入新的常规绘制 Pass。

估算外扩后的片元候选面积比为 `(1 + 2R/Sx) × (1 + 2R/Sy)`。边长 40 px、w=8、DPR=1 时约为 1.50 倍，归属 discard 只能减少实际写入，无法消除所有片元开销。先测量再决定是否对全邻接实例做快速路径。保留关闭描边时的低成本路径。禁止仅凭 draw call 数推断性能无回归。

按以下顺序实现并分别提交测试证据。

1. 在基线记录七格截图、各段中线及宽度，确认旧版新测失败。记录相同硬件、浏览器、DPR、数据和视口的性能基线。
2. 完成八邻接打包和 CPU 归属单测，保留负索引、跨 chunk、同规则、取消及 50 万数据测试。
3. 实现普通 Quad 外扩、统一着色、唯一归属。同步 frame、剔除、clip、高亮和拾取，按第 8 节逐条迁移旧预期。
4. 执行仓库已有命令，附上失败与阻塞项。浏览器验证同时跑描边专项与完整流程。
5. 在同机对比 palette 构建时间、平移缩放帧耗时 P50/P95、上传字节、可见批次及过滤切换。建议将同场景 P95 增幅超过 10% 作为定位触发线，检查片元过度绘制和坐标反算开销。该数值为建议预算。

在仓库根目录运行，依赖已按仓库要求安装。

```bash
pnpm exec vitest run packages/ol-extensions/test/grid-edges.test.ts packages/ol-extensions/test/grid-layout.test.ts
pnpm --filter @gis-kit/example-grid-webgl... build
pnpm --filter @gis-kit/example-grid-webgl verify --stroke-only
pnpm --filter @gis-kit/example-grid-webgl verify
pnpm --filter @gis-kit/example-grid-webgl benchmark --stroke-matrix
pnpm check
```

当前 `benchmark-runner.mjs` 的 `--stroke-matrix` 比较宽度 1、2，`--stroke-width` 仅接受 0、1、2。要测试宽线，请先同步扩展 runner 和浏览器侧参数约束或单独执行七格放大场景，并确认所测格子超过抑制阈值。软件 WebGL 可检验功能，硬件性能结论需同一 GPU 复测。

### 完成条件

- [ ] 七格的 10 个水平采样段和转置后的 10 个垂直采样段均满足宽度和中线阈值。
- [ ] 切换图例不移线，外露边和共享边一致，半透明交点不变深，填充不越界。
- [ ] 外半带可以命中正确格，跨 chunk、空洞、clip、透明、LOD、高亮行为符合约定。
- [ ] 保持 ABI、图层 API、几何复用与过滤免上传。通过 CPU、WebGL2 和整体集成验证。
- [ ] 提供修改前后的像素测量表、性能对照、设备信息及未通过项。不得用只测线宽替代中线回归。


## 附录 A　独立复算局部归属

将下面的 JavaScript 代码块保存为临时 `check-owner.mjs`，执行 `node check-owner.mjs`。坐标采用格轴 CSS px，不需要地图实例或 npm 依赖。迁入正式用例时，将 `owns` 替换为实际 CPU 实现，保留独立参考值。

```js
const size = 32
const modes = [[0.5, 1], [1, 1.5], [4, 2], [8, 1], [12, 0.25]]
const clamp = t => Math.min(1, Math.max(0, t))
const axis = t => t < 0 ? -1 : t >= size ? 1 : 0

function owns(a, b, has) {
  const dx = axis(a)
  const dy = axis(b)
  if (!dx && !dy) return true
  if (dx && dy) return !(has(dx, 0) || has(0, dy) || has(dx, dy))
  if (dx) {
    const x = Math.max(-a, a - size)
    return !has(dx, 0) &&
      !(has(dx, -1) && b < x) &&
      !(has(dx, 1) && size - b < x)
  }
  const y = Math.max(-b, b - size)
  return !has(0, dy) &&
    !(has(-1, dy) && a <= y) &&
    !(has(1, dy) && size - a <= y)
}

let checks = 0
let nonzero = 0
let maxError = 0
for (let mask = 0; mask < 16; mask++) {
  const on = (i, j) => i >= -1 && i <= 0 && j >= -1 && j <= 0 &&
    Boolean(mask & (1 << (i + 1 + 2 * (j + 1))))
  for (const [w, r] of modes) {
    const h = w / 2
    const s = Math.min(0.5 / r, size / 4)
    const band = d => clamp((h + s - d) / (2 * s)) -
      clamp((-h + s - d) / (2 * s))
    for (let x = -10; x <= 10; x += 0.25) {
      for (let y = -10; y <= 10; y += 0.25) {
        let reference = 0
        let sum = 0
        let writers = 0
        for (const [i, j] of [[-1,-1], [0,-1], [-1,0], [0,0]]) {
          if (!on(i, j)) continue
          const a = x - i * size
          const b = y - j * size
          const inBox = a >= 0 && a <= size && b >= 0 && b <= size
          const refD = inBox
            ? Math.min(a, b, size - a, size - b)
            : Math.max(0, -a, -b, a - size, b - size)
          reference = Math.max(reference, band(refD))
          const c = band(Math.abs(Math.min(a, b, size - a, size - b)))
          if (c > 0 && owns(a, b, (dx, dy) => on(i + dx, j + dy))) {
            sum += c
            writers++
          }
        }
        checks++
        if (reference > 0) nonzero++
        maxError = Math.max(maxError, Math.abs(sum - reference))
        if (writers > 1 || maxError > 1e-8) {
          throw Error(JSON.stringify({ mask, w, r, x, y, writers, sum, reference }))
        }
      }
    }
  }
}
console.log({ checks, nonzero, maxError })
```
