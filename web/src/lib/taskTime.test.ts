import { describe, expect, it } from 'vitest';
import { formatDurationHours, formatTaskDateTime, formatTaskDuration, getTaskDurationHours } from './taskTime';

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
