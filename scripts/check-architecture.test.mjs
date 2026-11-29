import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectViolations } from './check-architecture.mjs';

async function fixture(files) {
  const root = await mkdtemp(path.join(tmpdir(), 'architecture-check-'));
  await Promise.all([
    mkdir(path.join(root, 'apps'), { recursive: true }),
    mkdir(path.join(root, 'packages'), { recursive: true }),
  ]);
  for (const [relative, source] of Object.entries(files)) {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, source);
  }
  return root;
}

test('accepts app-to-package dependencies and environment access at composition roots', async () => {
  const root = await fixture({
    'apps/rest/src/app.module.ts': "import '@nova-cbb/config'; process.env.NODE_ENV;",
    'apps/rest/src/infra/database/data-source.ts': 'process.env.MIGRATION_DATABASE_URL;',
    'apps/rest/src/modules/todos.ts': "import '@nova-cbb/contracts';",
    'packages/contracts/src/index.ts': 'export interface Contract {}',
    'packages/observability/src/register.ts': 'process.env.OTEL_ENABLED;',
  });
  try {
    assert.deepEqual(await collectViolations(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects app cross-imports, package-to-app dependencies, and business process.env reads', async () => {
  const root = await fixture({
    'apps/rest/src/modules/todos.ts':
      "import '../../../web/src/modules/todos'; process.env.SECRET;",
    'apps/web/src/modules/todos.ts': 'export const todos = [];',
    'packages/contracts/src/index.ts': "export * from '../../../apps/rest/src/modules/todos';",
  });
  try {
    const violations = await collectViolations(root);
    assert.equal(violations.length, 3);
    assert.ok(violations.some((item) => item.includes("must not import application 'web'")));
    assert.ok(
      violations.some((item) => item.includes('shared packages must not import from apps/')),
    );
    assert.ok(violations.some((item) => item.includes('not process.env')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects hidden globals, framework-coupled core layers, and package-internal imports', async () => {
  const root = await fixture({
    'apps/rest/src/infra/redis/redis.module.ts':
      "import { Global } from '@nestjs/common'; @Global() export class RedisModule {}",
    'apps/rest/src/modules/orders/domain/order.ts': "import { Entity } from 'typeorm';",
    'apps/rest/src/modules/orders/application/create-order.ts':
      "import '../../infrastructure/order.repository';",
    'apps/rest/src/modules/todos.ts': "import '@nova-cbb/contracts/src/internal';",
    'packages/contracts/src/index.ts': "import { Injectable } from '@nestjs/common';",
  });
  try {
    const violations = await collectViolations(root);
    assert.equal(violations.length, 5);
    assert.ok(violations.some((item) => item.includes('@Global is reserved')));
    assert.ok(violations.some((item) => item.includes('domain code must not depend')));
    assert.ok(violations.some((item) => item.includes('application code must not depend')));
    assert.ok(violations.some((item) => item.includes('public root')));
    assert.ok(violations.some((item) => item.includes('framework-independent')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
