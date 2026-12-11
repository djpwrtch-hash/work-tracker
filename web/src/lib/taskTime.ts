import { parseServerTime } from './utils';

export type TaskTimeFields = {
  status?: string | null;
  startedAt?: string | Date | null;
  completedAt?: string | Date | null;
  actualHours?: number | string | null;
  createdAt?: string | Date | null;
};

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function getTaskDurationHours(task: TaskTimeFields, now: Date = new Date()): number {
  if (task.status === 'in_progress') {
    const startedAt = parseServerTime(task.startedAt ?? task.createdAt ?? null);
    if (!startedAt) return 0;
    // Time accrued before an on-hold pause is kept in actualHours.
    const accrued = finiteNumber(task.actualHours) ?? 0;
    return Math.max(0, accrued + (now.getTime() - startedAt.getTime()) / 3_600_000);
  }

  if (task.status === 'on_hold') {
    // Frozen while paused: only the time recorded before the pause counts.
    return Math.max(0, finiteNumber(task.actualHours) ?? 0);
  }

  if (task.status === 'completed') {
    const recordedHours = finiteNumber(task.actualHours);
    if (recordedHours !== null) return Math.max(0, recordedHours);

    const startedAt = parseServerTime(task.startedAt ?? task.createdAt ?? null);
    const completedAt = parseServerTime(task.completedAt ?? null);
    if (!startedAt || !completedAt) return 0;
    return Math.max(0, (completedAt.getTime() - startedAt.getTime()) / 3_600_000);
  }

  return 0;
}

export function formatDurationHours(hours: number | null | undefined): string {
  const totalSeconds = Math.max(0, Math.floor((finiteNumber(hours) ?? 0) * 3600));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}h ${m}m ${s}s`;
}

export function formatTaskDuration(task: TaskTimeFields, now: Date = new Date()): string {
  return formatDurationHours(getTaskDurationHours(task, now));
}

export function formatTaskDateTime(value: string | Date | null | undefined): string {
  const parsed = parseServerTime(value);
  if (!parsed) return '-';
  return parsed.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type ProjectTimeFields = {
  assignedAt?: string | Date | null;
  startedAt?: string | Date | null;
  createdAt?: string | Date | null;
};

// Project (team) task time: wall-clock elapsed from when the first task was
// assigned to when the project was completed. Falls back to `now` while the
// project is still in progress. Returns 0 when no task timing is available.
export function getProjectDurationHours(
  tasks: ProjectTimeFields[],
  projectCompletedAt: string | Date | null = null,
  now: Date = new Date(),
): number {
  const taskStarts = tasks
    .map((task) => parseServerTime(task.assignedAt ?? task.startedAt ?? task.createdAt ?? null))
    .filter((date): date is Date => !!date);
  if (taskStarts.length === 0) return 0;

  const firstStartedAt = taskStarts.reduce((min, date) => (date.getTime() < min.getTime() ? date : min), taskStarts[0]!);
  const projectEnd = parseServerTime(projectCompletedAt ?? null) ?? now;
  return Math.max(0, (projectEnd.getTime() - firstStartedAt.getTime()) / 3_600_000);
}
