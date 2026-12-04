---
date: 2026-11-30
title: SectorWebGLLayer Chunk 重构方案补充评审
---

# SectorWebGLLayer Chunk 重构方案补充评审

> 本文对原 Chunk 重构方案的四项争议进行二次评审。结论以当前 GitHub
> `main`
> 分支源码及仓库性能报告为依据，重点确定第一阶段真正需要改什么、哪些复杂度应暂缓。

## 0. 评审范围与结论

本次检查的 `main` 分支 HEAD：

`d2497037c6954a802d75aa832a3b1bda4d13834f`

重点文件：

-   `packages/ol-extensions/src/sector/data/prepare.ts`
-   `packages/ol-extensions/src/sector/data/snapshot.ts`
-   `packages/ol-extensions/src/sector/geometry.ts`
-   `packages/ol-extensions/src/sector/batch.ts`
-   `packages/ol-extensions/src/sector/renderer.ts`
-   `packages/ol-extensions/src/sector/picking.ts`
-   `packages/ol-extensions/test/prepare.test.ts`
-   `packages/ol-extensions/test/picking.test.ts`
-   `examples/sector-webgl/src/benchmark/probe.ts`
-   `doc/sector-webgl-performance.md`

### 0.1 四项问题的最终判断

  ------------------------------------------------------------------------------------------------------------------------------------------------------
  编号              问题                           判断                                           最终决策
  ----------------- ------------------------------ ---------------------------------------------- ------------------------------------------------------
  1                 SpatialNode                    正确性风险成立；只在引入运行时空间树后出现     必须定义 `bounds` /
                    分区范围与真实几何范围混用                                                    `extent`；第一阶段可以不保留运行时树

  2                 instanceId、drawOrder、Page    正确性风险成立；当前实现依赖严格顺序不变量     必须明确全局实例索引契约，所有派生数组按最终布局重建
                    offset、拾取索引关系不清                                                      

  3                 GPU Page                       对"共享 VAO + 每 Chunk                         第一阶段不做 Page；后续优先评估共享 VBO + 每 Chunk
                    可能减少资源对象，却增加每帧   动态改属性偏移"的质疑成立                      固定偏移 VAO
                    GL 调用                                                                       

  4                 四叉树可见性查询是否必要       质疑成立；当前数据没有证明线性扫描是主要瓶颈   第一阶段保留线性 AABB 扫描，profiling 证明必要后再做
  ------------------------------------------------------------------------------------------------------------------------------------------------------

### 0.2 总体决策

**第一阶段只改 `prepare.ts` 的空间分块与最终实例布局，保留当前
`batch.ts`、`renderer.ts` 的基本绘制方式。**

暂时不做 GPU Buffer Page、共享 VAO 动态偏移、运行时四叉树查询或
Multi-Draw。先验证固定 20km 网格造成大量小 Chunk、进而产生过多远景 Draw
Call 的问题能否被解决。

------------------------------------------------------------------------

## 1. 当前实现基线：事实与推测要分开

### 1.1 `prepare.ts` 当前如何产生 Chunk

当前常量：

``` ts
const gridSize = 20_000;
const maxChunkInstances = 5_000;
```

当前流程：

1.  校验 GeoJSON 记录。
2.  按量化后的 `lon + lat + azimuth` 生成 `DirectionGroup`。
3.  每个组内按 frequency 聚合记录。
4.  将组放入固定 20km 网格。
5.  Grid 按 `x / y` 排序，组内按 `x / y / azimuth` 排序。
6.  按最多 5,000 个实例切分
    Chunk；现有逻辑不会在一个方向组的圈层中间切开。
7.  按顺序写入 Geometry、Color、Flatbush 和业务映射数组。
8.  `SectorChunk.start` 保存该 Chunk 的**全局 instanceId 起点**。

当前 `SectorChunk`：

``` ts
export interface SectorChunk {
  origin: readonly [number, number];
  extent: readonly [number, number, number, number];
  start: number;
  geometry: Float32Array;
  colors: Uint8Array;
}
```

`start` 不是 Page 内偏移，而是全局实例索引起点。

### 1.2 当前 Chunk.extent 已经是真实扇区范围

当前 `prepare.ts` 对每个实例调用：

``` ts
writeSectorExtent(instanceExtent, origin, geometry, base);
extendExtent(extent, instanceExtent);
index!.add(...instanceExtent);
```

