import { z } from 'zod';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine(value => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value), 'Not a date');

export const salesQuerySchema = z
  .object({ from: day.nullish(), to: day.nullish() })
  .refine(({ from, to }) => !from || !to || from <= to, { message: '"from" must not be after "to"' });
