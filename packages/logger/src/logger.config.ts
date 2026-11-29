import type { ApplicationConfig, BootstrapConfig } from '@nova-cbb/config';
import { RequestMethod } from '@nestjs/common';
import type { Params } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { stdSerializers } from 'pino';

const HEADER_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  "req.headers['set-cookie']",
  'request.headers.authorization',
  'request.headers.cookie',
  "request.headers['set-cookie']",
  'httpRequest.headers.authorization',
  'httpRequest.headers.cookie',
  "httpRequest.headers['set-cookie']",
  "res.headers['set-cookie']",
  "response.headers['set-cookie']",
  "httpResponse.headers['set-cookie']",
] as const;

const SENSITIVE_FIELD_NAMES = [
  'authorization',
  'cookie',
  'password',
  'passphrase',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'clientSecret',
  'accessKey',
  'secretKey',
  'apiKey',
] as const;

// fast-redact does not support recursive wildcards. Cover the practical application-log depth
// explicitly so DTOs, request bodies and structured log bindings receive the same protection.
const SENSITIVE_FIELD_PATHS = Array.from({ length: 6 }, (_, depth) =>
  SENSITIVE_FIELD_NAMES.map((field) => `${'*.'.repeat(depth)}${field}`),
).flat();

const REDACT_PATHS = [...HEADER_REDACT_PATHS, ...SENSITIVE_FIELD_PATHS] as const;

export function createLoggerConfig(
  config: ApplicationConfig,
  environment: BootstrapConfig['NODE_ENV'],
): Params {
  return {
    // Nest 11/path-to-regexp requires a named wildcard. This avoids the legacy `*` route fallback.
    forRoutes: [{ path: '{*path}', method: RequestMethod.ALL }],
    pinoHttp: {
      level: config.log.level,
      base: { service: config.app.name, environment },
      messageKey: 'message',
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: {
        level: (label) => ({ level: label }),
      },
      customAttributeKeys: {
        req: 'httpRequest',
        res: 'httpResponse',
        err: 'error',
        reqId: 'requestId',
        responseTime: 'durationMs',
      },
      serializers: {
        req: stdSerializers.req,
        res: stdSerializers.res,
        err: stdSerializers.err,
      },
      genReqId: (request, response) => {
        const incoming = request.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && incoming.trim().length > 0 ? incoming : randomUUID();
        response.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: {
        ignore: (request) => /\/(?:live|ready)(?:\?|$)/.test(request.url ?? ''),
      },
      customLogLevel: (_request, response, error) => {
        if (error || response.statusCode >= 500) return 'error';
        if (response.statusCode >= 400) return 'warn';
        return 'info';
      },
      redact: [...REDACT_PATHS],
    },
  };
}