`geometry.ts` 的 `writeSectorExtent()`
根据扇区中心、半径、方位角和半角计算实际扇区 AABB，并增加 Float32
局部坐标舍入误差 padding。

当前 Renderer 还使用：

``` ts
const padding = (this.paint.width / 2 + 2) * view.resolution;
```

用于描边半宽和额外抗锯齿余量。

因此，问题 1 不是当前 Chunk extent 已经错误，而是：**未来若引入
SpatialNode，不能把四叉树理论分区 bounds 当成真实几何 extent 使用。**

### 1.3 当前 Renderer 与 GPU 资源

当前 Renderer：

-   线性遍历 `batch.chunks`；
-   用 Chunk 的真实 `extent` 与视口 extent 做 AABB 相交；
-   再与 OpenLayers clip extent 做相交判断；
-   设置 `originPixel`，必要时设置 clip；
-   绑定该 Chunk 的 VAO；
-   执行一次 `drawArraysInstanced`；
-   用 Chunk 数组下标设置 `visibleChunks[i]`。

当前 `batch.ts` 每个 Chunk 创建：

-   1 个 VAO；
-   1 个 Geometry VBO；
-   1 个 Color VBO。

VAO 在创建阶段已绑定 Quad、Geometry 和 Color
属性。每帧绘制不需要重新调用 `bindBuffer()` 或 `vertexAttribPointer()`。

### 1.4 当前性能基线

仓库 `doc/sector-webgl-performance.md` 的 2026-11-28 数据：

  场景                    Chunk 总数   可见 Draw Call p95   CPU 提交 p95
  --------------------- ------------ -------------------- --------------
  20 万稀疏远景               20,601               20,601         71.8ms
  50 万稀疏远景               20,644               20,644         71.3ms
  20 万稀疏中景               20,601                    6          1.3ms
  50 万稀疏中景               20,644                    6          1.4ms
  50 万密集中景               18,845                   95          1.4ms
  50 万密集近景 DPR 1         18,845                   52          2.9ms
  50 万密集近景 DPR 2         18,845                   52          2.7ms

50 万稀疏远景需要提交 20,644 个 Draw Call，CPU 提交 p95 约
71.3ms。密集近景则在 DPR 2 下 GPU p95 达到 82.62ms，而 CPU 提交只有约
2.7ms。

这说明至少有两类不同瓶颈：

1.  稀疏远景：Chunk 太多，Draw Call 提交压力大。
2.  密集近景高 DPR：GPU 片元、混合或相关 GPU 工作压力大。

本次 Chunk 重构主要解决第一类问题，不能声称它会同时解决第二类 GPU 瓶颈。

------------------------------------------------------------------------

## 2. 问题一：SpatialNode.bounds 与真实扇区 extent

### 2.1 风险判断

该问题成立，属于正确性问题。

四叉树的 `bounds`
表示理论分区区域。方向组按中心点归属某个象限，但扇区有半径，真实几何可以跨越象限边界。

例如扇区中心位于 A，扇区末端伸入 B。如果视口只覆盖 B，而查询使用 A
的理论分区边界：

``` ts
if (!intersectsViewport(node.bounds, viewport)) {
  return;
}
```

A 会被整棵跳过，扇区在 B 内的部分就会漏绘。

**空间数据归属位置，不等于空间几何实际覆盖范围。**

### 2.2 正确的数据契约

如果保留运行时 SpatialNode，必须拆分两个字段：

``` ts
interface SpatialNode {
  /** 四叉树理论分区范围：用于分区和构建 */
  bounds: Extent;

  /** 子树内所有真实扇区 AABB 的并集：用于视口剪枝 */
  extent: Extent;

  children?: readonly SpatialNode[];
  chunkIndices?: readonly number[];
}
```

  字段       语义                             允许超出 bounds 吗
  ---------- -------------------------------- --------------------
  `bounds`   方向组中心点的空间归属范围       不适用
  `extent`   子树内所有实际扇区包围盒的并集   **允许**

叶子节点：

``` ts
leaf.extent = unionAll(
  leaf.chunkIndices.map(index => chunks[index].extent)
);
```

父节点：

``` ts
parent.extent = unionAll(
  parent.children.map(child => child.extent)
);
```

