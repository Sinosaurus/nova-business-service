import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace']);
const YAPI_MERGE_MODES = new Set(['normal', 'good', 'merge']);

/**
 * 递归将 OpenAPI 3.0 Schema 规范化为 YApi 兼容的 Swagger 2.0 Schema：
 * - 重写 `#/components/schemas/...` -> `#/definitions/...`
 * - 将 `nullable: true` 转为 `x-nullable: true`
 */
export function normalizeSchemaForSwagger2(node) {
  if (Array.isArray(node)) {
    return node.map((item) => normalizeSchemaForSwagger2(item));
  }
  if (!node || typeof node !== 'object') {
    return node;
  }

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string') {
      out.$ref = value.replace(/^#\/components\/schemas\//, '#/definitions/');
      continue;
    }
    if (key === 'nullable') {
      if (value === true) {
        out['x-nullable'] = true;
      }
      continue;
    }
    // Swagger 2.0 常见结构兼容：若存在单成员 oneOf/anyOf 或含 null 的 union，简化以便 YApi 渲染
    if ((key === 'oneOf' || key === 'anyOf') && Array.isArray(value)) {
      const nonNull = value.filter(
        (item) => !(item && typeof item === 'object' && item.type === 'null'),
      );
      const hasNull = nonNull.length !== value.length;
      if (hasNull) {
        out['x-nullable'] = true;
      }
      if (nonNull.length === 1 && nonNull[0] && typeof nonNull[0] === 'object') {
        Object.assign(out, normalizeSchemaForSwagger2(nonNull[0]));
        continue;
      }
      out[key] = normalizeSchemaForSwagger2(nonNull);
      continue;
    }
    out[key] = normalizeSchemaForSwagger2(value);
  }
  return out;
}

function convertParameter(param) {
  const { schema, ...rest } = param;
  const converted = normalizeSchemaForSwagger2(rest);
  if (schema && typeof schema === 'object') {
    const normalizedSchema = normalizeSchemaForSwagger2(schema);
    if (converted.in === 'body') {
      converted.schema = normalizedSchema;
    } else {
      for (const field of [
        'type',
        'format',
        'enum',
        'items',
        'default',
        'minimum',
        'maximum',
        'exclusiveMinimum',
        'exclusiveMaximum',
        'minLength',
        'maxLength',
        'pattern',
        'minItems',
        'maxItems',
        'uniqueItems',
      ]) {
        if (normalizedSchema[field] !== undefined && converted[field] === undefined) {
          converted[field] = normalizedSchema[field];
        }
      }
      if (normalizedSchema['x-nullable'] === true) {
        converted['x-nullable'] = true;
      }
    }
  }
  if (!converted.type && converted.in !== 'body') {
    converted.type = 'string';
  }
  return converted;
}

function convertSecuritySchemes(securitySchemes = {}) {
  const result = {};
  for (const [name, scheme] of Object.entries(securitySchemes)) {
    if (!scheme || typeof scheme !== 'object') continue;
    if (scheme.type === 'http' && String(scheme.scheme).toLowerCase() === 'bearer') {
      result[name] = {
        type: 'apiKey',
        name: 'Authorization',
        in: 'header',
        description: scheme.description ?? 'Bearer <token>',
      };
    } else if (scheme.type === 'http' && String(scheme.scheme).toLowerCase() === 'basic') {
      result[name] = {
        type: 'basic',
        ...(scheme.description ? { description: scheme.description } : {}),
      };
    } else if (scheme.type === 'apiKey') {
      result[name] = {
        type: 'apiKey',
        name: scheme.name ?? 'X-Api-Key',
        in: scheme.in ?? 'header',
        ...(scheme.description ? { description: scheme.description } : {}),
      };
    }
  }
  return result;
}

function pickContentEntry(content) {
  if (!content || typeof content !== 'object') return undefined;
  const entries = Object.entries(content);
  if (entries.length === 0) return undefined;
  const jsonEntry = entries.find(([mime]) => mime.toLowerCase().includes('json'));
  return {
    mimeTypes: entries.map(([mime]) => mime),
    selected: (jsonEntry ?? entries[0])[1],
  };
}

