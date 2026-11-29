import { z } from 'zod';

/** 调用方与提供方共享的稳定运行时契约；严禁从这里导出持久化 Entity。 */
export const TodoViewSchema = z
  .object({
    id: z.uuid(),
    title: z.string().min(1).max(200),
    completed: z.boolean(),
    createdBy: z.string().min(1).max(128),
    updatedBy: z.string().min(1).max(128),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const TodoViewListSchema = z.array(TodoViewSchema);

export const CreateTodoRequestSchema = z
  .object({ title: z.string().trim().min(1).max(200) })
  .strict();

export const UpdateTodoRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    completed: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export type TodoView = z.infer<typeof TodoViewSchema>;
export type CreateTodoRequest = z.infer<typeof CreateTodoRequestSchema>;
export type UpdateTodoRequest = z.infer<typeof UpdateTodoRequestSchema>;

export const OrderStatusSchema = z.enum(['pending', 'confirmed', 'cancelled']);

export const IdempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[\w.:/-]+$/u, 'Idempotency key must contain URL-safe characters');

export const OrderLineRequestSchema = z
  .object({
    sku: z.string().trim().min(1).max(64),
    quantity: z.int().min(1).max(100),
    unitPriceCents: z.int().min(0).max(99_999_999),
  })
  .strict();

export const PlaceOrderRequestSchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    lines: z.array(OrderLineRequestSchema).min(1).max(100),
  })
  .strict();

export const ConfirmOrderRequestSchema = z.object({ expectedVersion: z.int().min(1) }).strict();

export const CancelOrderRequestSchema = z
  .object({
    expectedVersion: z.int().min(1),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const OrderViewSchema = z
  .object({
    id: z.uuid(),
    customerId: z.string().min(1).max(128),
    status: OrderStatusSchema,
    lines: z.array(OrderLineRequestSchema).min(1).max(100),
    totalAmountCents: z.int().min(0),
    version: z.int().min(1),
    cancellationReason: z.string().max(500).nullable(),
    createdBy: z.string().min(1).max(128),
    updatedBy: z.string().min(1).max(128),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const PlaceOrderResultSchema = z
  .object({
    order: OrderViewSchema,
    replayed: z.boolean(),
  })
  .strict();

export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type OrderLineRequest = z.infer<typeof OrderLineRequestSchema>;
export type PlaceOrderRequest = z.infer<typeof PlaceOrderRequestSchema>;
export type ConfirmOrderRequest = z.infer<typeof ConfirmOrderRequestSchema>;
export type CancelOrderRequest = z.infer<typeof CancelOrderRequestSchema>;
export type OrderView = z.infer<typeof OrderViewSchema>;
export type PlaceOrderResult = z.infer<typeof PlaceOrderResultSchema>;
