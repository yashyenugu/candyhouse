import { z } from 'zod';

export const candySchema = z.object({
  name: z.string(),
  description: z.string(),
  price: z.number(),
  photo: z.object({
    url: z.string(),
    publicId: z.string(),
  }),
});

export const candyUpdateSchema = z.object({
  _id: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  price: z.number().optional(),
  photo: z
    .object({
      url: z.string().optional(),
      publicId: z.string().optional(),
    })
    .optional(),
});

// An amount of money given in the query string; blank means not set.
const amount = z.preprocess(
  value => (value === '' || value === undefined ? undefined : Number(value)),
  z.number({ invalid_type_error: 'Price must be a number' }).finite().min(0).optional(),
);

export const candySearchSchema = z.object({
  q: z.string().trim().max(100).optional(),
  minPrice: amount,
  maxPrice: amount,
  inStockOnly: z.enum(['true', 'false']).optional(),
});

const paginationFields = z.object({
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

export const paginatedCandyFetchSchema = paginationFields;

export const storeCandyFetchSchema = paginationFields
  .merge(candySearchSchema)
  .refine(({ minPrice, maxPrice }) => minPrice === undefined || maxPrice === undefined || minPrice <= maxPrice, {
    message: 'minPrice must not be greater than maxPrice',
  });

export const candyByIdSchema = z.object({
  id: z.string({ required_error: 'Candy Id required' }),
});

export const inventoryChangedSchema = z.object({
  candyId: z.string(),
  eventId: z.string(),
  delta: z.number(),
  onHand: z.number().min(0),
  version: z.number().int(),
  at: z.string(),
});
