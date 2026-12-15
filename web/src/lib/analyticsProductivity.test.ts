import { describe, expect, it } from 'vitest';
import { buildProductivityTrend, getProductivityUserIds, getProductivityUserNames } from './analyticsProductivity';

describe('buildProductivityTrend', () => {
  it('transforms per-user dailyBreakdown rows into sorted date-indexed series', () => {
    const result = buildProductivityTrend([
      {
        userId: 'user-1',
        tasksCompleted: 3,
        dailyBreakdown: [
          { date: '2026-12-03', completed: 1, hours: 2 },
          { date: '2026-12-01', completed: 2, hours: 4 },
        ],
      },
    ]);

    expect(result).toEqual({
      users: ['user-1'],
      data: [
        { date: '2026-12-01', 'user-1': 2 },
        { date: '2026-12-03', 'user-1': 1 },
      ],
    });
  });

  it('tolerates missing days and uses completed rather than hours', () => {
    const result = buildProductivityTrend([
      {
        userId: 'user-1',
        dailyBreakdown: [
          { date: '2026-12-01', completed: 2, hours: 8 },
          { date: '2026-12-03', completed: 1, hours: 3 },
        ],
      },
      {
        userId: 'user-2',
        dailyBreakdown: [
          { date: '2026-12-01', completed: 4, hours: 1 },
          { date: '2026-12-02', completed: 3, hours: 7 },
        ],
      },
    ], 'user-1');

    expect(result.users).toEqual(['user-1']);
    expect(result.data).toEqual([
      { date: '2026-12-01', 'user-1': 2 },
      { date: '2026-12-03', 'user-1': 1 },
    ]);
  });

  it('checks shared-date null filling across users in all-user mode', () => {
    const result = buildProductivityTrend([
      { userId: 'user-1', dailyBreakdown: [{ date: '2026-12-01', completed: 2 }] },
      { userId: 'user-2', dailyBreakdown: [{ date: '2026-12-02', completed: 3 }] },
    ]);

    expect(result.data).toEqual([
      { date: '2026-12-01', 'user-1': 2, 'user-2': null },
      { date: '2026-12-02', 'user-1': null, 'user-2': 3 },
    ]);
  });

  it('accepts the single per-user response returned for a selected userId', () => {
    const result = buildProductivityTrend({
      userId: 'user-1',
      dailyBreakdown: [{ date: '2026-12-01', completed: 2, hours: 5 }],
    }, 'user-1');

    expect(result).toEqual({
      users: ['user-1'],
      data: [{ date: '2026-12-01', 'user-1': 2 }],
    });
  });

  it('returns the top five users in all-user mode', () => {
    const input = Array.from({ length: 6 }, (_, index) => ({
      userId: `user-${index + 1}`,
      tasksCompleted: index + 1,
      dailyBreakdown: [{ date: '2026-12-01', completed: index + 1 }],
    }));

    const result = buildProductivityTrend(input);

    expect(result.users).toHaveLength(5);
    expect(result.users).toEqual(['user-6', 'user-5', 'user-4', 'user-3', 'user-2']);
    expect(result.users).not.toContain('user-1');
  });

  it('returns only the selected user when selectedUserId is set', () => {
    const input = Array.from({ length: 6 }, (_, index) => ({
      userId: `user-${index + 1}`,
      tasksCompleted: index + 1,
      dailyBreakdown: [{ date: '2026-12-01', completed: index + 1 }],
    }));

    const result = buildProductivityTrend(input, 'user-1');

    expect(result.users).toEqual(['user-1']);
    expect(result.data).toEqual([{ date: '2026-12-01', 'user-1': 1 }]);
  });

  it('returns empty output for unrelated or empty responses', () => {
    expect(buildProductivityTrend(undefined)).toEqual({ data: [], users: [] });
    expect(buildProductivityTrend({ users: [], dates: [], series: {} })).toEqual({ data: [], users: [] });
  });
});

describe('getProductivityUserIds', () => {
  it('extracts unique user IDs from all-user or single-user responses', () => {
    expect(getProductivityUserIds([
      { userId: 'user-1' },
      { userId: 'user-1' },
      { userId: 'user-2' },
    ])).toEqual(['user-1', 'user-2']);
    expect(getProductivityUserIds({ userId: 'user-1' })).toEqual(['user-1']);
  });
});

describe('getProductivityUserNames', () => {
  it('maps user IDs to display names when the API provides them', () => {
    expect(getProductivityUserNames([
      { userId: 'user-1', firstName: 'Ada', lastName: 'Lovelace' },
      { userId: 'user-2', firstName: 'Grace' },
      { userId: 'user-3' },
    ])).toEqual({ 'user-1': 'Ada Lovelace', 'user-2': 'Grace' });
  });
});
