import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  CreateTodoRequestSchema,
  CancelOrderRequestSchema,
  ConfirmOrderRequestSchema,
  IdempotencyKeySchema,
  OrderViewSchema,
  PlaceOrderRequestSchema,
  PlaceOrderResultSchema,
  TodoViewListSchema,
  TodoViewSchema,
  UpdateTodoRequestSchema,
} = require('../dist/index.js');

const todo = {
  id: '7a343429-3395-4cfa-a0d5-21b942a91260',
  title: 'Enterprise contract',
  completed: false,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: '2026-08-25T00:00:00.000Z',
  updatedAt: '2026-08-25T00:00:00.000Z',
};

test('accepts valid Todo API contracts', () => {
  assert.equal(TodoViewSchema.safeParse(todo).success, true);
  assert.equal(TodoViewListSchema.safeParse([todo]).success, true);
  assert.equal(CreateTodoRequestSchema.safeParse({ title: 'Create' }).success, true);
  assert.equal(UpdateTodoRequestSchema.safeParse({ completed: true }).success, true);
});

test('rejects drift, unknown fields and empty updates', () => {
  assert.equal(TodoViewSchema.safeParse({ ...todo, completed: 'false' }).success, false);
  assert.equal(TodoViewSchema.safeParse({ ...todo, leaked: 'field' }).success, false);
  assert.equal(CreateTodoRequestSchema.safeParse({ title: '', ignored: true }).success, false);
  assert.equal(UpdateTodoRequestSchema.safeParse({}).success, false);
});

const order = {
  id: '92fe2a77-65f8-4e73-95f9-0d0548183d87',
  customerId: 'customer-1',
  status: 'pending',
  lines: [{ sku: 'SKU-1', quantity: 2, unitPriceCents: 1250 }],
  totalAmountCents: 2500,
  version: 1,
  cancellationReason: null,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: '2026-08-25T00:00:00.000Z',
  updatedAt: '2026-08-25T00:00:00.000Z',
};

test('accepts the complex order workflow contracts', () => {
  assert.equal(IdempotencyKeySchema.safeParse('checkout-request-1').success, true);
  assert.equal(
    PlaceOrderRequestSchema.safeParse({
      customerId: 'customer-1',
      lines: [{ sku: 'SKU-1', quantity: 2, unitPriceCents: 1250 }],
    }).success,
    true,
  );
  assert.equal(ConfirmOrderRequestSchema.safeParse({ expectedVersion: 1 }).success, true);
  assert.equal(
    CancelOrderRequestSchema.safeParse({ expectedVersion: 1, reason: 'Customer request' }).success,
    true,
  );
  assert.equal(OrderViewSchema.safeParse(order).success, true);
  assert.equal(PlaceOrderResultSchema.safeParse({ order, replayed: false }).success, true);
});

test('rejects unsafe order boundaries and contract drift', () => {
  assert.equal(IdempotencyKeySchema.safeParse('contains spaces').success, false);
  assert.equal(
    PlaceOrderRequestSchema.safeParse({ customerId: 'customer-1', lines: [] }).success,
    false,
  );
  assert.equal(
    PlaceOrderRequestSchema.safeParse({
      customerId: 'customer-1',
      lines: [{ sku: 'SKU-1', quantity: 0, unitPriceCents: 100 }],
    }).success,
    false,
  );
  assert.equal(ConfirmOrderRequestSchema.safeParse({ expectedVersion: 0 }).success, false);
  assert.equal(OrderViewSchema.safeParse({ ...order, version: '1' }).success, false);
  assert.equal(
    OrderViewSchema.safeParse({ ...order, internalFingerprint: 'secret' }).success,
    false,
  );
});