/**
 * 将 NestJS `@nestjs/swagger` 生成的 OpenAPI 3.0.x JSON 转换为 YApi 兼容的 Swagger 2.0 JSON。
 */
export function convertOpenApi3ToSwagger2(openapiDoc) {
  if (!openapiDoc || typeof openapiDoc !== 'object') {
    throw new Error('OpenAPI document must be a JSON object');
  }
  if (openapiDoc.swagger === '2.0') {
    return openapiDoc;
  }

  const info = openapiDoc.info ?? { title: 'API', version: '1.0.0' };
  const components = openapiDoc.components ?? {};
  const definitions = {};
  for (const [schemaName, schemaValue] of Object.entries(components.schemas ?? {})) {
    definitions[schemaName] = normalizeSchemaForSwagger2(schemaValue);
  }

  const securityDefinitions = convertSecuritySchemes(components.securitySchemes);
  const discoveredTags = new Map();
  if (Array.isArray(openapiDoc.tags)) {
    for (const tag of openapiDoc.tags) {
      if (tag && typeof tag.name === 'string') {
        discoveredTags.set(tag.name, tag);
      }
    }
  }

  let basePath = '/';
  let host;
  if (Array.isArray(openapiDoc.servers) && openapiDoc.servers[0]?.url) {
    try {
      const serverUrl = new URL(openapiDoc.servers[0].url, 'http://localhost');
      host = serverUrl.host !== 'localhost' ? serverUrl.host : undefined;
      if (serverUrl.pathname && serverUrl.pathname !== '/') {
        basePath = serverUrl.pathname;
      }
    } catch {
      if (String(openapiDoc.servers[0].url).startsWith('/')) {
        basePath = openapiDoc.servers[0].url;
      }
    }
  }

  const paths = {};
  for (const [routePath, pathItem] of Object.entries(openapiDoc.paths ?? {})) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const sharedParams = Array.isArray(pathItem.parameters)
      ? pathItem.parameters.map(convertParameter)
      : [];
    const convertedPathItem = {};

    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !operation || typeof operation !== 'object') {
        continue;
      }

      const opTags = Array.isArray(operation.tags) ? operation.tags : ['default'];
      for (const tagName of opTags) {
        if (!discoveredTags.has(tagName)) {
          discoveredTags.set(tagName, { name: tagName });
        }
      }

      const params = [
        ...sharedParams,
        ...(Array.isArray(operation.parameters) ? operation.parameters.map(convertParameter) : []),
      ];

      const consumes = new Set();
      if (operation.requestBody && typeof operation.requestBody === 'object') {
        const picked = pickContentEntry(operation.requestBody.content);
        if (picked) {
          for (const mime of picked.mimeTypes) consumes.add(mime);
          if (picked.selected?.schema) {
            params.push({
              name: 'body',
              in: 'body',
              required: Boolean(operation.requestBody.required),
              ...(operation.requestBody.description
                ? { description: operation.requestBody.description }
                : {}),
              schema: normalizeSchemaForSwagger2(picked.selected.schema),
            });
          }
        }
      }

      const produces = new Set();
      const responses = {};
      for (const [statusCode, responseObj] of Object.entries(operation.responses ?? {})) {
        if (!responseObj || typeof responseObj !== 'object') continue;
        const picked = pickContentEntry(responseObj.content);
        const convertedResponse = {
          description: responseObj.description ?? '',
        };
        if (picked) {
          for (const mime of picked.mimeTypes) produces.add(mime);
          if (picked.selected?.schema) {
            convertedResponse.schema = normalizeSchemaForSwagger2(picked.selected.schema);
          }
        }
        responses[statusCode] = convertedResponse;
      }

      const convertedOp = {
        ...operation,
        tags: opTags,
        consumes: consumes.size > 0 ? Array.from(consumes) : ['application/json'],
        produces: produces.size > 0 ? Array.from(produces) : ['application/json'],
        parameters: params,
        responses: Object.keys(responses).length > 0 ? responses : { 200: { description: 'OK' } },
      };
      delete convertedOp.requestBody;
      convertedPathItem[method] = convertedOp;
    }

    paths[routePath] = convertedPathItem;
  }

  return {
    swagger: '2.0',
    info,
    ...(host ? { host } : {}),
    basePath,
    tags: Array.from(discoveredTags.values()),
    schemes: ['http', 'https'],
    paths,
    ...(Object.keys(definitions).length > 0 ? { definitions } : {}),
    ...(Object.keys(securityDefinitions).length > 0 ? { securityDefinitions } : {}),
  };
}

