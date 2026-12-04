---
date: 2026-11-30
subtitle: 自适应空间分块、GPU Buffer Page 与视口裁剪
title: SectorWebGLLayer Chunk 重构方案
---

# SectorWebGLLayer Chunk 重构方案

> 目标：解决当前 `SectorWebGLLayer` 在 20 万～50
> 万扇区数据下，固定空间网格导致 Chunk 数量过多、Draw Call 过多、VAO/VBO
> 资源数量过多，以及每帧遍历全部 Chunk 的问题。
>
> 本文是针对当前 `create-gis-app` 仓库 `packages/ol-extensions`
> 的工程改造方案。第一阶段只调整 Chunk / Batch / Renderer
> 内部实现，不改变 `SectorWebGLLayer` 的业务语义和公开 API。

## 1. 结论与改造边界

建议采用：

1.  **自适应空间分块**：以方向组（DirectionGroup）为最小不可拆分单元，使用稀疏四叉树对空间数据分区。数据密集时递归细分，数据稀疏时保留较大的叶子区域。
2.  **RenderChunk 作为绘制单元**：每个叶子区域生成一个或多个
    RenderChunk。一个 RenderChunk 对应一次
    `drawArraysInstanced`，并拥有自己的局部坐标原点和真实扇区 extent。
3.  **GPU Buffer Page 作为资源分配单元**：多个 RenderChunk
    的实例数据连续存放在同一个 Page 的 Geometry VBO / Color VBO 中，共享
    Page VAO。RenderChunk 通过 `instanceStart` / `instanceCount`
    定位自己的数据区间。
4.  **四叉树负责可见性查询**：地图视图变化时只查询可见叶子，不再每帧线性遍历全部
    Chunk。
5.  **保持方向组原子性和确定性绘制顺序**：一个方向组的全部圈层必须进入同一个
    RenderChunk；圈层仍按外圈、中圈、内圈的顺序写入实例数组。

需要特别明确：

-   **自适应空间分块是减少 Draw Call 的主要手段。**
-   **GPU Buffer Page 主要减少 VAO/VBO
    数量和资源管理成本，本身不会自动减少 Draw Call。**
-   在第一版中，一个可见 RenderChunk 仍然对应一次 Draw Call。不要把"共享
    VAO/VBO"误认为"多个 Chunk 自动合并成一次 Draw Call"。
-   如果第一版完成后仍需要进一步降低 Draw Call，再单独评估更粗粒度的
    RenderBatch、每实例原点属性或
    `WEBGL_multi_draw`，不要把这些复杂度提前塞进本次改造。

### 1.1 本次范围

**包含：**

-   `data/prepare.ts`：方向组构建、空间分区、RenderChunk 生成。
-   `data/snapshot.ts`、`types.ts`：Snapshot 内部数据结构调整。
-   `batch.ts`：GPU Page、共享 VAO/VBO、实例偏移绑定。
-   `renderer.ts`：四叉树可见性查询、按 Chunk 偏移绘制。
-   对应单元测试、浏览器集成测试和性能指标。

**不包含：**

-   不改变扇区几何定义、频点排序和圈层业务规则。
-   不改变 `SectorWebGLLayer` 的公开 API。
-   不删除超出 `maxRings` 的业务记录处理规则。
-   不引入 WebGPU、GPU Indirect Rendering 或强制依赖扩展。
-   不在本次解决 Quad/Fan、DPR、LOD、FeaturePicker
    虚拟列表等其他性能问题。
-   不因性能压力而截断拾取结果或丢弃可见业务数据。

------------------------------------------------------------------------

## 2. 当前实现与问题定位

当前代码的关键逻辑如下：

### 2.1 固定网格分块

`packages/ol-extensions/src/sector/data/prepare.ts` 当前使用：

``` ts
const gridSize = 20_000;
const maxChunkInstances = 5_000;
```

处理过程大致是：

1.  根据经纬度和方位角将业务记录合并成 DirectionGroup。
2.  将 DirectionGroup 放入固定 20km 网格。
3.  对每个网格中的方向组排序。
4.  按最多 5,000 个实例切分 Chunk。
5.  为每个 Chunk 单独创建 `geometry`、`colors` TypedArray。

固定网格的问题是：空间块数量主要由覆盖范围和网格尺寸决定，与实际数据密度不匹配。全国范围内大量稀疏网格会产生很多只有少量实例的
Chunk。

仓库现有性能报告中，50 万稀疏数据约产生 20,644 个
Chunk。该值应作为本次改造的对比基线，而不是作为新方案的目标值。

### 2.2 每个 Chunk 独立创建 GPU 资源

`packages/ol-extensions/src/sector/batch.ts` 当前对每个 Chunk 创建：

-   1 个 VAO；
-   1 个 Geometry VBO；
-   1 个 Color VBO。

因此 20,644 个 Chunk 会带来数量级相同的 VAO，以及约两倍数量的实例 VBO。

这会增加 GPU 对象创建、状态管理、资源销毁和初始化提交成本。

