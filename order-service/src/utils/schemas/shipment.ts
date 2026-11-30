import { z } from 'zod';
import { SHIPMENT_STATUSES } from '@/models/shipment.model';

const MAX_UNITS = 1_000_000;
const notes = z.string().trim().max(500);

export const shipmentCreateSchema = z.object({
  candyId: z.string({ required_error: 'Candy id required' }).min(1),
  expectedQty: z.number({ required_error: 'Expected quantity required' }).int().min(1).max(MAX_UNITS),
});

export const shipmentReceiveSchema = z.object({
  receivedQty: z.number({ required_error: 'Received quantity required' }).int().min(0).max(MAX_UNITS),
  notes: notes.optional(),
});

export const shipmentRejectSchema = z.object({
  notes: notes.min(1, 'Say why the shipment is rejected'),
});

export const shipmentByIdSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid shipment id'),
});

export const shipmentListSchema = z.object({
  page: z.string().regex(/^\d+$/).nullish(),
  limit: z.string().regex(/^\d+$/).nullish(),
  status: z.enum(SHIPMENT_STATUSES).nullish(),
});
