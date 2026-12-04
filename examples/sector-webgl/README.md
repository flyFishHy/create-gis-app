# 扇区图层示例

```sh
pnpm --filter @gis-kit/example-sector-webgl dev
```

打开 Vite 输出的地址，从左下角的 **样例数据** 选择 **城市密集（20 万条）**，也可访问 `/?dataset=dense` 直接加载。样例集中在西安市区，并包含少量跨区域分散点。切换后可缩放到远景，或放大查看城市热点。命中较多时，示例面板显示总数和前 100 条。

开发和生产构建会按需在 `public/generated/cells-200000.geojson` 生成大样本。文件由固定种子 1729 和现有的基准生成器产生。只生成数据可运行下列命令。

```sh
pnpm --filter @gis-kit/example-sector-webgl generate:sample
```

## 高缩放回归检查

使用 Node.js 22+ 和本机 Chrome 或 Chromium（可通过 `--chrome` 指定）。检查使用两个合在同一 Chunk 的扇区，覆盖缩放 22、24、26、28，三种旋转角及图层裁剪开关。每次检查比对 264 个 WebGL 像素和零容差拾取结果。出现不符时，命令以非零状态退出，并报告缩放、旋转和采样点。

```sh
pnpm --filter @gis-kit/example-sector-webgl... build
node examples/sector-webgl/scripts/benchmark.mjs --precision --dpr 1
node examples/sector-webgl/scripts/benchmark.mjs --precision --dpr 2
```

使用 `--swiftshader --width 480 --height 320` 可在软件 WebGL 后端复测。使用 `--out sector-precision.json` 保存结果。