### 2.3 Renderer 每帧遍历全部 Chunk

`packages/ol-extensions/src/sector/renderer.ts` 当前逐个检查
`batch.chunks`：

``` ts
for (let i = 0; i < batch.chunks.length; i++) {
  const chunk = batch.chunks[i];

  if (!intersectsViewport(chunk.extent, view.extent, padding)) {
    continue;
  }

  draw(chunk);
}
```

即使视口只覆盖很小区域，也需要遍历所有 Chunk 才能找到可见项。

### 2.4 当前基线

  项目                     当前基线 / 实现
  ------------------------ -------------------------------------
  固定网格                 20km
  单 Chunk 实例上限        5,000
  50 万稀疏数据 Chunk 数   性能报告约 20,644
  GPU 资源                 每 Chunk 一个 VAO、两个实例 VBO
  可见性判断               每帧线性遍历 Chunk
  Draw Call                每个可见 Chunk 一次 Instanced Draw
  视图变化                 当前设计目标为不重传稳定数据 Buffer

参考源码：

-   `packages/ol-extensions/src/sector/data/prepare.ts`
-   `packages/ol-extensions/src/sector/data/snapshot.ts`
-   `packages/ol-extensions/src/sector/batch.ts`
-   `packages/ol-extensions/src/sector/renderer.ts`
-   `packages/ol-extensions/src/sector/types.ts`
-   `doc/sector-webgl-performance.md`
-   `doc/sector-webgl-layer-design.md`

------------------------------------------------------------------------

## 3. 目标架构

改造后建议拆分为四个职责：

``` text
Sector Snapshot
  |
  | 原始记录、实例映射、拾取索引
  v
Direction Groups
  |
  | 同坐标 + 同方位角
  | 每组包含 1～maxRings 个圈层
  v
Adaptive Spatial Tree
  |
  | 只负责空间层级与可见性查询
  v
Render Chunks
  |
  | 一个 Chunk 是一个绘制单元
  | 有自己的 origin / extent / instance range
  v
GPU Buffer Pages
  |
  | 多个 Chunk 共享 Page 的 VAO / Geometry VBO / Color VBO
  | 每个 Chunk 通过偏移定位实例
  v
Sector Renderer
  |
  | 查询可见 Chunk
  | 按稳定顺序提交 Instanced Draw
```

### 3.1 三种对象不能混为一谈

  对象              职责                                     是否拥有 GPU 资源
  ----------------- ---------------------------------------- -------------------
  `SpatialNode`     空间树节点、包围盒、子节点               否
  `RenderChunk`     绘制单元、局部原点、实例范围、绘制顺序   否
  `GpuBufferPage`   连续实例存储、VAO/VBO 管理               是

空间节点不应创建 VAO/VBO。GPU Page 也不应该承担空间树查询职责。

### 3.2 建议内部类型

以下是设计参考，命名可以与当前项目风格统一。

``` ts
interface SpatialNode {
  /** 节点空间范围，使用当前 Snapshot 的投影坐标系 */
  extent: Extent;

  /** 该子树覆盖的方向组数量 / 实例数量统计 */
  groupCount: number;
  instanceCount: number;

  /** 仅非叶子节点存在 */
  children?: readonly SpatialNode[];

  /** 叶子节点关联的 RenderChunk ID */
  chunkIds?: readonly number[];
}

interface RenderChunk {
  id: number;

  /** 该 Chunk 的局部坐标原点 */
  origin: readonly [number, number];

  /** 所有实际扇区包围盒的并集，不是单纯的四叉树节点边界 */
  extent: Extent;

  /** 所属 GPU Page */
  pageId: number;

  /** 在 Page 内的实例起始位置 */
  instanceStart: number;

  /** 实例数量 */
  instanceCount: number;

  /** 用于稳定排序的顺序键 */
  drawOrder: number;
}

interface GpuBufferPage {
  id: number;

  vao: WebGLVertexArrayObject;
  geometryBuffer: WebGLBuffer;
  colorBuffer: WebGLBuffer;

  capacity: number;
  instanceCount: number;
}

interface SectorRenderLayout {
  spatialRoot: SpatialNode;
  chunks: readonly RenderChunk[];
  pages: readonly GpuBufferPage[];
}
```

说明：

-   `SpatialNode` 可以有多个子节点。
-   叶子节点可以关联一个
    RenderChunk；如果由于同位置方向组过多而需要拆分，也可以关联多个
    Chunk。
-   `RenderChunk` 通过 `pageId + instanceStart + instanceCount`
    定位数据。
-   `GpuBufferPage` 是资源页，多个 Chunk 可以共享同一 Page。
-   不要把 WebGL 对象直接放进 Worker 侧的纯数据 Snapshot。Worker
    负责准备 CPU 数据；GPU Page 在主线程 WebGL Context 中创建。

------------------------------------------------------------------------

## 4. 方向组原子性：空间分割之前先完成分组

这是本次改造最重要的数据不变量。

### 4.1 DirectionGroup 是最小不可拆分单元

