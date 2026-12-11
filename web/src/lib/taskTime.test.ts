import { describe, expect, it } from 'vitest';
import { formatDurationHours, formatTaskDateTime, formatTaskDuration, getProjectDurationHours, getTaskDurationHours } from './taskTime';

describe('getTaskDurationHours', () => {
  it('returns zero for tasks that are not running or completed', () => {
    expect(getTaskDurationHours({ status: 'pending' })).toBe(0);
    expect(getTaskDurationHours({ status: 'cancelled' })).toBe(0);
  });

  it('calculates live elapsed hours for an in-progress task', () => {
    const startedAt = '2026-12-09T09:00:00Z';
    const now = new Date('2026-12-09T10:30:00Z');
    expect(getTaskDurationHours({ status: 'in_progress', startedAt }, now)).toBe(1.5);
  });

  it('supports server UTC timestamps without timezone suffixes', () => {
    const startedAt = '2026-12-09 09:00:00';
    const now = new Date('2026-12-09T10:00:00Z');
    expect(getTaskDurationHours({ status: 'in_progress', startedAt }, now)).toBe(1);
  });

  it('uses recorded actual hours for a completed task', () => {
    expect(getTaskDurationHours({ status: 'completed', actualHours: 2.25 }, new Date())).toBe(2.25);
  });

  it('falls back to completed minus started when actual hours is absent', () => {
    expect(getTaskDurationHours({
      status: 'completed',
      startedAt: '2026-12-09T09:00:00Z',
      completedAt: '2026-12-09T11:15:00Z',
    })).toBe(2.25);
  });

  it('does not return negative durations', () => {
    expect(getTaskDurationHours({
      status: 'in_progress',
      startedAt: '2026-12-09T12:00:00Z',
    }, new Date('2026-12-09T11:00:00Z'))).toBe(0);
  });

  it('adds frozen actual hours when a resumed task is running again', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    expect(getTaskDurationHours({ status: 'in_progress', startedAt: '2026-12-09T11:30:00Z', actualHours: 2 }, now)).toBe(2.5);
  });

  it('shows only frozen time while a task is on hold', () => {
    expect(getTaskDurationHours({ status: 'on_hold', actualHours: 2.25 }, new Date())).toBe(2.25);
    expect(getTaskDurationHours({ status: 'on_hold' }, new Date())).toBe(0);
  });
});

describe('formatDurationHours', () => {
  it('formats duration as hours, minutes, seconds', () => {
    expect(formatDurationHours(1.5)).toBe('1h 30m 0s');
    expect(formatDurationHours(0)).toBe('0h 0m 0s');
  });
});

describe('formatTaskDuration', () => {
  it('formats a task duration using task fields', () => {
    const startedAt = '2026-12-09T09:00:00Z';
    const now = new Date('2026-12-09T09:00:05Z');
    expect(formatTaskDuration({ status: 'in_progress', startedAt }, now)).toBe('0h 0m 5s');
  });
});

describe('formatTaskDateTime', () => {
  it('returns a dash for empty or invalid values', () => {
    expect(formatTaskDateTime(null)).toBe('-');
    expect(formatTaskDateTime(undefined)).toBe('-');
    expect(formatTaskDateTime('')).toBe('-');
    expect(formatTaskDateTime('not-a-date')).toBe('-');
  });

  it('formats server UTC timestamps without timezone suffixes', () => {
    const out = formatTaskDateTime('2026-12-09 09:30:00');
    expect(out).not.toBe('-');
    expect(out).toContain('2026');
    expect(out).toContain('Dec');
  });

  it('formats ISO timestamps with timezone information', () => {
    const out = formatTaskDateTime('2026-12-09T09:30:00Z');
    expect(out).not.toBe('-');
    expect(out).toContain('2026');
  });

  it('formats Date instances', () => {
    const out = formatTaskDateTime(new Date('2026-12-09T09:30:00Z'));
    expect(out).not.toBe('-');
  });
});

describe('getProjectDurationHours', () => {
  it('returns zero when no task timing is available', () => {
    expect(getProjectDurationHours([])).toBe(0);
    expect(getProjectDurationHours([{}])).toBe(0);
    expect(getProjectDurationHours([{ createdAt: 'not-a-date' }])).toBe(0);
  });

  it('measures project time from first task assignment to project completion', () => {
    const tasks = [
      { createdAt: '2026-12-01T09:00:00Z', assignedAt: '2026-12-01T09:15:00Z', startedAt: '2026-12-01T09:16:00Z' },
      { createdAt: '2026-12-02T09:00:00Z', assignedAt: '2026-12-02T09:30:00Z' },
      { createdAt: '2026-12-03T09:00:00Z' },
    ];
    const projectCompletedAt = '2026-12-03T11:00:00Z';
    // first assigned 2026-12-01 09:15 UTC to completed 2026-12-03 11:00 UTC = 49.75 hours
    expect(getProjectDurationHours(tasks, projectCompletedAt)).toBeCloseTo(49.75, 5);
  });

  it('uses earliest assigned time when no explicit project completion exists (live in-progress)', () => {
    const tasks = [
      { createdAt: '2026-12-09T08:00:00Z', assignedAt: '2026-12-09T09:00:00Z' },
      { createdAt: '2026-12-09T08:30:00Z', assignedAt: '2026-12-09T09:30:00Z' },
    ];
    const now = new Date('2026-12-09T11:00:00Z');
    expect(getProjectDurationHours(tasks, null, now)).toBe(2);
  });

  it('never returns negative durations', () => {
    const tasks = [{ createdAt: '2026-12-09T12:00:00Z', assignedAt: '2026-12-09T12:00:00Z' }];
    const projectCompletedAt = '2026-12-09T11:00:00Z';
    expect(getProjectDurationHours(tasks, projectCompletedAt)).toBe(0);
  });

  it('falls back from assignedAt to startedAt to createdAt', () => {
    expect(getProjectDurationHours([{ startedAt: '2026-12-09T09:00:00Z' }], '2026-12-09T10:00:00Z')).toBe(1);
    expect(getProjectDurationHours([{ createdAt: '2026-12-09T09:00:00Z' }], '2026-12-09T10:00:00Z')).toBe(1);
  });
});
