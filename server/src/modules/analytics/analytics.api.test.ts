import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import db from '../../db/index.js';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';

async function leaveTotals(token: string, year: number): Promise<Record<string, number>> {
  const res = await request(app)
    .get(`/api/v1/analytics/leave-usage?year=${year}`)
    .set(authHeader(token))
    .set('Cache-Control', 'no-cache');
  expect(res.status).toBe(200);
  return res.body.totals as Record<string, number>;
}

describe('analytics leave usage', () => {
  const year = new Date().getUTCFullYear();

  const workingDate = (month: number, day: number): string => {
    const d = new Date(Date.UTC(year, month, day));
    while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };

  const nextWorkingDate = (date: string): string => {
    const d = new Date(`${date}T00:00:00Z`);
    do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0);
    return d.toISOString().slice(0, 10);
  };

  it('counts a half-day leave as 0.5', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const emp = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');

    const before = await leaveTotals(token, year);
    const date = workingDate(5, 10);
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration) VALUES (?, ?, 'casual', 'approved', ?, ?, 'half_day')"
    ).run(randomUUID(), emp.id, date, date);

    const after = await leaveTotals(token, year);
    expect((after.casual ?? 0) - (before.casual ?? 0)).toBeCloseTo(0.5, 2);
  });

  it('skips cancelled dates in an approved leave', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const emp = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');

    const before = await leaveTotals(token, year);
    const first = workingDate(5, 17);
    const second = nextWorkingDate(first);
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, cancelled_dates) VALUES (?, ?, 'sick', 'approved', ?, ?, ?)"
    ).run(randomUUID(), emp.id, first, second, JSON.stringify([first]));

    const after = await leaveTotals(token, year);
    // Only the non-cancelled working date counts.
    expect((after.sick ?? 0) - (before.sick ?? 0)).toBeCloseTo(1, 2);
  });
});