当前方向组由以下条件确定：

-   坐标相同；
-   方位角相同。

一个 DirectionGroup 内可以包含多个频点 Bucket。按频点降序选出最多
`maxRings` 个圈层。

建议将分组结果显式组织为：

``` ts
interface PreparedDirectionGroup {
  key: string;

  x: number;
  y: number;
  azimuth: number;

  /** 当前过滤规则下实际参与绘制的圈层 */
  rings: readonly PreparedRing[];

  /** 所有圈层实例数量，通常为 1～3 */
  ringCount: number;

  /** 方向组实际扇区范围的并集 */
  extent: Extent;

  /** 稳定排序键 */
  sortKey: string;
}
```

`PreparedRing` 内保存当前实现需要的
frequency、ringIndex、representativeRow、关联 recordRows 和颜色等数据。

### 4.2 原子性规则

必须满足：

1.  一个 DirectionGroup 的所有有效圈层只能属于同一个 RenderChunk。
2.  不允许在 Chunk 容量边界拆开同一 DirectionGroup。
3.  不允许在 GPU Page 容量边界拆开同一 DirectionGroup。
4.  如果一个 Chunk 剩余容量不足以容纳下一个方向组，应先结束当前
    Chunk，再整体放入下一个 Chunk。
5.  频点超限记录仍按现有规则统计，不生成额外扇区实例。

### 4.3 圈层绘制顺序

当前 `ringIndex` 语义是：

-   `ringIndex = 0`：内圈；
-   `ringIndex` 越大：半径越大。

因此实例写入顺序必须继续采用：

``` ts
for (let ring = rings.length - 1; ring >= 0; ring--) {
  appendRingInstance(rings[ring]);
}
```

即：

``` text
外圈 -> 中圈 -> 内圈
```

本次重构不得因为空间树遍历顺序、Page 打包顺序或 Chunk
重排而改变组内圈层顺序。

------------------------------------------------------------------------

## 5. 自适应空间分块算法

### 5.1 为什么使用稀疏四叉树

四叉树适合二维地图空间：

-   数据密集的区域可以继续四分；
-   数据稀疏的区域保留较大的空间范围；
-   空象限不创建节点；
-   视口查询可以整棵跳过不相交子树。

这里采用**稀疏四叉树**，而不是构建完整固定深度的四叉树。只创建包含方向组的子节点。

### 5.2 分裂条件

不要只用实例数量，也不要只用空间跨度。

建议使用两个条件：

1.  `instanceCount > maxChunkInstances`：当前区域实例太多，需要分割。
2.  `maxAbsLocalOffset > maxLocalOffsetMeters`：当前区域相对局部原点太大，可能影响
    Float32 局部坐标精度，需要分割。

只有两个条件都满足"可停止"时，才生成普通叶子 Chunk。

``` ts
const shouldSplit =
  instanceCount > maxChunkInstances ||
  maxAbsLocalOffset > maxLocalOffsetMeters;
```

其中：

-   `maxChunkInstances` 是性能参数，建议先以 5,000 为基线，测试 2,000 /
    5,000 / 10,000。
-   `maxLocalOffsetMeters` 是精度约束，不应随意用"20km /
    50km"这类固定网格大小替代。

### 5.3 Float32 精度约束

当前实例几何使用 Float32，并且坐标相对于 Chunk 的 `origin` 存储。

Float32 的相对精度约为 `2^-23`，单位舍入误差量级约为
`2^-24`。因此局部坐标越大，绝对误差越大。

可以用误差预算反推局部坐标上限：

``` ts
const maxLocalOffsetMeters =
  maxPositionErrorMeters / 2 ** -24;
```

这是保守估算，实际还应在目标数据范围和目标设备上验证。

例如，如果希望局部坐标的 Float32 舍入误差量级控制在厘米以内，可以先用约
100km
作为单轴局部偏移上限做实验，再根据实际误差测试调整。不要把该示例值直接固化成公共
API。

Chunk 的 `origin` 建议取该 Chunk
所有方向组中心坐标包围盒的中心，以尽量降低最大局部坐标绝对值。

### 5.4 四叉树构建流程

建议流程：

``` text
1. 构建全部 DirectionGroup
2. 统计每个组的 ringCount 和空间范围
3. 计算所有组的根节点 extent
4. 将组按中心点分配到四个象限
5. 对非空象限递归处理
6. 达到数量与精度约束后生成叶子
7. 将叶子中的完整方向组打包成 RenderChunk
8. 生成每个 Chunk 的局部 Geometry / Color 数据
9. 构建 SpatialNode -> RenderChunk 映射
```

伪代码：