必须满足：

``` text
Chunk.extent
  ⊆ 叶子 SpatialNode.extent
  ⊆ 每一级祖先 SpatialNode.extent
```

`SpatialNode.extent` 可以超出 `SpatialNode.bounds`，不能裁剪回 bounds。

### 2.3 查询只能使用 extent

正确：

``` ts
if (!intersectsViewport(node.extent, viewport, padding)) {
  return;
}
```

错误：

``` ts
if (!intersectsViewport(node.bounds, viewport, padding)) {
  return;
}
```

保留当前 Renderer 的 padding：

``` ts
const padding =
  (paint.width / 2 + 2) * view.resolution;
```

不要用全局最大半径 padding 代替真实
extent。一个极大半径会扩大所有节点，增加节点重叠并削弱裁剪效果。

### 2.4 第一阶段更简单的选择：不保留运行时树

第一阶段可以只在 Worker 的 `prepare.ts` 内部做递归空间分区：

``` text
DirectionGroups
    |
    v
按 bounds 递归分区
    |
    v
生成叶子 RenderChunks
    |
    v
丢弃临时递归节点
    |
    v
Snapshot 只保存 chunks[]
```

这样 `bounds` 只用于构建期分区，每个 Chunk 的 `extent` 继续由现有
`writeSectorExtent()` 计算。Renderer 仍然线性遍历 Chunk，不需要引入父子
extent 的维护和运行时树查询。

**结论：bounds / extent
分离是未来空间树的强制契约；第一阶段可以只做构建期递归分区，不实现运行时树。**

### 2.5 必须增加的测试

-   [ ] 扇区中心在 A、实际几何跨入 B，视口只覆盖 B：必须绘制。
-   [ ] 扇区中心在视口外，但真实扇区 AABB 与视口相交：必须绘制。
-   [ ] 父节点 extent 包含全部子节点 extent。
-   [ ] 子节点 extent 可以超出子节点 bounds。
-   [ ] 描边和 AA padding 不丢失。
-   [ ] 完全不相交的 Chunk 仍然正确裁剪。

------------------------------------------------------------------------

## 3. 问题二：instanceId、drawOrder 与拾取索引

### 3.1 风险判断

该问题成立，是本次重构最重要的索引正确性约束。

当前 `picking.ts`：

``` ts
candidates.sort((left, right) => right - left);
```

注释明确说明 Flatbush 插入索引也是普通 GPU 绘制顺序。因此：

``` text
instanceId 越大
    =
越晚绘制
    =
重叠时越优先被 topmost 拾取
```

### 3.2 当前实现的完整关系

当前 `prepare.ts` 用全局 `instance` 变量依次生成实例：

-   `frequency[instance]`
-   `azimuth[instance]`
-   `ringIndex[instance]`
-   `representativeRow[instance]`
-   `recordOffsets[instance]`
-   `recordInstances[row] = instance`
-   `Flatbush.add(...)`

每个 Chunk 创建时保存：

``` ts
const firstInstance = instance;
```

完成后：

``` ts
chunks.push({
  origin,
  extent,
  start: firstInstance,
  geometry,
  colors
});
```

所以 `SectorChunk.start` 是全局 instanceId 起点。

`locateSector()` 按 `chunks[].start` 二分查找 Chunk，再计算：

``` ts
localIndex = instanceId - chunk.start;
```

Renderer 使用 `visibleChunks[i]`；Picker 使用 `locateSector()` 返回的
`chunkIndex` 访问同一个数组。`highlightForRecord()` 则通过
`recordInstances[row]` 找回全局 instanceId，再定位 Chunk 和 localIndex。

### 3.3 必须明确的最终不变量

**规则 A：Chunk 数组顺序就是实际绘制顺序。**

``` ts
snapshot.chunks[0] // 最先绘制
snapshot.chunks[1]
snapshot.chunks[2] // 最后绘制
```

第一阶段不必额外维护重复的 `drawOrder` 字段；数组位置即可表达绘制顺序。

**规则 B：instanceId 严格按最终绘制顺序递增。**

``` ts
instanceId = chunk.start + localIndex;
```

所有 Chunk 的实例区间必须连续、不重叠，并按 chunks
数组顺序递增，完整覆盖 `[0, totalInstances)`。

