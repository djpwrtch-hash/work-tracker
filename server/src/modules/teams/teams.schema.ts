import { z } from 'zod';

export const teamNameParamSchema = z.object({
  teamName: z.string().trim().min(1).max(200),
});

const processLineSchema = z.string().trim().min(1).max(500);

export const createTeamSchema = z.object({
  teamName: z.string().trim().min(1).max(200),
  memberIds: z.array(z.string().trim().min(1)).min(1),
  leaderId: z.string().trim().min(1).optional(),
  processes: z.array(processLineSchema).max(100).optional(),
});

export const updateTeamSchema = z.object({
  teamName: z.string().trim().min(1).max(200).optional(), // new name (rename)
  memberIds: z.array(z.string().trim().min(1)).min(1).optional(),
  // null explicitly clears the leader; omitting the key preserves it.
  leaderId: z.string().trim().min(1).nullable().optional(),
  processes: z.array(processLineSchema).max(100).optional(),
}).refine((d) => d.teamName || d.memberIds || d.leaderId !== undefined || d.processes !== undefined, { message: 'Nothing to update' });

export const addMembersSchema = z.object({
  userIds: z.array(z.string().trim().min(1)).min(1, 'At least one user ID is required'),
});

export const removeMembersSchema = z.object({
  userIds: z.array(z.string().trim().min(1)).min(1, 'At least one user ID is required'),
});

export const projectStatusSchema = z.object({
  status: z.enum(['active', 'completed']),
});

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
export type ProjectStatusInput = z.infer<typeof projectStatusSchema>;