``` ts
function buildSpatialNode(
  groups: readonly PreparedDirectionGroup[],
  extent: Extent,
  depth: number
): SpatialNode {
  const instanceCount = sumRingCount(groups);
  const origin = getCenterOfGroupBounds(groups);
  const maxLocalOffset = getMaxLocalOffset(groups, origin);

  const shouldSplit =
    instanceCount > maxChunkInstances ||
    maxLocalOffset > maxLocalOffsetMeters;

  if (!shouldSplit) {
    return createLeafWithChunks(groups, extent);
  }

  if (depth >= maxDepth || !canMakeProgress(groups, extent)) {
    return createFallbackLeafWithAtomicChunks(groups, extent);
  }

  const quadrants = partitionIntoNonEmptyQuadrants(groups, extent);

  return {
    extent,
    groupCount: groups.length,
    instanceCount,
    children: quadrants.map((quadrant) =>
      buildSpatialNode(
        quadrant.groups,
        quadrant.extent,
        depth + 1
      )
    )
  };
}
```

这只是算法结构示意，生产实现还必须处理边界点归属、稳定顺序、退化空间分布和内存分配。

### 5.5 退化场景必须处理

四叉树不保证任何数据都能继续有效分割。

例如：

-   大量不同方位角的方向组具有完全相同的坐标；
-   所有组都落在同一个象限；
-   节点空间跨度已经很小，但实例数量仍然超限。

这时不能无限递归。

处理规则：

1.  检测分割前后分组数量是否真正下降。
2.  如果没有有效分割，停止空间递归。
3.  按稳定 `sortKey` 对完整 DirectionGroup 排序。
4.  按 `maxChunkInstances` 打包成多个 Chunk。
5.  每个方向组整体进入某一个 Chunk。
6.  允许这些 Chunk 的 extent 重叠，但不能丢数据。

### 5.6 空间分区与 Chunk 打包

一个叶子区域通常生成一个 RenderChunk。

如果由于退化场景导致叶子区域实例超过上限，则在方向组边界处拆成多个
RenderChunk。

打包伪代码：

``` ts
function packGroupsIntoChunks(
  groups: readonly PreparedDirectionGroup[],
  maxChunkInstances: number
): RenderChunkData[] {
  const chunks: RenderChunkData[] = [];

  let currentGroups: PreparedDirectionGroup[] = [];
  let currentCount = 0;

  for (const group of groups) {
    if (
      currentGroups.length > 0 &&
      currentCount + group.ringCount > maxChunkInstances
    ) {
      chunks.push(buildChunk(currentGroups));
      currentGroups = [];
      currentCount = 0;
    }

    currentGroups.push(group);
    currentCount += group.ringCount;
  }

  if (currentGroups.length > 0) {
    chunks.push(buildChunk(currentGroups));
  }

  return chunks;
}
```

### 5.7 不要用实际扇区 extent 直接决定四叉树归属

空间树分区应根据方向组中心坐标进行，避免同一个扇区因为半径跨越象限而被复制到多个节点。

但是最终 RenderChunk 的 `extent` 必须是所有实际扇区几何包围盒的并集：

``` ts
chunk.extent = unionAll(group.rings.map((ring) => ring.extent));
```

这样：

-   每个方向组只归属一个空间叶子；
-   扇区可以跨越空间节点边界；
-   视口查询仍然不会漏绘；
-   同一个扇区不会因为跨节点而重复绘制。

------------------------------------------------------------------------

## 6. GPU Buffer Page：多个 Chunk 共享资源

### 6.1 Page 的作用

Page 是 GPU 内存分配单元，不是空间索引单元，也不是默认的 Draw Call
合并单元。

一个 Page 包含：

-   一个 VAO；
-   一个 Geometry VBO；
-   一个 Color VBO；
-   容量和已使用实例数量。

多个 RenderChunk 的数据连续放入 Page。

### 6.2 建议的数据布局

当前每个实例 Geometry 为 6 个 Float32：

  字段         类型        字节数
  ------------ --------- --------
  centerX      Float32          4
  centerY      Float32          4
  radius       Float32          4
  sinAzimuth   Float32          4
  cosAzimuth   Float32          4
  halfAngle    Float32          4
  合计                         24

Color 每个实例为 RGBA Uint8：

  字段   类型          字节数
  ------ ----------- --------
  RGBA   Uint8 × 4          4

因此每个实例当前合计约 28 字节，不含索引、业务属性和 GPU 对齐开销。

### 6.3 Page 容量

建议第一轮使用内部参数：

``` ts
const pageCapacity = 32_768;
```

这不是固定结论，需要测试 16,384 / 32,768 / 65,536。

以 32,768 实例计算：

-   Geometry：32,768 × 24 = 786,432 bytes；
-   Color：32,768 × 4 = 131,072 bytes；
-   合计：917,504 bytes，约 0.875 MiB。

50 万实例理论上约需要 16 个满容量 Page；实际数量受 Chunk
边界和剩余容量影响。

### 6.4 Page 打包规则

1.  Chunk 必须完整放入一个 Page。
2.  不允许一个 Chunk 跨 Page。
3.  不允许一个 DirectionGroup 跨 Chunk 或 Page。
4.  当前 Page 剩余容量不足以容纳下一个 Chunk 时，创建新 Page。
5.  Page 内实例顺序必须保持 Chunk 的稳定绘制顺序。
6.  Page 的 `origin` 不作为所有 Chunk 共用的世界坐标原点；每个 Chunk
    仍然保留自己的局部 `origin` Uniform。