**规则 C：Chunk 索引是当前 Snapshot 内的稳定索引。**

`chunkIndex` 可由 `snapshot.chunks` 数组位置表达。它只保证在当前
Snapshot / Batch 生命周期内稳定，不承诺跨 Snapshot
更新后仍代表同一个空间块。

`visibleChunks[chunkIndex]` 必须与当前 Snapshot 的 Chunk
数组对齐。不能把空间查询结果数组的位置当作 chunkIndex。

**规则 D：业务映射全部以全局 instanceId 为索引。**

以下数组不能改成 Page 内局部索引：

``` ts
frequency
azimuth
ringIndex
representativeRow
recordOffsets
recordRows
recordInstances
```

Flatbush 返回的 index 也必须继续是全局 instanceId。

### 3.4 自适应分块后必须两阶段生成

不能在空间分区尚未确定时就最终分配 instanceId。

建议：

``` text
生成 DirectionGroup
    |
    v
分配到空间叶子
    |
    v
确定最终 Chunk 顺序
    |
    v
按最终 Chunk 顺序分配全局 instanceId
    |
    +--> geometry / colors
    +--> frequency / azimuth / ringIndex
    +--> representativeRow
    +--> recordOffsets / recordRows
    +--> recordInstances
    +--> Flatbush
```

所有数据必须基于同一个最终布局生成。

### 3.5 不能把"确定性排序"等同于"保留旧版绘制顺序"

当前旧版排序大致是：

``` text
grid.x
  -> grid.y
      -> group.x
          -> group.y
              -> group.azimuth
                  -> ring: 外圈 -> 内圈
```

新的四叉树 DFS 即使每次顺序相同，也可能不同于旧版。

扇区使用透明混合，重叠扇区的先后绘制会影响最终颜色；`topmost`
的命中结果也会随之变化。

因此必须明确：

-   如果要求旧版视觉层叠一致，就要保留旧版全局方向组排序语义，并保证一个
    Chunk 不会把全局顺序中交错的组错误合并成一个连续绘制批次。
-   如果允许新的空间顺序，必须将其视为明确的渲染顺序变更，通过跨 Chunk
    重叠黄金样例验证并接受结果变化。

只写"保持确定性顺序"是不够的。

### 3.6 如果未来引入 Page，分离逻辑索引与物理偏移

第一阶段继续使用 `SectorChunk.start` 表示全局 instanceId 起点。

未来如果引入 Page，再增加：

``` ts
interface ChunkGpuLocation {
  /** 全局逻辑实例起点，供 picking / highlight 使用 */
  globalInstanceStart: number;

  /** Page 内物理实例偏移，供 GPU Buffer 读取 */
  pageInstanceStart: number;

  pageId: number;
}
```

两者绝不能混用：

``` ts
const instanceId =
  chunk.globalInstanceStart + localIndex;

const gpuOffset =
  chunk.pageInstanceStart + localIndex;
```

Page 的物理打包不能重排逻辑 Chunk 或改变 drawOrder。

### 3.7 必须增加的测试

-   [ ] 所有 Chunk.start 严格递增。
-   [ ] Chunk 实例区间连续且不重叠。
-   [ ] `locateSector()` 对每个合法 instanceId 返回正确 Chunk 和
    localIndex。
-   [ ] 重叠扇区按实际绘制逆序返回。
-   [ ] 跨 Chunk 重叠时 topmost 正确。
-   [ ] `visibleChunks` 使用 Chunk 索引，不依赖查询结果排列。
-   [ ] `recordInstances[row]` 能定位正确实例。
-   [ ] 跨 Chunk 高亮正确。
-   [ ] 同频点合并记录的代表记录正确。
-   [ ] recolor 后 `representativeRow` 与全局实例仍然对应。
-   [ ] 过滤重建后所有映射与新 Snapshot 一致。

**结论：保留全局 instanceId 与 Chunk 数组顺序的关系。Page offset
只能是未来增加的物理地址，不能侵入业务索引。**

------------------------------------------------------------------------

## 4. 问题三：GPU Buffer Page 的收益是否值得

### 4.1 风险判断

对"共享 Page VAO + 每 Chunk 动态修改属性偏移"的质疑成立，但需要区分两种
Page 设计。

当前每 Chunk 绘制：

