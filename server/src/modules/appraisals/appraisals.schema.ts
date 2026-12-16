import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

export const APPRAISAL_STATUSES = ['draft', 'submitted', 'approved', 'rejected'] as const;

export const listAppraisalSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  year: z.coerce.number().int().min(1970).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  status: z.enum(APPRAISAL_STATUSES).optional(),
  userId: z.string().trim().min(1).optional(),
});

export const createAppraisalSchema = z.object({
  year: z.coerce.number().int().min(1970).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  // Director/HR may file an appraisal on behalf of an employee; employees can
  // only create their own (the service enforces this).
  userId: z.string().trim().min(1).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const updateAppraisalSchema = z.object({
  data: z.record(z.string(), z.unknown()).optional(),
});

export const reviewAppraisalSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reviewComment: z.string().trim().max(1000, 'Comment too long (max 1000 characters)').optional(),
}).refine((d) => d.status !== 'rejected' || (d.reviewComment && d.reviewComment.trim().length > 0), {
  message: 'Rejection reason is required',
  path: ['reviewComment'],
});

// ---- Section payloads (mirror the two paper self-appraisal forms) ----

const rating = z.number().int().min(1, 'Rating must be 1-10').max(10, 'Rating must be 1-10').nullable();

const emptyRatings = { A: null, B: null, C: null, D: null, E: null, F: null, G: null, H: null };

export const employeeDataSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  designation: z.string().trim().max(100).default(''),
  grade: z.string().trim().max(50).default(''),
  qualification: z.string().trim().max(100).default(''),
  joiningDate: z.string().trim().max(10).default(''),
});

const ratingsSchema = z.object({
  A: rating, B: rating, C: rating, D: rating, E: rating, F: rating, G: rating, H: rating,
}).default(emptyRatings);

export const worksSchema = z.object({
  // One rating row per handled work (best 2-5), each rated A-H on a 1-10 scale.
  workRatings: z.array(z.object({
    work: z.string().trim().min(1, 'Work name is required').max(1000),
    ratings: ratingsSchema,
  })).max(5, 'At most 5 works').default([]),
  restrictions: z.string().trim().max(5000).default(''),
  trainingSuggestions: z.string().trim().max(5000).default(''),
  nextWorkPlan: z.string().trim().max(5000).default(''),
  nextStrategy: z.string().trim().max(5000).default(''),
  teamMateOrder: z.array(z.string().trim().min(1).max(150)).max(50).default([]),
});

export const competenciesSchema = z.object({
  items: z.array(z.object({
    label: z.string().trim().min(1).max(200),
    selfAppraisal: z.number().min(0, 'Percent must be 0-100').max(100, 'Percent must be 0-100'),
    officerComment: z.string().trim().max(2000).default(''),
  })).max(20).default([]),
  overall: z.number().min(0, 'Percent must be 0-100').max(100, 'Percent must be 0-100').nullable().default(null),
  overallComment: z.string().trim().max(2000).default(''),
});

const leaveBucket = z.object({
  casual: z.number().min(0).max(366).default(0),
  sick: z.number().min(0).max(366).default(0),
  proposal: z.number().min(0).max(366).default(0),
});

export const leaveStatusSchema = z.object({
  opening: leaveBucket.default({ casual: 0, sick: 0, proposal: 0 }),
  claimed: leaveBucket.default({ casual: 0, sick: 0, proposal: 0 }),
  closing: leaveBucket.default({ casual: 0, sick: 0, proposal: 0 }),
});

export const PROPOSAL_ITEM_KEYS = ['prop_report', 'review', 'field_measurement', 'excel_development', 'payment_followup'] as const;

export const proposalReportSchema = z.object({
  items: z.array(z.object({
    key: z.enum(PROPOSAL_ITEM_KEYS),
    label: z.string().trim().max(200).default(''),
    done: z.boolean().default(false),
    withinTime: z.boolean().nullable().default(null),
    timeLine: z.string().trim().max(200).default(''),
  })).max(10).default([]),
});

export const listsSchema = z.object({
  entries: z.array(z.object({
    from: z.string().trim().max(5000).default(''),
    to: z.string().trim().max(5000).default(''),
  })).max(10).default([]),
});

export const punctualitySchema = z.object({
  status: z.string().trim().max(2000).default(''),
  bottomLineImprovement: z.string().trim().max(5000).default(''),
});

export const signaturesSchema = z.object({
  employee: z.string().trim().max(150).default(''),
  immediateSuperior: z.string().trim().max(150).default(''),
});

export const APPRAISAL_SECTION_SCHEMAS = {
  employee_data: employeeDataSchema,
  works: worksSchema,
  competencies: competenciesSchema,
  leave_status: leaveStatusSchema,
  proposal_report: proposalReportSchema,
  lists: listsSchema,
  punctuality: punctualitySchema,
  signatures: signaturesSchema,
} as const;

export type AppraisalSection = keyof typeof APPRAISAL_SECTION_SCHEMAS;

export const APPRAISAL_SECTIONS = Object.keys(APPRAISAL_SECTION_SCHEMAS) as AppraisalSection[];

/** Validate one section payload; throws a 400 AppError with the first issue when invalid. */
export function validateSectionPayload(section: string, payload: unknown) {
  const schema = APPRAISAL_SECTION_SCHEMAS[section as AppraisalSection];
  if (!schema) throw new AppError(400, `Unknown appraisal section: ${section}`);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : 'payload';
    throw new AppError(400, `${section}: ${where} ${issue?.message ?? 'is invalid'}`);
  }
  return parsed.data;
}

export type CreateAppraisalInput = z.infer<typeof createAppraisalSchema>;
export type UpdateAppraisalInput = z.infer<typeof updateAppraisalSchema>;
export type ListAppraisalsInput = z.infer<typeof listAppraisalSchema>;
