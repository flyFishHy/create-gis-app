# TypeScript
TYPE-001 MUST：公共 API 输入输出、可空性、错误明确；优先 unknown 与收窄，禁止用 any/非空断言/双重断言掩盖问题。外部数据运行时校验。维持 strict 与已有 tsconfig；公共类型变化检查消费者；执行真实 typecheck（Vue 视项目使用 vue-tsc）。核心算法以确定性测试验证。
