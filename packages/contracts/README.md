# `@nova-cbb/contracts`

跨进程 REST/消息契约包。它同时导出 TypeScript 类型和 Zod runtime schema，使提供方与调用方能够共享数据约束，并在不可信网络边界校验真实响应。

## 允许与禁止

- 允许：请求/响应 schema、事件 schema、枚举和由 schema 推导的类型。
- 禁止：TypeORM Entity、Nest Module、业务 Service、Repository 实现、带 IO 的工具函数。
- 契约必须保持传输无关，不能反向依赖 `apps/*` 或其他业务实现。

## 使用

```ts
import { TodoViewSchema, type TodoView } from '@nova-cbb/contracts';

const result = TodoViewSchema.safeParse(untrustedPayload);
if (!result.success) throw new Error('invalid downstream payload');
const todo: TodoView = result.data;
```

修改已发布字段时需评估向后兼容；删除字段、收紧约束或修改语义应通过 API 版本升级完成。新增契约必须同时覆盖有效值、缺失字段、额外字段和边界值测试。

```bash
pnpm --filter @nova-cbb/contracts test
```