``` ts
gl.uniform2f(...);

if (clip) {
  gl.uniform4f(...);
}

gl.bindVertexArray(chunk.vao);

gl.drawArraysInstanced(...);
```

因此每 Chunk 热路径约为：

-   无 clip：3 次 API 调用；
-   有 clip：4 次 API 调用。

全局 Uniform 不应重复计入每个 Chunk。

### 4.2 方案 A：共享 Page VAO，每 Chunk 动态改属性偏移

该方案每 Chunk 需要：

  操作                      次数
  --------------------- --------
  bindVertexArray              1
  bindBuffer                   2
  vertexAttribPointer          5
  uniform                   1～2
  drawArraysInstanced          1
  合计                    10～11

相比当前 3～4 次，增加约 6～7 次调用。

`vertexAttribPointer()` 会修改 VAO 中的属性状态，并记录当前
`ARRAY_BUFFER` 与 offset。它不是简单的临时变量赋值。

**该方案把资源对象优化的成本转移到了每帧渲染热路径，不应作为默认实现。**

### 4.3 方案 B：共享 VBO Page，但每 Chunk 保留 VAO

更合理的折中：

``` text
Page 0
  Geometry VBO
  Color VBO
      |
      +--> Chunk A VAO（固定 offset）
      +--> Chunk B VAO（固定 offset）
      +--> Chunk C VAO（固定 offset）
```

创建 VAO 时：

1.  绑定 Page Geometry VBO；
2.  设置该 Chunk 的固定 Geometry byte offset；
3.  绑定 Page Color VBO；
4.  设置该 Chunk 的固定 Color byte offset；
5.  完成 VAO。

`vertexAttribPointer()` 的 Buffer 和 offset 状态会被 VAO
记录，所以每帧仍然只需：

``` ts
gl.uniform2f(...);
gl.bindVertexArray(chunk.vao);
gl.drawArraysInstanced(...);
```

  指标                                  当前实现   共享 VBO + Chunk VAO
  ------------------------------ --------------- ----------------------
  Geometry VBO                     每 Chunk 一个           每 Page 一个
  Color VBO                        每 Chunk 一个           每 Page 一个
  VAO                              每 Chunk 一个          每 Chunk 一个
  每帧动态 vertexAttribPointer                 0                      0
  每 Chunk Draw Call                           1                      1

该方案减少 VBO 对象，不减少 VAO 和 Draw Call；同时增加 Page
分配、颜色更新、双缓冲、Context 恢复和资源回滚复杂度。

### 4.4 当前数据是否支持立即引入 Page？

不支持。

若自适应分块后 Chunk 确实降到 100～1,600：

-   VAO：100～1,600；
-   实例 VBO：200～3,200；
-   Draw Call：仍取决于可见 Chunk 数量。

这些对象数量是否可接受，应通过初始化、销毁、Context 恢复、recolor
和资源账本实测，而不是仅凭"对象看起来多"就引入 Page。

### 4.5 1,600 Chunk 的 5～6ms 是估算，不是实测

可从旧版稀疏远景 CPU 提交时间粗略外推：

``` text
71.3ms / 20,644 chunks × 1,600 chunks
≈ 5.5ms
```

该估算可用于预算判断，但不是 1,600 Chunk
的实测结果。实际成本还受驱动、浏览器、Uniform、clip、底图、GPU/CPU
同步和视口可见比例影响。

### 4.6 Benchmark 需要补充观测能力

当前 `examples/sector-webgl/src/benchmark/probe.ts` 统计：

-   createBuffer / deleteBuffer；
-   bufferData / bufferSubData；
-   createVertexArray / deleteVertexArray；
-   drawArraysInstanced；
-   上传字节数和 Buffer 账本。

但没有完整统计：

-   bindBuffer；
-   bindVertexArray；
-   vertexAttribPointer；
-   uniform2f / uniform4f 等。

因此现有报告不能直接证明 Page 动态偏移方案的 GL API 调用成本。若后续比较
Page，应先增加这些调用计数，并同步记录 CPU 提交
P95。调用数量是诊断指标，不等同于实际耗时。

### 4.7 Page 的最终决策

**第一阶段完全不做 GPU Page。**

只有在 Chunk 重构后仍出现以下情况，才评估：