function countEndpoints(paths = {}) {
  let total = 0;
  for (const pathItem of Object.values(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const key of Object.keys(pathItem)) {
      if (HTTP_METHODS.has(key.toLowerCase())) total += 1;
    }
  }
  return total;
}

/**
 * 推送 Swagger 2.0 JSON 到 YApi 开放接口 (`/api/open/import_data`)。
 * 文档约定：merge 可选 `normal`（普通覆盖旧接口）/ `good`（智能合并）/ `merge`（全覆盖）。
 */
export async function syncToYApi({
  serverUrl,
  token,
  swaggerDoc,
  merge = 'merge',
  dryRun = false,
  fetchImpl = fetch,
}) {
  if (!serverUrl || !String(serverUrl).trim()) {
    throw new Error('YAPI_SERVER_URL is required (e.g. https://yapi.internal)');
  }
  if (!token || !String(token).trim()) {
    throw new Error('YAPI_TOKEN (YApi project token) is required');
  }
  if (!YAPI_MERGE_MODES.has(merge)) {
    throw new Error(`Invalid YApi merge mode "${merge}". Expected one of: normal, good, merge`);
  }

  const normalizedDoc =
    swaggerDoc?.swagger === '2.0' ? swaggerDoc : convertOpenApi3ToSwagger2(swaggerDoc);
  const targetUrl = `${String(serverUrl).replace(/\/+$/, '')}/api/open/import_data`;
  const summary = {
    targetUrl,
    merge,
    endpointCount: countEndpoints(normalizedDoc.paths),
    definitionCount: Object.keys(normalizedDoc.definitions ?? {}).length,
  };

  if (dryRun) {
    return { dryRun: true, ...summary };
  }

  const body = new URLSearchParams({
    type: 'swagger',
    token: String(token).trim(),
    merge,
    json: JSON.stringify(normalizedDoc),
  });

  const response = await fetchImpl(targetUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`YApi import failed with HTTP ${response.status} (${targetUrl})`);
  }

  const payload = await response.json();
  if (payload.errcode !== 0) {
    throw new Error(
      `YApi import rejected (${payload.errcode}): ${payload.errmsg ?? 'unknown error'}`,
    );
  }

  return { dryRun: false, ...summary, errmsg: payload.errmsg ?? 'ok', data: payload.data };
}

async function runCli(argv) {
  const [command, inputArg, outputArg, ...rest] = argv;
  const hasDryRun = argv.includes('--dry-run');

  if (command === 'convert') {
    if (!inputArg || !outputArg) {
      throw new Error(
        'Usage: node scripts/swagger-yapi.mjs convert <inputOpenApiJson> <outputYApiSwaggerJson>',
      );
    }
    const raw = await readFile(path.resolve(inputArg), 'utf8');
    const converted = convertOpenApi3ToSwagger2(JSON.parse(raw));
    await writeFile(path.resolve(outputArg), `${JSON.stringify(converted, null, 2)}\n`, 'utf8');
    console.log(
      `Converted OpenAPI -> YApi Swagger 2.0: ${outputArg} (${countEndpoints(converted.paths)} endpoints, ${Object.keys(converted.definitions ?? {}).length} definitions)`,
    );
    return;
  }

  if (command === 'sync') {
    if (!inputArg) {
      throw new Error('Usage: node scripts/swagger-yapi.mjs sync <swaggerJsonPath> [--dry-run]');
    }
    void outputArg;
    void rest;
    const raw = await readFile(path.resolve(inputArg), 'utf8');
    const result = await syncToYApi({
      serverUrl: process.env.YAPI_SERVER_URL,
      token: process.env.YAPI_TOKEN,
      merge: process.env.YAPI_MERGE_MODE || 'merge',
      swaggerDoc: JSON.parse(raw),
      dryRun: hasDryRun,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error('Expected subcommand "convert" or "sync"');
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
