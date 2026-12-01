import assert from 'node:assert/strict';
import test from 'node:test';
import { convertOpenApi3ToSwagger2, syncToYApi } from './swagger-yapi.mjs';

const sampleOpenApi3 = {
  openapi: '3.0.0',
  info: { title: 'Nova Business Service API', version: '0.1.0' },
  paths: {
    '/api/agent/documents/extract': {
      post: {
        tags: ['agent'],
        summary: '通用字段抽取',
        parameters: [
          {
            name: 'format',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['json', 'csv'], default: 'json' },
          },
        ],
        requestBody: {
          required: true,
          description: 'Extract request',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ExtractDocumentDto' },
            },
          },
        },
        responses: {
          200: {
            description: 'Success',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ExtractResponse' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      ExtractDocumentDto: {
        type: 'object',
        required: ['documentId'],
        properties: {
          documentId: { type: 'string' },
          notes: { type: 'string', nullable: true },
        },
      },
      ExtractResponse: {
        type: 'object',
        properties: {
          parseRunId: { type: 'string' },
        },
      },
    },
  },
};

test('converts OpenAPI 3.0 document into YApi-compatible Swagger 2.0', () => {
  const swagger2 = convertOpenApi3ToSwagger2(sampleOpenApi3);

  assert.equal(swagger2.swagger, '2.0');
  assert.deepEqual(swagger2.tags, [{ name: 'agent' }]);
  assert.deepEqual(swagger2.securityDefinitions.bearer, {
    type: 'apiKey',
    name: 'Authorization',
    in: 'header',
    description: 'Bearer <token>',
  });

  const op = swagger2.paths['/api/agent/documents/extract'].post;
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(op.consumes, ['application/json']);
  assert.deepEqual(op.produces, ['application/json']);
  assert.equal(op.parameters[0].type, 'string');
  assert.deepEqual(op.parameters[0].enum, ['json', 'csv']);
  assert.deepEqual(op.parameters[1], {
    name: 'body',
    in: 'body',
    required: true,
    description: 'Extract request',
    schema: { $ref: '#/definitions/ExtractDocumentDto' },
  });
  assert.deepEqual(op.responses['200'].schema, { $ref: '#/definitions/ExtractResponse' });
  assert.equal(swagger2.definitions.ExtractDocumentDto.properties.notes['x-nullable'], true);
  assert.equal(swagger2.definitions.ExtractDocumentDto.properties.notes.nullable, undefined);
});

test('supports dry-run and validates YApi sync errors', async () => {
  const dry = await syncToYApi({
    serverUrl: 'http://yapi.internal/',
    token: 'project-token',
    swaggerDoc: sampleOpenApi3,
    dryRun: true,
  });

  assert.equal(dry.dryRun, true);
  assert.equal(dry.targetUrl, 'http://yapi.internal/api/open/import_data');
  assert.equal(dry.endpointCount, 1);
  assert.equal(dry.definitionCount, 2);

  await assert.rejects(
    syncToYApi({ serverUrl: '', token: 't', swaggerDoc: sampleOpenApi3 }),
    /YAPI_SERVER_URL/,
  );

  await assert.rejects(
    syncToYApi({
      serverUrl: 'http://yapi.internal',
      token: 'project-token',
      swaggerDoc: sampleOpenApi3,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ errcode: 40011, errmsg: 'invalid token' }),
      }),
    }),
    /YApi import rejected \(40011\)/,
  );
});