-   Chunk 数仍大于 5,000；
-   VAO/VBO 创建或销毁明显影响初始化；
-   Context 恢复成为瓶颈；
-   recolor 创建大量临时 Color VBO 的成本明显；
-   Buffer 对象数量造成实际驱动或内存压力。

如需引入，优先 A/B 测试"共享 VBO + 每 Chunk VAO
固定偏移"，不优先使用"共享 VAO + 每 Chunk 动态属性偏移"。

### 4.8 真正减少 Draw Call 的方向

Page 本身不减少 Draw Call。

真正减少 Draw Call 主要依赖：

1.  在不破坏精度、裁剪和层叠顺序的前提下，适当增大 Chunk；
2.  一个 Draw Call 覆盖更多实例；
3.  后续评估更大粒度 RenderBatch 或 Multi-Draw。

Multi-Draw 不是直接替代品：当前不同 Chunk 有不同 `originPixel` / clip
Uniform，单次多绘制不能简单地为每个子绘制分别更新普通
Uniform。若要使用，需要进一步改变实例数据布局或按相同状态分组。

**结论：Page 是 GPU 资源管理优化，不是 Draw Call 优化。第一阶段不做。**

------------------------------------------------------------------------

## 5. 问题四：运行时四叉树可见性查询是否必要

### 5.1 风险判断

质疑成立。

当前 Renderer 线性遍历：

``` ts
for (let i = 0; i < batch.chunks.length; i++) {
  const chunk = batch.chunks[i];

  if (!intersectsViewport(chunk.extent, view.extent, padding)) {
    continue;
  }

  draw(chunk);
  visibleChunks[i] = 1;
}
```

单次 AABB 检查主要是几次数值比较。Chunk 数量降到 100～1,600
后，线性扫描很可能已经足够便宜。

### 5.2 性能数据说明了什么

50 万稀疏数据：

  指标                 远景     中景
  ---------------- -------- --------
  Chunk 总数         20,644   20,644
  可见 Draw Call     20,644        6
  CPU 提交 p95       71.3ms    1.4ms

远景所有 Chunk 都可见，即使四叉树快速找到它们，也无法减少 Draw Call。

中景只有 6 个 Chunk 可见，线性扫描 20,644 个 Chunk 后 CPU 提交 p95 仍约
1.4ms。这说明当前主要矛盾不是扫描，而是远景大量可见小批次的提交成本。

### 5.3 关于 0.02～0.05ms / 0.2ms 的扫描数据

如果独立 micro-benchmark 已测得：

    Chunk 数   线性 AABB 扫描
  ---------- ----------------
       1,600     0.02～0.05ms
      20,644         约 0.2ms

该结果进一步支持暂缓运行时四叉树。

但当前仓库 `doc/sector-webgl-performance.md` 没有把纯 AABB
扫描单独计时。报告中的 `renderSync()` 包含地图渲染、线性扫描、Uniform
更新和 Draw Call 提交，不能把整个数值当作纯扫描耗时。

因此上述扫描数据应标注为独立测量；如果没有可复现脚本，仍属于待验证数据。

即使按 20,644 次扫描 0.2ms 计算，它相对于远景约 71.3ms 的 CPU
提交时间也只占很小比例。

### 5.4 运行时四叉树的额外成本

-   Worker 构建节点；
-   计算和维护子树真实 extent；
-   保存父子引用；
-   每帧递归查询；
-   查询结果映射回 Chunk 索引；
-   保持 drawOrder；
-   处理跨节点扇区；
-   增加测试与更新复杂度。

远景全量可见时，四叉树最终仍要返回全部 Chunk。

不能仅因为四叉树是经典空间索引，就默认它比线性扫描更快。

### 5.5 第一阶段保留线性扫描

第一阶段继续使用当前 AABB 线性扫描，不引入运行时 SpatialNode。

如果未来需要运行时树，必须同时遵守：

-   第 2 节的 `bounds` / `extent` 契约；
-   第 3 节的 `chunkIndex` / drawOrder 契约。

### 5.6 低风险的小优化

当前 Renderer 每帧创建：

``` ts
const visibleChunks = new Uint8Array(batch.chunks.length);
```

可以考虑复用同一个数组并在每帧开始时：

``` ts
visibleChunks.fill(0);
```

但必须确认 Picker 只使用最新
DrawnFrame，旧帧不会被异步持有后再读取。该优化不是主要瓶颈，也不能替代
Draw Call 优化。

