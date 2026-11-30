import { z } from 'zod';
import { Status } from '../types/order';
const itemSchema = z.object({
  qty: z.number().int().min(1),
  candy: z.string({ required_error: 'Candy id required' }),
  photo: z.object({
    url: z.string(),
  }),
  description: z.string(),
  price: z.number(),
  name: z.string(),
});

export const orderInputSchema = z.object({
  items: z
    .object({
      qty: z.number().int().min(1),
      candy: z.string({ required_error: 'Candy id required' }),
      photo: z.object({
        url: z.string(),
      }),
      description: z.string(),
      price: z.number(),
      name: z.string(),
    })
    .array(),
  address: z.string({ required_error: 'Address Required' }),
});

export const paginatedOrderFetchSchema = z.object({
  cursor: z.string().nullish(),
  page: z
    .string()
    .refine(val => !isNaN(parseInt(val)))
    .nullish(),
  limit: z
    .string()
    .refine(val => !isNaN(parseInt(val)))
    .nullish(),
});

export const orderByIdSchema = z.object({
  // A database id: anything else could only fail inside the query, as a server error.
  id: z.string({ required_error: 'Order Id required' }).regex(/^[a-f0-9]{24}$/i, 'Invalid order id'),
});

export const orderConfirmSchema = z.object({
  paymentIntentId: z.string({ required_error: 'Payment Intent ID required' }),
  items: z
    .object({
      qty: z.number().int().min(1),
      // Accept either appId (from frontend cart) or candy (backend format)
      appId: z.string().optional(),
      candy: z.string().optional(),
      photo: z.object({
        url: z.string(),
      }),
      description: z.string(),
      price: z.number(),
      name: z.string(),
    })
    .refine(data => data.appId || data.candy, {
      message: 'Either appId or candy field is required',
    })
    .array(),
  address: z.string({ required_error: 'Address Required' }),
});

export const orderUpdateSchema = z.object({
  address: z.string({ required_error: 'Address Required' }).optional(),
});

export const orderStatusSchema = z.object({
  to: z.enum([Status.Placed, Status.Packed, Status.Shipped, Status.Delivered, Status.Cancelled, Status.RefundPending, Status.Refunded]),
});
