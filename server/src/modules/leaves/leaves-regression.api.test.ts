// Regression tests for the leave-module 500s caused by MySQL DATE columns arriving as
// JS Date objects:
//   * "date IN ()"            -> SQL syntax error when the date list came out empty
//   * "year = NaN"            -> Unknown column error from yearOf(<invalid date>)
// The helpers now normalise Date | string input, so both paths are covered here.
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { app, createUser, loginAs, authHeader, futureDate } from '../../test/helpers.js';
import db from '../../db/index.js';

async function applyLeave(token: string, startOffset: number, endOffset: number) {
  const res = await request(app)
    .post('/api/v1/leaves')
    .set(authHeader(token))
    .send({ type: 'casual', startDate: futureDate(startOffset), endDate: futureDate(endOffset), reason: 'regression' });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('leave date handling (regression)', () => {
  it('rejects an inverted date range instead of writing broken rows', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app)
      .post('/api/v1/leaves')
      .set(authHeader(token))
      .send({ type: 'casual', startDate: futureDate(20), endDate: futureDate(10), reason: 'inverted' });
    expect(res.status).toBe(400);
  });

  it('rejects a past start date', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app)
      .post('/api/v1/leaves')
      .set(authHeader(token))
      .send({ type: 'casual', startDate: futureDate(-10), endDate: futureDate(-5), reason: 'past' });
    expect(res.status).toBe(400);
  });

  it('cancels a pending leave (exercises the IN (...) date update)', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    const id = await applyLeave(token, 30, 32);

    // This is the request that used to 500 with "syntax error near ')'".
    const cancelled = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
  });

  it('cancels a single-day leave', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    const id = await applyLeave(token, 40, 40);
    const cancelled = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
  });

  it('approves a leave without a NaN year (leave_year is stored as a number)', async () => {
    const director = await createUser({ role: 'director' });
    const employee = await createUser();
    const directorToken = (await loginAs(director.email, 'Password123!')).token;
    const employeeToken = (await loginAs(employee.email, 'Password123!')).token;

    const id = await applyLeave(employeeToken, 50, 52);
    const leaveYear = Number(futureDate(50).slice(0, 4));

    // This is the request that used to 500 with "Unknown column 'NaN' in 'where clause'".
    const approved = await request(app)
      .post(`/api/v1/leaves/${id}/review`)
      .set(authHeader(directorToken))
      .send({ status: 'approved' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');

    // Check the balance for the year the leave was taken in (futureDate crosses a
    // calendar-year boundary in Nov/Dec, so the current-year balance may be 0).
    const balance = await request(app).get(`/api/v1/leaves/balance?year=${leaveYear}`).set(authHeader(employeeToken));
    expect(balance.status).toBe(200);
    // The balance is derived from the leave year, so a broken year would surface here.
    expect(Number(balance.body.totalUsed)).toBeGreaterThan(0);
    expect(Number(balance.body.casual?.used ?? balance.body.balances?.casual?.used ?? 0)).toBeGreaterThan(0);
  });

  it('rejects cancelling an already cancelled leave', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    const id = await applyLeave(token, 60, 61);
    expect((await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(token))).status).toBe(200);
    const again = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(token));
    expect(again.status).toBe(409);
  });

  it('prevents an employee from cancelling someone else’s leave', async () => {
    const owner = await createUser();
    const other = await createUser();
    const ownerToken = (await loginAs(owner.email, 'Password123!')).token;
    const otherToken = (await loginAs(other.email, 'Password123!')).token;
    const id = await applyLeave(ownerToken, 70, 71);

    const res = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(otherToken));
    expect(res.status).toBe(403);
  });

  it('excludes cancelled dates from the leave balance', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    // Approved 3-day leave (Tue 2025-04-01 .. Thu 2025-04-03) with one date cancelled.
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration, cancelled_dates, leave_year) VALUES (?, ?, 'casual', 'approved', '2025-04-01', '2025-04-03', 'full_day', ?, 2025)"
    ).run(randomUUID(), user.id, JSON.stringify(['2025-04-02']));

    const balance = await request(app).get('/api/v1/leaves/balance?year=2025').set(authHeader(token));
    expect(balance.status).toBe(200);
    // 2 remaining working days, not 3.
    expect(Number(balance.body.totalUsed)).toBe(2);
    // The per-type breakdown must agree with the total.
    expect(Number(balance.body.balances.casual.used)).toBe(2);
  });

  it('counts half days as 0.5 in the per-type breakdown and the total', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    // Half-day leave (Mon 2025-04-07) and a full-day leave (Tue 2025-04-08).
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration, leave_year) VALUES (?, ?, 'sick', 'approved', '2025-04-07', '2025-04-07', 'half_day', 2025)"
    ).run(randomUUID(), user.id);
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration, leave_year) VALUES (?, ?, 'sick', 'approved', '2025-04-08', '2025-04-08', 'full_day', 2025)"
    ).run(randomUUID(), user.id);

    const balance = await request(app).get('/api/v1/leaves/balance?year=2025').set(authHeader(token));
    expect(balance.status).toBe(200);
    expect(Number(balance.body.balances.sick.used)).toBe(1.5);
    expect(Number(balance.body.totalUsed)).toBe(1.5);
  });

  it('charges leave to its leave year, not the calendar year it overlaps', async () => {
    const user = await createUser();
    const { token } = await loginAs(user.email, 'Password123!');
    // Leave year 2025 spanning into 2026: only 2025's balance may be charged.
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration, leave_year) VALUES (?, ?, 'casual', 'approved', '2025-12-29', '2026-01-02', 'full_day', 2025)"
    ).run(randomUUID(), user.id);

    const balance = await request(app).get('/api/v1/leaves/balance?year=2026').set(authHeader(token));
    expect(balance.status).toBe(200);
    expect(Number(balance.body.totalUsed)).toBe(0);
    expect(Number(balance.body.balances.casual.used)).toBe(0);
  });

  it('keeps previously cancelled dates when cancelling more dates', async () => {
    const director = await createUser({ role: 'director' });
    const employee = await createUser();
    const directorToken = (await loginAs(director.email, 'Password123!')).token;
    const employeeToken = (await loginAs(employee.email, 'Password123!')).token;

    const id = await applyLeave(employeeToken, 90, 92);
    await request(app).post(`/api/v1/leaves/${id}/review`).set(authHeader(directorToken)).send({ status: 'approved' }).expect(200);

    const first = futureDate(90);
    const second = futureDate(91);
    const c1 = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(directorToken)).send({ cancelledDates: [first] });
    expect(c1.status).toBe(200);
    const c2 = await request(app).post(`/api/v1/leaves/${id}/cancel`).set(authHeader(directorToken)).send({ cancelledDates: [second] });
    expect(c2.status).toBe(200);
    // The second cancel must merge with the first, not drop it.
    expect(c2.body.cancelledDates).toEqual([first, second].sort());
  });
});