**结论：第一阶段保留线性 AABB 扫描；运行时四叉树设为条件项。**

------------------------------------------------------------------------

## 6. 四项问题合并后的第一阶段架构

``` text
Worker / prepare.ts
    |
    v
DirectionGroup
    |
    | 方向组是不可拆分单元
    v
Adaptive Spatial Partition
    |
    | bounds 只用于构建期分区
    | 第一阶段不保留运行时树
    v
Final Ordered Chunks
    |
    | Chunk 数组顺序 = 实际绘制顺序
    | Chunk.start = 全局 instanceId 起点
    | Chunk.extent = 真实扇区 AABB 并集
    v
Snapshot TypedArrays + Flatbush
    |
    | 全部基于同一最终实例布局
    v
Current GPU Batch
    |
    | 每 Chunk 独立 VAO / Geometry VBO / Color VBO
    v
Current Renderer
    |
    | 线性 AABB 扫描
    | visibleChunks[chunkIndex]
    | 每个可见 Chunk 一次 Instanced Draw
    v
Current Picking / Highlight
    |
    | instanceId 降序
    | locateSector 使用 Chunk.start
    | recordInstances 使用全局 instanceId
```

第一阶段不必新增 `globalInstanceStart` 字段来替代当前
`start`。只需明确当前 `start` 的全局语义。如果未来 Page
引入，再增加独立的 `pageId / pageInstanceStart`。

------------------------------------------------------------------------

## 7. 实施优先级与退出条件

### Phase 0：建立基线

-   [ ] 固定 20 万 / 50 万稀疏和密集数据集。
-   [ ] 记录 DirectionGroup、实例、Chunk 数量。
-   [ ] 记录每 Chunk 实例数 p50 / p95 / max。
-   [ ] 记录远景、中景、近景 Draw Call。
-   [ ] 记录 CPU 提交 P95、GPU P95。
-   [ ] 记录 VAO/VBO 数量、初始化、Context 恢复和 recolor 时间。
-   [ ] 明确旧版跨 Chunk 透明层叠顺序是否必须完全保留。

退出条件：基线可重复，设备、浏览器、数据和视口固定。

### Phase 1：只改自适应分块与正确性契约

-   [ ] 固定 20km 网格改为自适应空间分区。
-   [ ] DirectionGroup 作为不可拆分单元。
-   [ ] 保留实例数量上限和 Float32 局部坐标精度约束。
-   [ ] Chunk.extent 继续计算真实扇区 AABB 并集。
-   [ ] 如果构建时使用 SpatialNode，区分 bounds 和
    extent；优先不保存运行时树。
-   [ ] 最终 Chunk 数组顺序明确为 drawOrder。
-   [ ] Chunk.start 保留全局 instanceId 起点语义。
-   [ ] 按最终布局重建 TypedArray、Flatbush 和业务映射。
-   [ ] 暂时不改 GPU Batch 和 Renderer 资源组织。

退出条件：

-   所有正确性测试通过；
-   无漏绘、重复绘制；
-   Topmost、all、highlight、recolor 正确；
-   50 万稀疏数据 Chunk / Draw Call 数量明显下降；
-   中近景性能不能因 Chunk 变大而明显回退。

### Phase 2：条件评估 GPU Page

仅当 Phase 1 后仍存在资源创建、恢复、更新或内存瓶颈时启动。

优先比较：

-   当前每 Chunk 独立 VAO/VBO；
-   共享 VBO Page + 每 Chunk VAO 固定偏移。

不默认实现共享 VAO + 每帧动态属性偏移。

退出条件：实测证明 Page 降低总成本，且不增加每帧 CPU 提交耗时。

### Phase 3：条件评估运行时空间树

仅当线性 AABB 扫描成为可测瓶颈时启动。

建议触发条件：

-   Chunk 数仍大于 5,000；
-   目标设备上的独立扫描 CPU profile 稳定超过 0.5～1ms；
-   视口可见比例低；
-   树查询实测能显著降低 CPU P95。

以上是工程决策建议，不是浏览器通用阈值。

------------------------------------------------------------------------

## 8. 给 Codex 的补充执行指令

请基于当前 `packages/ol-extensions/src/sector`
实现，按以下要求调整原重构方案：

