# R1/D1/P1 集成验证

首轮 G5 revise。见 integration-1.jsonl。全量测试 79 文件 503 通过、3 跳过。pnpm check 止于附加 ESLint 规则，grid-frame、grid-picking、grid-stroke 共 34 条新增 id-length/curly，回到 T-003 修复并重验，T-004 核对生产产物和等价性。

## 第二轮 · G5

根目录 main a041b47，SHA256 2d0d78effbac8ca7183b4e3b0e81782b7f0418880512b70eced8574341c81bc1，环境及口径见 performance.md。实际命令、时间、退出码及范围见 integration-2.jsonl。T-003 第三轮和 T-004 第二轮验证对应本指纹。首轮修复仅修改局部标识符和分支括号，Grid 生产 10 个 JS 两次构建 SHA256 与修复前完全一致，见 checks-3-3.jsonl 和 qhashfinal。因此复用 TC-010、TC-013 的浏览器及性能原始验证。未改 UI，无新增键盘焦点流程。

| 验收 | 覆盖及结果 |
|---|---|
| AC-001/002 | T-001 TC-001、T-002 TC-005、T-003 TC-009/010，见 pixels.md、browser.jsonl。红测转绿。 |
| AC-003/004 | T-003 TC-009/010。真实 OpenLayers 旋转、过滤、选择和过期帧，WebGL2 恢复、回滚、资源释放和动态时段，见 browser.jsonl、temporal.log。 |
| AC-005 | T-004 TC-013，见 performance.md。构建成本和局部 GPU 增幅已定位并披露。 |
| AC-006 | 全仓类型、测试 503 通过 3 跳过、构建通过。全仓 lint、quality 基线门禁通过，附加规则 265 错误、59 警告与初始一致；变化代码的严格规则和独立示例类型检查通过。 |

G5.01–07 满足。pnpm check 和 format:check 仍为 FAIL 1，仅历史五文件。G5.03 采用 plan.md 用户批准的格式增量验证，qold 证明归档未变，qinc 覆盖本次代码及流程 JSON，仓库其他检查无例外。