建议结构：

``` ts
interface RenderChunk {
  id: number;
  pageId: number;
  instanceStart: number;
  instanceCount: number;

  origin: readonly [number, number];
  extent: Extent;
  drawOrder: number;
}
```

### 6.5 WebGL2 如何绘制 Page 中的某个 Chunk

WebGL2 没有通用的 `baseInstance` 参数，不能只传 `instanceStart` 就自动从
Buffer 中间开始读取。

需要在绘制前更新实例属性的字节偏移。

当前 Geometry stride 为 24 字节：

``` ts
const geometryBaseOffset =
  chunk.instanceStart * 24;

const colorBaseOffset =
  chunk.instanceStart * 4;
```

实例属性偏移：

``` ts
// centerX / centerY
geometryBaseOffset + 0

// radius
geometryBaseOffset + 8

// sinAzimuth / cosAzimuth
geometryBaseOffset + 12

// halfAngle
geometryBaseOffset + 20

// RGBA
colorBaseOffset
```

示意：

``` ts
gl.bindVertexArray(page.vao);

gl.bindBuffer(gl.ARRAY_BUFFER, page.geometryBuffer);

gl.vertexAttribPointer(
  1, 2, gl.FLOAT, false, 24,
  geometryBaseOffset + 0
);

gl.vertexAttribPointer(
  2, 1, gl.FLOAT, false, 24,
  geometryBaseOffset + 8
);

gl.vertexAttribPointer(
  3, 2, gl.FLOAT, false, 24,
  geometryBaseOffset + 12
);

gl.vertexAttribPointer(
  4, 1, gl.FLOAT, false, 24,
  geometryBaseOffset + 20
);

gl.bindBuffer(gl.ARRAY_BUFFER, page.colorBuffer);

gl.vertexAttribPointer(
  5, 4, gl.UNSIGNED_BYTE, true, 0,
  colorBaseOffset
);

gl.drawArraysInstanced(
  gl.TRIANGLE_STRIP,
  0,
  4,
  chunk.instanceCount
);
```

注意：

-   属性 location、divisor、Quad 顶点属性仍由 Page VAO 初始化。
-   每次 Chunk 绘制只更新实例属性的 Buffer 绑定和 offset。
-   `vertexAttribPointer` 的偏移状态属于当前 VAO，因此修改共享 VAO
    后，下一次绘制必须重新设置对应偏移。
-   不要为每个 Chunk 重新创建 VAO。
-   不要忘记 Geometry 与 Color 的偏移使用不同 stride。

### 6.6 Page 与 Draw Call 的关系

必须明确：

  改造                               是否直接减少 Draw Call
  ---------------------------------- -------------------------------------------------
  自适应空间分块，减少 RenderChunk   是
  四叉树视口查询，跳过不可见 Chunk   减少当前帧实际提交数量
  多 Chunk 共享 Page VAO/VBO         否，主要减少 GPU 对象数量
  每个 Chunk 使用属性偏移            否，仍然每 Chunk 一次 Draw
  可选 Multi-Draw                    可以降低多次提交的 CPU/驱动开销，但属于后续方案

第一版的 Draw Call 数量应等于当前帧可见 RenderChunk
数量，再加独立高亮绘制等额外 Pass。

不要在文档、代码注释或性能报告中把 Page 数量写成 Draw Call 数量。

------------------------------------------------------------------------

## 7. Renderer：通过空间树查询可见 Chunk

### 7.1 查询流程

``` text
OpenLayers FrameState
  |
  v
获取地图视口 extent
  |
  v
Spatial Root
  |
  +-- 节点不相交：跳过整个子树
  |
  +-- 节点相交：检查子节点
          |
          v
       叶子节点
          |
          v
       获取 RenderChunk
          |
          v
       按稳定顺序绘制
```

伪代码：

``` ts
function queryVisibleChunks(
  node: SpatialNode,
  viewportExtent: Extent,
  result: RenderChunk[]
): void {
  if (!intersectsViewport(node.extent, viewportExtent)) {
    return;
  }

  if (node.chunkIds) {
    for (const chunkId of node.chunkIds) {
      result.push(getChunk(chunkId));
    }
    return;
  }

  for (const child of node.children ?? []) {
    queryVisibleChunks(child, viewportExtent, result);
  }
}
```

实际代码需要复用 result 数组，避免每帧频繁创建临时对象和数组。

### 7.2 Extent 必须考虑扇区范围和描边

-   SpatialNode extent 是节点空间范围。
-   RenderChunk extent 是实际扇区 extent 的并集。
-   视口查询时应增加描边宽度、抗锯齿等必要 padding。
-   不要只判断扇区中心点是否在视口内。
-   跨视口边界的扇区只要实际几何与视口相交，就必须绘制。

### 7.3 绘制顺序

空间树查询结果必须保持确定性顺序。

建议：