1.  第一阶段只改数据准备与 Chunk 组织，保留当前每 Chunk VAO/VBO 和线性
    Renderer。
2.  DirectionGroup 必须作为不可拆分单元。
3.  构建期空间分区使用 `bounds`；每个 Chunk 的 `extent` 必须来自真实扇区
    AABB 并集。
4.  第一阶段不要引入运行时 SpatialNode
    树；如确有必要保留，必须增加子树真实 `extent` 并自底向上合并。
5.  `SectorChunk.start` 继续表示全局 instanceId 起点，不能改成 Page
    offset。
6.  `snapshot.chunks` 数组顺序就是实际绘制顺序；instanceId
    必须按最终绘制顺序递增。
7.  `recordInstances`、`recordOffsets`、`recordRows`、`representativeRow`、`frequency`、`azimuth`、`ringIndex`
    和 Flatbush 必须基于同一最终布局重建。
8.  `visibleChunks` 按当前 Snapshot 的 Chunk
    数组索引维护，不能使用空间查询结果数组位置。
9.  验证新空间顺序是否改变旧版透明混合结果；"确定性"不等于"与旧版一致"。
10. 第一阶段不实现 GPU Page，不实现共享 VAO 动态偏移。
11. 第一阶段不实现运行时四叉树可见性查询，保留线性 AABB 扫描。
12. 完成后提供 20 万 / 50 万稀疏和密集数据的对照报告。
13. 只有性能数据证明 VAO/VBO 管理或线性扫描仍是瓶颈时，才提出后续改造。
14. 不允许通过丢弃有效实例、截断拾取候选或改变业务语义获得表面性能提升。

必须新增测试：

-   跨理论分区边界的扇区不漏绘；
-   Chunk.extent 包含真实扇区 AABB；
-   Chunk.start 全局连续且有序；
-   locateSector 对每个 instanceId 定位正确；
-   Topmost 与实际绘制逆序一致；
-   跨 Chunk 重叠和 visibleChunks 索引正确；
-   recordInstances 高亮正确；
-   recolor 后 representativeRow 正确；
-   如果未来引入 Page，再增加跨 Page 边界高亮和物理偏移映射测试。

------------------------------------------------------------------------

## 9. 最终专业结论

这四项问题不是要推翻自适应分块，而是要把方案收敛到真正有收益、容易验证的部分。

**必须修正：**

1.  空间分区 bounds 与真实几何 extent 的语义。
2.  全局 instanceId、Chunk 顺序、绘制顺序和业务映射的统一契约。

**暂时不做：**

3.  GPU Buffer Page，尤其是每帧动态 `vertexAttribPointer` 的共享 VAO
    方案。
4.  运行时四叉树可见性查询。

**第一阶段真正要解决的主要性能问题：**

固定 20km 网格产生大量稀疏 Chunk，导致远景需要提交两万多个 Draw Call。

先通过自适应分块降低 Chunk 数量，继续使用当前简单的每 Chunk VAO/VBO
绘制路径。之后再根据真实浏览器数据决定是否优化 GPU 资源管理和空间查询。

这条路线改动范围可控、正确性容易验证、性能收益可以归因，也不会为了减少
GPU 对象而提前增加渲染热路径成本。

------------------------------------------------------------------------

## 10. 参考源码与报告

-   [prepare.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/data/prepare.ts)
-   [snapshot.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/data/snapshot.ts)
-   [geometry.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/geometry.ts)
-   [batch.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/batch.ts)
-   [renderer.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/renderer.ts)
-   [picking.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/picking.ts)
-   [prepare.test.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/test/prepare.test.ts)
-   [picking.test.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/test/picking.test.ts)
-   [benchmark
    probe](https://github.com/flyFishHy/create-gis-app/blob/main/examples/sector-webgl/src/benchmark/probe.ts)
-   [性能测试报告](https://github.com/flyFishHy/create-gis-app/blob/main/doc/sector-webgl-performance.md)
-   [原始设计文档](https://github.com/flyFishHy/create-gis-app/blob/main/doc/sector-webgl-layer-design.md)

> 本文基于指定 GitHub main
> 分支源码和仓库性能报告进行静态设计评审；本次没有重新运行项目或浏览器/GPU
> benchmark。新增阈值和性能目标均为建议，最终以相同设备、相同数据和相同视口下的实测为准。
