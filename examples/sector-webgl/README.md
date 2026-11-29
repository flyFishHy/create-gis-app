# 扇区图层示例

```sh
pnpm --filter @joinmap/example-sector-webgl dev
```

打开 Vite 输出的地址，从左下角的 **样例数据** 选择 **城市密集（20 万条）**，也可访问 `/?dataset=dense` 直接加载。样例集中在西安市区，并包含少量跨区域分散点。切换后可缩放到远景，或放大查看城市热点。命中较多时，示例面板显示总数和前 100 条。

开发和生产构建会按需在 `public/generated/cells-200000.geojson` 生成大样本。文件由固定种子 1729 和现有的基准生成器产生。只生成数据可运行下列命令。

```sh
pnpm --filter @joinmap/example-sector-webgl generate:sample
```