1.  四叉树象限使用固定遍历顺序。
2.  叶子内 DirectionGroup 按稳定的 `(x, y, azimuth, key)` 排序。
3.  Chunk 按稳定空间顺序分配 `drawOrder`。
4.  组内圈层按外圈、中圈、内圈写入。
5.  可见 Chunk 的查询结果必须保持 `drawOrder`，不能按 Page ID 或 Buffer
    地址重新排序。

如果查询算法不能自然保证顺序，可以在可见 Chunk 数量可控时按预计算
`drawOrder` 排序；但应先 profiling，避免无必要地每帧进行大量排序。

### 7.4 视图变化不能触发 Buffer 上传

以下操作只改变可见性和 Uniform，不得重新构建 Snapshot 或 GPU Page：

-   地图平移；
-   地图缩放；
-   地图旋转；
-   视口尺寸变化；
-   图层显隐。

视口变化允许：

-   重新查询可见节点；
-   更新 `originPixel`、矩阵、viewport 等 Uniform；
-   提交不同数量的 Draw Call。

视口变化不允许：

-   重新执行 Worker 数据准备；
-   重新构建 Geometry TypedArray；
-   重新创建 VAO/VBO；
-   调用 `bufferData` / `bufferSubData` 上传实例数据。

------------------------------------------------------------------------

## 8. Snapshot 更新、颜色更新和资源生命周期

### 8.1 数据或几何参数变化

当数据、半径、圈间距、最大圈数等会影响实例布局的参数变化时：

1.  在 Worker 中构建新方向组和空间树数据。
2.  生成新的 RenderChunk CPU 数据。
3.  主线程分配新 GPU Pages。
4.  分阶段上传新 Page 数据。
5.  所有资源准备成功后，原子切换到新 Snapshot / Batch。
6.  释放旧 GPU Pages。
7.  如果构建失败或被取消，释放暂存资源，保留旧 Snapshot。

不能先销毁旧 Batch 再构建新 Batch，否则更新失败时会导致图层空白。

### 8.2 颜色变化

颜色变化不应重新构建空间树和 Geometry。

建议：

-   保持 `pageId / instanceStart / instanceCount` 不变；
-   按 Page 聚合颜色数据；
-   使用 Page 级 Color VBO 更新；
-   对跨多帧上传的颜色更新采用暂存 Page 或其他原子提交机制，避免部分
    Page 已更新、部分 Page 仍为旧颜色。

### 8.3 销毁

销毁时必须释放：

-   每个 Page 的 VAO；
-   每个 Page 的 Geometry VBO；
-   每个 Page 的 Color VBO；
-   高亮专用 Buffer / VAO；
-   Program；
-   相关监听器、帧状态和引用。

WebGL Context Lost 时不能继续使用旧 Context 创建的 GPU
对象。恢复后应根据仍然保留的 CPU Snapshot 重新创建 Page。

------------------------------------------------------------------------

## 9. 数据结构与文件修改清单

  -----------------------------------------------------------------------------
  文件                                改造内容
  ----------------------------------- -----------------------------------------
  `sector/data/prepare.ts`            拆分方向组构建与空间分区；删除固定 20km
                                      网格归属逻辑；新增稀疏四叉树和叶子 Chunk
                                      打包

  `sector/data/snapshot.ts`           Snapshot 保存空间树、RenderChunk
                                      元数据和实例映射

  `sector/types.ts`                   定义内部 SpatialNode、RenderChunk、Page
                                      描述类型；不随意扩大公开 API

  `sector/batch.ts`                   从每 Chunk 创建 VAO/VBO 改为 Page
                                      级资源创建；实现 Chunk offset 绑定

  `sector/renderer.ts`                用空间树查询可见 Chunk；绑定 Page 和属性
                                      offset；保持绘制顺序

  `sector/picking.ts`                 保持
                                      instanceId、recordRows、recordInstances
                                      映射一致；拾取结果顺序不受 Page
                                      打包顺序影响

  `sector/data/worker.ts`             若当前 Worker 负责准备
                                      Snapshot，则同步调整消息类型和
                                      Transferable ArrayBuffer 列表

  `sector/test/*`                     新增空间树、Chunk、Page、Renderer
                                      顺序和资源生命周期测试
  -----------------------------------------------------------------------------

实现时尽量保留现有 `SectorWebGLLayer` 对外 API。内部 `SectorChunk`
如果需要迁移，可以先使用兼容类型，等测试通过后再删除旧结构。

------------------------------------------------------------------------

## 10. 测试与验收标准

### 10.1 正确性测试

**空间分块：**

-   [ ] 空数据可以正常生成空 Snapshot。
-   [ ] 所有有效方向组都进入且只进入一个 RenderChunk。
-   [ ] 同一方向组的圈层不跨 Chunk。
-   [ ] 同一方向组的圈层不跨 Page。
-   [ ] 超出 `maxRings` 的频点不生成实例。
-   [ ] 稀疏区域不会因为空象限产生大量空节点。
-   [ ] 密集区域可以递归细分。
-   [ ] 相同坐标退化场景不会无限递归。
-   [ ] 所有 RenderChunk 实例数不超过设定上限，退化拆分仍遵循组原子性。
-   [ ] Chunk extent 包含真实扇区包围盒。

