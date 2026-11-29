# `@nova-cbb/logger`

基于 Pino 的统一结构化日志包，为 Nest 应用和业务代码提供一致字段、请求上下文和敏感信息脱敏。

## 使用

```ts
import { AppLogger, type LoggerApi } from '@nova-cbb/logger';

@Injectable()
export class PaymentService {
  private readonly logger: LoggerApi;

  constructor(logger: AppLogger) {
    this.logger = logger.forContext(PaymentService.name);
  }

  execute(orderId: string): void {
    this.logger.info('payment started', { orderId });
  }
}
```

服务构造时创建一次 context logger；日志消息使用稳定的英文事件名称，动态数据放结构化字段。异常使用 `error(error, message, fields)`，不得把 Token、密码、Cookie 或完整请求/响应序列化进 message。

`LogContextService` 类似 Java MDC，使用 `AsyncLocalStorage` 在异步调用链中传播 `requestId`、actor 等字段。可信请求上下文优先于业务自行传入的同名字段，避免伪造关联信息。

脱敏配置覆盖常见认证 Header、凭据字段以及嵌套请求对象。新增可能包含秘密的字段时，应先扩充脱敏路径和真实 Pino 输出测试。

```bash
pnpm --filter @nova-cbb/logger test
```

更多说明见[可观测性指南](../../docs/guide/observability.md)。
