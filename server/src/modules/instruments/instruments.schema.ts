import { z } from 'zod';

export const createInstrumentSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(255),
  text: z.string().trim().max(5000).nullable().optional(),
});

export const updateInstrumentSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(255).optional(),
  text: z.string().trim().max(5000).nullable().optional(),
}).refine((d) => d.title !== undefined || d.text !== undefined, { message: 'Nothing to update' });

export const listInstrumentsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().optional(),
});