**顺序：**

-   [ ] 每个方向组按外圈、中圈、内圈绘制。
-   [ ] Chunk 顺序确定且可复现。
-   [ ] Page 打包不改变 drawOrder。
-   [ ] 可见 Chunk 查询不改变 drawOrder。
-   [ ] 重叠扇区视觉结果与拾取 topmost 语义一致。

**GPU Page：**

-   [ ] 多个 Chunk 可以共享一个 Page。
-   [ ] Geometry offset 正确。
-   [ ] Color offset 正确。
-   [ ] 不同 Chunk origin 正确。
-   [ ] Chunk 不跨 Page。
-   [ ] Page 容量边界正确。
-   [ ] Page 资源只创建一次并正确销毁。
-   [ ] Context Lost / Restored 后可以重建资源。

**视口：**

-   [ ] 完全不可见的子树不会进入绘制列表。
-   [ ] 跨视口边缘的扇区不漏绘。
-   [ ] 地图平移、缩放、旋转不上传实例 Buffer。
-   [ ] 视口查询结果顺序稳定。

### 10.2 性能测试

使用与旧版本完全相同的数据集、设备、浏览器、DPR
和地图视口，对比旧版和新版。

建议场景：

1.  20 万稀疏数据；
2.  50 万稀疏数据；
3.  20 万密集数据；
4.  50 万密集数据；
5.  大量方向组同坐标的退化场景；
6.  小视口和大视口；
7.  地图连续平移、缩放。

必须记录：

  指标                      说明
  ------------------------- -----------------------
  inputRecords              原始记录数
  directionGroups           方向组数量
  instances                 实际扇区实例数
  spatialNodes              空间树节点数量
  leafNodes                 空间树叶子数量
  renderChunks              RenderChunk 数量
  gpuPages                  GPU Page 数量
  vaoCount                  VAO 数量
  geometryBufferCount       Geometry VBO 数量
  colorBufferCount          Color VBO 数量
  visibleChunks             当前视口可见 Chunk 数
  visibleInstances          当前帧提交实例数
  drawCalls                 当前帧 Draw Call 数
  spatialQueryMs            空间查询耗时
  cpuSubmitMs               CPU 绘制提交耗时
  gpuFrameMs                GPU 帧耗时
  uploadBytesOnViewChange   视口变化上传字节数

### 10.3 建议验收目标

以下为本次改造的建议验收目标，不是已验证结果：

  ------------------------------------------------------------------------------
  指标                                建议目标
  ----------------------------------- ------------------------------------------
  50 万稀疏数据 RenderChunk 数量      相比旧基线至少下降 10 倍，最终以 Float32
                                      精度和真实空间分布验证

  VAO 数量                            接近 GPU Page 数量，而不是 Chunk 数量

  Geometry / Color VBO 数量           接近 GPU Page 数量

  视口变化实例 Buffer 上传            0 bytes

  视口变化 VAO/VBO 创建               0

  不可见子树                          不提交 Draw Call

  同方向组圈层                        不跨 Chunk / Page

  20 万 / 50 万正确性                 不丢实例、不重复绘制、不改变业务记录映射

  性能                                同设备同数据对比，CPU P95、GPU P95
                                      和帧时均不得回退
  ------------------------------------------------------------------------------

Draw Call 的实际数量取决于可见 RenderChunk 数量。不要将 Page 数量当成
Draw Call 数量。

如果稀疏场景 Chunk 数量已经大幅下降，但 CPU 仍受 Draw Call
限制，再启动第二阶段评估更粗粒度 RenderBatch /
Multi-Draw。不要在本次第一版中为了追求单次 Draw Call 而引入复杂的
per-instance origin、可见实例压缩和额外数据上传。

------------------------------------------------------------------------

## 11. 推荐实施顺序

### Step 0：先补齐基线和诊断指标

-   固定旧版 20 万 / 50 万稀疏、密集测试数据。
-   输出 Chunk 数、每 Chunk 实例分布、可见 Chunk、Draw Call、VAO/VBO
    数。
-   确认旧版平移缩放时实例 Buffer 上传为 0。

没有基线，不要直接开始重构。

### Step 1：重构 prepare.ts

-   将 DirectionGroup 构建从固定网格归属中拆出来。
-   以完整 DirectionGroup 作为空间分区单元。
-   构建稀疏四叉树。
-   按实例数量和 Float32 局部坐标精度决定是否细分。
-   生成稳定顺序的 RenderChunk CPU 数据。
-   保留原有
    frequency、ringIndex、recordOffsets、recordRows、recordInstances
    语义。

这一阶段先不改 GPU Batch，使用旧 Batch 绘制新 Chunk，验证正确性和 Chunk
数量。

### Step 2：重构 batch.ts

