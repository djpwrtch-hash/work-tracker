import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ManagerDashboardPanel } from './charts';

describe('ManagerDashboardPanel', () => {
  it('renders populated attendance, deadlines, workload, and approval data from the backend response', () => {
    const html = renderToStaticMarkup(
      createElement(ManagerDashboardPanel, {
        data: {
          teamSize: 2,
          teamAttendanceToday: { present: 3, absent: 1, leave: 1 },
          pendingApprovals: { tasks: 1, leaves: 2, reports: 4 },
          teamWorkload: [
            { userId: 'user-1', name: 'Ada Lovelace', activeTasks: 4, completedThisWeek: 7 },
          ],
          upcomingDeadlines: [
            { taskId: 'task-1', title: 'Ship Analytics', dueDate: '2026-12-15', assignee: 'Grace Hopper' },
            { taskId: 'task-2', title: 'Review HR report', dueDate: '2026-12-16', assignee: 'Ada Lovelace' },
          ],
        },
      }),
    );

    expect(html).toMatch(/<p[^>]*>2<\/p><p[^>]*>Team Size<\/p>/);
    expect(html).toMatch(/<p[^>]*>3<\/p><p[^>]*>Present Today<\/p>/);
    expect(html).toMatch(/<p[^>]*>7<\/p><p[^>]*>Pending Approvals<\/p>/);
    expect(html).toMatch(/<p[^>]*>2<\/p><p[^>]*>Upcoming Deadlines<\/p>/);
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('4');
    expect(html).toContain('7');
    expect(html).toContain('Ship Analytics');
    expect(html).toContain('Assignee: Grace Hopper');
    expect(html).toContain('Review HR report');
    expect(html).toContain('Assignee: Ada Lovelace');
    expect(html).toContain('Dec 15');
    expect(html).toContain('Dec 16');
  });

  it('renders safe empty states when optional sections are empty', () => {
    expect(() => renderToStaticMarkup(createElement(ManagerDashboardPanel, { data: {} }))).not.toThrow();
  });
});
