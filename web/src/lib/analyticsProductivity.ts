export type ProductivityTrendPoint = {
  date: string;
} & Record<string, string | number | null>;

export type ProductivityTrend = {
  data: ProductivityTrendPoint[];
  users: string[];
};

type NormalizedProductivityUser = {
  id: string;
  totalCompleted: number;
  daily: Map<string, number>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function normalizeDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|[ T])/.exec(value.trim());
  return match?.[1] ?? null;
}

function getProductivityRows(input: unknown): Record<string, unknown>[] {
  if (Array.isArray(input)) return input.filter(isRecord);
  if (isRecord(input) && ('dailyBreakdown' in input || 'userId' in input)) return [input];
  return [];
}

function normalizeProductivityRows(input: unknown): NormalizedProductivityUser[] {
  const users = new Map<string, NormalizedProductivityUser>();

  for (const row of getProductivityRows(input)) {
    if (typeof row.userId !== 'string' && typeof row.userId !== 'number') continue;
    const id = String(row.userId).trim();
    if (!id) continue;

    const existing = users.get(id) ?? { id, totalCompleted: 0, daily: new Map<string, number>() };
    const breakdown = Array.isArray(row.dailyBreakdown) ? row.dailyBreakdown : [];

    for (const point of breakdown) {
      if (!isRecord(point)) continue;
      const date = normalizeDate(point.date);
      if (!date) continue;
      const completed = finiteNumber(point.completed);
      existing.daily.set(date, (existing.daily.get(date) ?? 0) + completed);
    }

    const recordedCompleted = [...existing.daily.values()].reduce((sum, value) => sum + value, 0);
    existing.totalCompleted = finiteNumber(row.tasksCompleted ?? recordedCompleted);
    users.set(id, existing);
  }

  return [...users.values()];
}

/**
 * Convert AnalyticsService.productivity() per-user `dailyBreakdown` rows into
 * the date-indexed, multi-series shape consumed by ProductivityTrendChart.
 *
 * With no selected user, return the five users with the most completed tasks.
 * With a selected user, return only that user's series. Missing per-user values
 * on a shared date are represented as `null`.
 */
export function buildProductivityTrend(input: unknown, selectedUserId = ''): ProductivityTrend {
  const allUsers = normalizeProductivityRows(input);
  const rankedUsers = [...allUsers].sort((a, b) => b.totalCompleted - a.totalCompleted || a.id.localeCompare(b.id));
  const visibleUsers = selectedUserId
    ? allUsers.filter((user) => user.id === selectedUserId)
    : rankedUsers.slice(0, 5);

  const dates = [...new Set(visibleUsers.flatMap((user) => [...user.daily.keys()]))].sort();
  const data = dates.map((date) => {
    const row: ProductivityTrendPoint = { date };
    for (const user of visibleUsers) row[user.id] = user.daily.get(date) ?? null;
    return row;
  });

  return { data, users: visibleUsers.map((user) => user.id) };
}

export function getProductivityUserIds(input: unknown): string[] {
  return [...new Set(getProductivityRows(input).map((row) => String(row.userId ?? '').trim()).filter(Boolean))];
}

/** Human-readable names for productivity rows, keyed by user id. */
export function getProductivityUserNames(input: unknown): Record<string, string> {
  const names: Record<string, string> = {};
  for (const row of getProductivityRows(input)) {
    const id = String(row.userId ?? '').trim();
    if (!id) continue;
    const first = typeof row.firstName === 'string' ? row.firstName : '';
    const last = typeof row.lastName === 'string' ? row.lastName : '';
    const name = `${first} ${last}`.trim();
    if (name) names[id] = name;
  }
  return names;
}