-   引入 GPU Page。
-   多个 RenderChunk 的 Geometry / Color 连续写入 Page。
-   每个 Page 创建一个 VAO、一个 Geometry VBO、一个 Color VBO。
-   RenderChunk 记录 `pageId / instanceStart / instanceCount`。
-   实现基于 `vertexAttribPointer` offset 的实例范围绑定。
-   保留分阶段上传、取消和资源回滚能力。

### Step 3：重构 renderer.ts

-   使用 SpatialNode 查询可见 Chunk。
-   复用可见 Chunk 容器。
-   按 drawOrder 提交。
-   每次绘制绑定 Page 并设置实例属性偏移。
-   更新 origin Uniform。
-   确认视口变化不上传 Buffer。

### Step 4：验证拾取与更新链路

-   验证 instanceId 到 recordRows 的映射。
-   验证高亮仍定位到正确业务记录。
-   验证颜色更新只影响 Color Page。
-   验证数据更新原子切换新 Snapshot。
-   验证销毁和 Context 恢复。

### Step 5：跑全量性能基准

同设备、同数据、同视口、同 DPR 对比旧版和新版。输出 Markdown
性能报告，包含优化前后数据和未达标项。

------------------------------------------------------------------------

## 12. 风险与注意事项

### 12.1 自适应分块不等于越少越好

Chunk 太少会导致：

-   Chunk extent 过大；
-   视口命中一个 Chunk 时提交大量视口外实例；
-   局部坐标绝对值过大；
-   GPU 顶点处理量增加。

因此必须同时约束实例数量和 Float32 局部坐标精度。

### 12.2 GPU Page 不自动减少 Draw Call

Page 共享 VAO/VBO 的目标是减少资源对象数量和管理成本。每个 RenderChunk
仍需要独立设置 origin 和实例 offset，因此第一版仍是一 Chunk 一 Draw
Call。

### 12.3 不要每帧重建可见实例数组并上传 GPU

这会把 Draw Call 问题转变成 Buffer
上传问题。视口变化只更新可见列表和绘制状态。

### 12.4 不要破坏现有拾取数据映射

`instanceId`、`recordOffsets`、`recordRows`、`recordInstances`
必须基于同一个最终实例布局。Chunk 和 Page 的重排必须同步更新这些映射。

### 12.5 不要用四叉树节点 extent 代替实际扇区 extent

扇区有半径和角度，可能跨越节点边界。实际绘制裁剪必须使用真实几何范围的并集，并包含必要描边
padding。

------------------------------------------------------------------------

## 13. 给 Codex 的执行要求

请基于当前 `create-gis-app` 仓库中的 `packages/ol-extensions/src/sector`
实现本方案。

执行要求：

1.  先完整阅读
    `prepare.ts`、`snapshot.ts`、`types.ts`、`batch.ts`、`renderer.ts`、`picking.ts`、现有测试和性能报告。
2.  先输出当前数据流和需要修改的类型关系，不要直接大规模改写。
3.  严格保持 DirectionGroup 原子性；同一方向组的外圈、中圈、内圈不得跨
    Chunk 或 Page。
4.  第一阶段只实现自适应空间分块，暂时保留旧 GPU Batch，先用测试证明
    Chunk 数量和绘制正确性。
5.  第二阶段再引入 GPU Buffer Page 和共享 VAO/VBO。
6.  第三阶段再修改 Renderer 的空间树可见性查询和 Page offset 绘制。
7.  不改变 `SectorWebGLLayer` 对外 API，不引入新运行时依赖。
8.  不删除或截断任何本来应该参与绘制或拾取的有效记录。
9.  不得把 GPU Page 数量当成 Draw Call 数量。
10. 每完成一个阶段运行相关单测、类型检查和构建；修复失败后再进入下一阶段。
11. 最后提供优化前后 20 万 / 50
    万稀疏与密集场景的性能报告，不能用理论估算冒充实测结果。
12. 如果当前代码结构与本方案存在冲突，先说明冲突和最小调整建议，不要自行扩大重构范围。

**最终交付：**

-   修改后的源码；
-   新增 / 更新的测试；
-   优化前后性能报告；
-   Chunk 数、Page 数、VAO/VBO 数、可见 Chunk 数、Draw Call、CPU
    P95、GPU P95 对比；
-   未完成项和已知风险。

------------------------------------------------------------------------

## 14. 参考源码

-   [prepare.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/data/prepare.ts)
-   [snapshot.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/data/snapshot.ts)
-   [types.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/types.ts)
-   [batch.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/batch.ts)
-   [renderer.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/renderer.ts)
-   [picking.ts](https://github.com/flyFishHy/create-gis-app/blob/main/packages/ol-extensions/src/sector/picking.ts)
-   [sector-webgl-performance.md](https://github.com/flyFishHy/create-gis-app/blob/main/doc/sector-webgl-performance.md)
-   [sector-webgl-layer-design.md](https://github.com/flyFishHy/create-gis-app/blob/main/doc/sector-webgl-layer-design.md)
