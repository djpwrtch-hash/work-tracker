import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';
import db from '../../db/index.js';
import { getISTNow, getISTDate, getISTDateFromISO, parseUTC, endOfBusinessDate } from '../../lib/time.js';
import { AttendanceService } from './attendance.service.js';
import { monthlyQuerySchema } from './attendance.schema.js';

const LOC = {
  latitude: 20.2961,
  longitude: 85.8245,
  accuracy: 25,
  locationCapturedAt: new Date().toISOString(),
};

describe('POST /api/v1/attendance/check-in', () => {
  it('checks in with location and persists it', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');

    const res = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({
      status: 'present',
      ...LOC,
    });
    expect(res.status).toBe(201);

    const today = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(today.status).toBe(200);
    expect(Number(today.body.latitude)).toBeCloseTo(LOC.latitude, 4);
    expect(Number(today.body.longitude)).toBeCloseTo(LOC.longitude, 4);
  });

  it('rejects a second check-in on the same day with 409', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const first = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });
    expect(second.status).toBe(409);
  });

  it('rejects invalid latitude with 400', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app)
      .post('/api/v1/attendance/check-in')
      .set(authHeader(token))
      .send({ status: 'present', latitude: 999, longitude: 10 });
    expect(res.status).toBe(400);
  });

  it('rejects latitude without longitude with 400', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app)
      .post('/api/v1/attendance/check-in')
      .set(authHeader(token))
      .send({ status: 'present', latitude: 20.2961 });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/attendance/check-out', () => {
  it('checks out with location and merges it into today', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });

    const out = await request(app).post('/api/v1/attendance/check-out').set(authHeader(token)).send({ ...LOC });
    expect(out.status).toBe(200);

    const today = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(Number(today.body.latitude)).toBeCloseTo(LOC.latitude, 4);
    expect(today.body.logout_time ?? today.body.logoutTime ?? null).not.toBeNull();
  });

  it('rejects check-out without a check-in', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app).post('/api/v1/attendance/check-out').set(authHeader(token)).send({});
    expect([400, 404, 409]).toContain(res.status);
  });
});

describe('extra work flow', () => {
  it('accepts single-digit-hour times and computes hours correctly', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: getISTNow().toISOString().split('T')[0]!,
      startTime: '9:00',
      endTime: '10:30',
      notes: 'morning slot',
    });
    expect(created.status).toBe(201);
    expect(Number(created.body.hours)).toBeCloseTo(1.5, 2);
  });

  it('rejects end time before start time', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const res = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: getISTNow().toISOString().split('T')[0]!,
      startTime: '9:30',
      endTime: '9:00',
    });
    expect(res.status).toBe(400);
  });

  it('rejects accepting your own extra work', async () => {
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const dirToken = (await loginAs(dir.email, 'Password123!')).token;
    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(dirToken)).send({
      date: getISTNow().toISOString().split('T')[0]!,
      startTime: '09:00',
      endTime: '10:00',
    });
    expect(created.status).toBe(201);
    const res = await request(app).patch(`/api/v1/attendance/extra-work/${created.body.id}/accept`).set(authHeader(dirToken));
    expect(res.status).toBe(403);
  });

  it('employee logs extra work, HR reviews and accepts it', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const dirToken = (await loginAs(dir.email, 'Password123!')).token;

    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: getISTNow().toISOString().split('T')[0]!,
      startTime: '14:00',
      endTime: '17:30',
      notes: 'release work',
    });
    expect(created.status).toBe(201);
    expect(Number(created.body.hours)).toBeCloseTo(3.5, 1);
    expect(created.body.accepted).toBe(false);

    // employee sees own entry; director sees all
    const mine = await request(app).get('/api/v1/attendance/extra-work').set(authHeader(empToken));
    expect(mine.body.entries.length).toBeGreaterThanOrEqual(1);
    expect(mine.body.totalHours).toBeGreaterThanOrEqual(3.5);

    const entryId = created.body.id;
    const accepted = await request(app).patch(`/api/v1/attendance/extra-work/${entryId}/accept`).set(authHeader(dirToken));
    expect(accepted.status).toBe(200);

    // employee cannot delete an accepted entry
    await request(app).delete(`/api/v1/attendance/extra-work/${entryId}`).set(authHeader(empToken)).expect(409);

    // monthly summary includes the hours
    const summary = await request(app).get('/api/v1/attendance/monthly?month=' + (new Date().getMonth() + 1) + '&year=' + new Date().getFullYear()).set(authHeader(empToken));
    expect(Number(summary.body.totalExtraWorkHours)).toBeGreaterThanOrEqual(3.5);

    // director can delete even after acceptance
    await request(app).delete(`/api/v1/attendance/extra-work/${entryId}`).set(authHeader(dirToken)).expect(200);
  });

  it('shows accepted-only extra work on a no-attendance (Sunday) day, kept separate from work/overtime', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const dirToken = (await loginAs(dir.email, 'Password123!')).token;

    const sunday = '2025-01-05'; // Sunday, no attendance row logged
    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: sunday,
      startTime: '10:00',
      endTime: '13:30',
      notes: 'weekend support',
    });
    expect(created.status).toBe(201);
    expect(Number(created.body.hours)).toBeCloseTo(3.5, 2);
    expect(created.body.accepted).toBe(false);

    // Pending: hidden from the day column and from the monthly extra-work total.
    const before = await request(app).get('/api/v1/attendance/my').query({ startDate: sunday, endDate: sunday, limit: 50 }).set(authHeader(empToken));
    expect((before.body.records ?? []).some((r: any) => r.date === sunday)).toBe(false);
    const beforeMonthly = await request(app).get('/api/v1/attendance/monthly?year=2025&month=1').set(authHeader(empToken));
    expect(Number(beforeMonthly.body.totalExtraWorkHours)).toBe(0);

    // HR accepts it.
    await request(app).patch(`/api/v1/attendance/extra-work/${created.body.id}/accept`).set(authHeader(dirToken)).expect(200);

    // Accepted: a row exists for that day with ONLY extra work populated.
    const after = await request(app).get('/api/v1/attendance/my').query({ startDate: sunday, endDate: sunday, limit: 50 }).set(authHeader(empToken));
    const row = (after.body.records ?? []).find((r: any) => r.date === sunday);
    expect(row).toBeTruthy();
    expect(Number(row.extra_work_hours)).toBeCloseTo(3.5, 2);
    expect(row.status).toBeNull();
    expect(row.login_time).toBeNull();
    expect(row.logout_time).toBeNull();
    expect(Number(row.working_hours ?? 0)).toBe(0);
    expect(Number(row.overtime_hours ?? 0)).toBe(0);

    // Monthly extra work accumulates; working/overtime stay untouched.
    const afterMonthly = await request(app).get('/api/v1/attendance/monthly?year=2025&month=1').set(authHeader(empToken));
    expect(Number(afterMonthly.body.totalExtraWorkHours)).toBeCloseTo(3.5, 2);
    expect(Number(afterMonthly.body.totalWorkingHours)).toBe(0);
    expect(Number(afterMonthly.body.totalOvertimeHours)).toBe(0);

    // The per-person attendance sheet shows the same accepted row.
    const history = await request(app).get(`/api/v1/attendance/history/${emp.id}?year=2025&month=1`).set(authHeader(dirToken));
    const hRow = (history.body.records ?? []).find((r: any) => r.date === sunday);
    expect(hRow).toBeTruthy();
    expect(Number(hRow.extra_work_hours)).toBeCloseTo(3.5, 2);
    expect(Number(history.body.totalExtraWorkHours)).toBeCloseTo(3.5, 2);

    await request(app).delete(`/api/v1/attendance/extra-work/${created.body.id}`).set(authHeader(dirToken)).expect(200);
  });

  it('shows accepted extra work on a declared holiday as an extra-work-only row by default', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const dirToken = (await loginAs(dir.email, 'Password123!')).token;

    // Declaring a holiday creates an attendance row with status 'holiday' for
    // affected users. That row is hidden by default, so it must not swallow the
    // accepted extra work logged for the same date.
    const holiday = '2025-02-14';
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, pause_minutes) VALUES (?, ?, ?, 'holiday', 0)"
    ).run(randomUUID(), emp.id, holiday);

    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: holiday,
      startTime: '10:00',
      endTime: '12:30',
    });
    expect(created.status).toBe(201);
    await request(app).patch(`/api/v1/attendance/extra-work/${created.body.id}/accept`).set(authHeader(dirToken)).expect(200);

    // Default view hides the holiday row but still surfaces the extra work as a
    // blank row carrying only extra_work_hours.
    const defList = await request(app).get('/api/v1/attendance/my')
      .query({ startDate: holiday, endDate: holiday, limit: 50 })
      .set(authHeader(empToken));
    const defRows = (defList.body.records ?? []).filter((r: any) => r.date === holiday);
    expect(defRows).toHaveLength(1);
    expect(defRows[0].status).toBeNull();
    expect(Number(defRows[0].extra_work_hours)).toBeCloseTo(2.5, 2);
    expect(Number(defRows[0].working_hours ?? 0)).toBe(0);
    expect(Number(defRows[0].overtime_hours ?? 0)).toBe(0);

    // With holidays shown, the holiday row itself carries the hours once.
    const incList = await request(app).get('/api/v1/attendance/my')
      .query({ startDate: holiday, endDate: holiday, limit: 50, includeHolidays: 'true' })
      .set(authHeader(empToken));
    const incRows = (incList.body.records ?? []).filter((r: any) => r.date === holiday);
    expect(incRows).toHaveLength(1);
    expect(incRows[0].status).toBe('holiday');
    expect(Number(incRows[0].extra_work_hours)).toBeCloseTo(2.5, 2);

    // The per-person history sheet follows the same rule.
    const histDef = await request(app).get(`/api/v1/attendance/history/${emp.id}?year=2025&month=2`).set(authHeader(dirToken));
    const histDefRows = (histDef.body.records ?? []).filter((r: any) => r.date === holiday);
    expect(histDefRows).toHaveLength(1);
    expect(histDefRows[0].status).toBeNull();
    expect(Number(histDefRows[0].extra_work_hours)).toBeCloseTo(2.5, 2);
    expect(Number(histDef.body.totalExtraWorkHours)).toBeCloseTo(2.5, 2);

    const histInc = await request(app).get(`/api/v1/attendance/history/${emp.id}?year=2025&month=2&includeHolidays=true`).set(authHeader(dirToken));
    const histIncRows = (histInc.body.records ?? []).filter((r: any) => r.date === holiday);
    expect(histIncRows).toHaveLength(1);
    expect(histIncRows[0].status).toBe('holiday');
    expect(Number(histIncRows[0].extra_work_hours)).toBeCloseTo(2.5, 2);

    await request(app).delete(`/api/v1/attendance/extra-work/${created.body.id}`).set(authHeader(dirToken)).expect(200);
  });

  it('excludes synthetic extra-work-only rows when a status filter is applied', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;
    const dirToken = (await loginAs(dir.email, 'Password123!')).token;

    const sunday = '2025-03-02'; // Sunday, no attendance row logged
    const created = await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: sunday,
      startTime: '10:00',
      endTime: '12:00',
    });
    expect(created.status).toBe(201);
    await request(app).patch(`/api/v1/attendance/extra-work/${created.body.id}/accept`).set(authHeader(dirToken)).expect(200);

    // Without a status filter the synthetic extra-work-only row is visible.
    const all = await request(app).get('/api/v1/attendance/my')
      .query({ startDate: sunday, endDate: sunday, limit: 50 })
      .set(authHeader(empToken));
    expect((all.body.records ?? []).some((r: any) => r.date === sunday)).toBe(true);

    // A NULL-status synthetic row cannot match an explicit status filter, so it
    // must not leak into the list or inflate the pagination total.
    const filtered = await request(app).get('/api/v1/attendance/my')
      .query({ startDate: sunday, endDate: sunday, limit: 50, statuses: 'present' })
      .set(authHeader(empToken));
    expect((filtered.body.records ?? []).some((r: any) => r.date === sunday)).toBe(false);
    expect(filtered.body.total).toBe(0);

    await request(app).delete(`/api/v1/attendance/extra-work/${created.body.id}`).set(authHeader(dirToken)).expect(200);
  });

  it('recalculates monthly standard/overtime instead of returning stale zeros', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    // Completed 10h day in a past month (no monthly_overtime row pre-exists).
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, working_hours, overtime_hours, pause_minutes) VALUES (?, ?, '2025-04-01', 'present', '2025-04-01 09:00:00', '2025-04-01 19:00:00', 10, 2, 0)"
    ).run(randomUUID(), emp.id);

    const summary = await request(app).get('/api/v1/attendance/monthly?year=2025&month=4').set(authHeader(token));
    expect(summary.status).toBe(200);
    expect(Number(summary.body.standardHours)).toBeGreaterThan(0);
    expect(Number(summary.body.totalWorkingHours)).toBeCloseTo(10, 2);
    expect(Number(summary.body.totalOvertimeHours)).toBeCloseTo(
      Math.max(0, 10 - Number(summary.body.standardHours)),
      2,
    );
    expect(Number(summary.body.regularHours)).toBeGreaterThanOrEqual(0);
  });

  it('deducts approved leave from monthly standard hours (full day 8h, half day 4h)', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    const getStandardHours = async () => {
      const res = await request(app).get('/api/v1/attendance/monthly?year=2025&month=4').set(authHeader(token));
      expect(res.status).toBe(200);
      return Number(res.body.standardHours);
    };
    const insertLeave = (startDate: string, endDate: string, duration: string, status = 'approved', cancelledDates?: string[]) =>
      db.prepare(
        'INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration, cancelled_dates) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(randomUUID(), emp.id, 'casual', status, startDate, endDate, duration, cancelledDates ? JSON.stringify(cancelledDates) : null);

    // April 2025 base = all working days (Sundays and applicable holidays excluded).
    const base = await getStandardHours();

    // Two full working days (Tue 2025-04-01, Wed 2025-04-02) → −16h.
    await insertLeave('2025-04-01', '2025-04-02', 'full_day');
    expect(await getStandardHours()).toBeCloseTo(base - 16, 2);

    // Half day (2025-04-03) → −4h more.
    await insertLeave('2025-04-03', '2025-04-03', 'half_day');
    expect(await getStandardHours()).toBeCloseTo(base - 20, 2);

    // Leave covering only a Sunday (2025-04-06) → no further deduction.
    await insertLeave('2025-04-06', '2025-04-06', 'full_day');
    expect(await getStandardHours()).toBeCloseTo(base - 20, 2);

    // Three working days with one cancelled date → only the two remaining days (−16h).
    await insertLeave('2025-04-07', '2025-04-09', 'full_day', 'approved', ['2025-04-08']);
    expect(await getStandardHours()).toBeCloseTo(base - 36, 2);

    // Half day on a Sunday (2025-04-06) → still no deduction.
    await insertLeave('2025-04-06', '2025-04-06', 'half_day');
    expect(await getStandardHours()).toBeCloseTo(base - 36, 2);

    // Pending leave never reduces the standard allowance.
    await insertLeave('2025-04-10', '2025-04-10', 'full_day', 'pending');
    expect(await getStandardHours()).toBeCloseTo(base - 36, 2);
  });

  it('groups attended statuses (work_end, half_day, remote, on_break) as present in monthly and history summaries', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');

    const insertRow = (date: string, status: string) =>
      db.prepare(
        "INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, working_hours, overtime_hours, pause_minutes) VALUES (?, ?, ?, ?, '2025-06-01 09:00:00', '2025-06-01 18:00:00', 8, 0, 0)"
      ).run(randomUUID(), emp.id, date, status);
    await insertRow('2025-06-02', 'work_end');
    await insertRow('2025-06-03', 'half_day');
    await insertRow('2025-06-04', 'remote');
    await insertRow('2025-06-05', 'on_break');
    await insertRow('2025-06-06', 'present');
    await insertRow('2025-06-07', 'absent');
    await insertRow('2025-06-08', 'leave');

    const monthly = await request(app).get('/api/v1/attendance/monthly?year=2025&month=6').set(authHeader(token));
    expect(monthly.status).toBe(200);
    expect(monthly.body.summary.present).toBe(5);
    expect(monthly.body.summary.absent).toBe(1);
    expect(monthly.body.summary.leave).toBe(1);
    // Raw status keys are intentionally retained for clients that read them.
    expect(monthly.body.summary.work_end).toBe(1);
    expect(monthly.body.summary.half_day).toBe(1);
    expect(monthly.body.summary.remote).toBe(1);
    expect(monthly.body.summary.on_break).toBe(1);

    const history = await request(app).get(`/api/v1/attendance/history/${emp.id}?year=2025&month=6`).set(authHeader(dirToken));
    expect(history.status).toBe(200);
    expect(history.body.summary.present).toBe(5);
    expect(history.body.summary.absent).toBe(1);
    expect(history.body.summary.leave).toBe(1);
    expect(history.body.summary.work_end).toBe(1);
    expect(history.body.summary.half_day).toBe(1);
    expect(history.body.summary.remote).toBe(1);
    expect(history.body.summary.on_break).toBe(1);
  });

  it('rejects invalid extra-work payloads', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const empToken = (await loginAs(emp.email, 'Password123!')).token;

    await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: getISTNow().toISOString().split('T')[0]!,
      startTime: '17:00',
      endTime: '14:00',
    }).expect(400);

    await request(app).post('/api/v1/attendance/extra-work').set(authHeader(empToken)).send({
      date: '2999-12-31',
      startTime: '10:00',
      endTime: '12:00',
    }).expect(400);
  });
});

describe('holiday rows in attendance list', () => {
  it('excludes holidays by default and includes them with includeHolidays=true', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');

    const today = getISTNow().toISOString().split('T')[0]!;
    const holidayId = randomUUID();
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, pause_minutes) VALUES (?, ?, ?, 'holiday', 0)"
    ).run(holidayId, emp.id, today);

    // default list excludes the holiday row
    const def = await request(app).get('/api/v1/attendance?limit=50').set(authHeader(dirToken));
    expect(def.status).toBe(200);
    const defHoliday = (def.body.records ?? []).find((r: any) => r.status === 'holiday');
    expect(defHoliday).toBeUndefined();

    // explicit includeHolidays=true returns it
    const inc = await request(app).get('/api/v1/attendance?limit=50&includeHolidays=true').set(authHeader(dirToken));
    const incHoliday = (inc.body.records ?? []).find((r: any) => r.status === 'holiday');
    expect(incHoliday).toBeDefined();

    // filtering by status=holiday also returns it
    const st = await request(app).get('/api/v1/attendance?limit=50&status=holiday').set(authHeader(dirToken));
    const stHoliday = (st.body.records ?? []).find((r: any) => r.status === 'holiday');
    expect(stHoliday).toBeDefined();
  });
});

describe('missed check-out correction flow', () => {
  it('closes a missed check-out even when today already has a checked-out row', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    const istNow = getISTNow();
    istNow.setUTCDate(istNow.getUTCDate() - 1);
    const yesterdayStr = istNow.toISOString().split('T')[0]!;
    const todayStr = getISTNow().toISOString().split('T')[0]!;

    // missed check-out from yesterday, still open
    const staleId = randomUUID();
    await db.prepare(
      'INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(staleId, emp.id, yesterdayStr, 'present', `${yesterdayStr} 09:00:00`, 0);

    // today already exists and is already checked out
    const todayId = randomUUID();
    await db.prepare(
      'INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, pause_minutes) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(todayId, emp.id, todayStr, 'work_end', `${todayStr} 08:00:00`, `${todayStr} 17:00:00`, 0);

    // closing must succeed and close the stale (yesterday) record, not hit today's row
    const checkout = await request(app).post('/api/v1/attendance/check-out').set(authHeader(token)).send({});
    expect(checkout.status).toBe(200);

    const stale = await db.prepare('SELECT logout_time, working_hours, overtime_hours FROM attendance WHERE id = ?').get(staleId) as any;
    expect(stale.logout_time).not.toBeNull();

    // A missed check-out closed the next day is capped at the end of its own
    // date: the row never spans two days.
    const expectedEnd = endOfBusinessDate(yesterdayStr);
    expect(parseUTC(stale.logout_time).getTime()).toBe(expectedEnd.getTime());
    expect(getISTDateFromISO(parseUTC(stale.logout_time).toISOString())).toBe(yesterdayStr);
    expect(Number(stale.working_hours)).toBeLessThanOrEqual(24);
    // Same-day login -> end-of-day difference (times are stored as UTC).
    const loginUtc = parseUTC(`${yesterdayStr} 09:00:00`);
    const expectedHours = Math.round(((expectedEnd.getTime() - loginUtc.getTime()) / 3600000) * 100) / 100;
    expect(Number(stale.working_hours)).toBeCloseTo(expectedHours, 1);
    // Overtime is the same-day excess over 8h, not a two-day figure.
    expect(Number(stale.overtime_hours)).toBeCloseTo(Math.max(0, expectedHours - 8), 1);

    const mine = await request(app).get('/api/v1/attendance/correction-requests/mine').set(authHeader(token));
    expect(mine.body.status).toBe('pending');
    expect(mine.body.staleRecord).toBeNull();
  });

  it('blocks check-in with STALE_ATTENDANCE, auto-sends a permission request on check-out, HR approves, check-in succeeds', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');

    // employee checked in yesterday and never checked out
    const istNow = getISTNow();
    istNow.setUTCDate(istNow.getUTCDate() - 1);
    const yesterdayStr = istNow.toISOString().split('T')[0]!;
    const staleId = randomUUID();
    await db.prepare(
      'INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(staleId, emp.id, yesterdayStr, 'present', `${yesterdayStr} 09:00:00`, 0);

    const blocked = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('STALE_ATTENDANCE');

    const checkout = await request(app).post('/api/v1/attendance/check-out').set(authHeader(token)).send({});
    expect(checkout.status).toBe(200);

    const mine = await request(app).get('/api/v1/attendance/correction-requests/mine').set(authHeader(token));
    expect(mine.body.status).toBe('pending');
    expect(mine.body.staleRecord).toBeNull();

    // check-in is still blocked while approval is pending
    const stillBlocked = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({});
    expect(stillBlocked.status).toBe(409);
    expect(stillBlocked.body.error).toBe('PENDING_APPROVAL');

    const list = await request(app).get('/api/v1/attendance/correction-requests?status=pending').set(authHeader(dirToken));
    const req = list.body.requests.find((r: any) => r.userId === emp.id);
    expect(req).toBeDefined();

    const approved = await request(app).patch(`/api/v1/attendance/correction-requests/${req.id}`).set(authHeader(dirToken)).send({ status: 'approved' });
    expect(approved.status).toBe(200);

    const checkedIn = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({});
    expect(checkedIn.status).toBe(201);
  });

  it('rejects correction-requests endpoints for employees', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    await request(app).get('/api/v1/attendance/correction-requests').set(authHeader(token)).expect(403);
    const fakeId = randomUUID();
    await request(app).patch(`/api/v1/attendance/correction-requests/${fakeId}`).set(authHeader(token)).send({ status: 'approved' }).expect(403);
  });

  it('blocks self-review of a forgot-checkout request and lets another admin approve', async () => {
    const dirA = await createUser({ role: 'director', password: 'Password123!' });
    const dirB = await createUser({ role: 'director', password: 'Password123!' });
    const { token: tokenA } = await loginAs(dirA.email, 'Password123!');
    const { token: tokenB } = await loginAs(dirB.email, 'Password123!');

    const istNow = getISTNow();
    istNow.setUTCDate(istNow.getUTCDate() - 1);
    const yesterdayStr = istNow.toISOString().split('T')[0]!;
    const staleId = randomUUID();
    await db.prepare(
      'INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(staleId, dirA.id, yesterdayStr, 'present', `${yesterdayStr} 09:00:00`, 0);

    const checkout = await request(app).post('/api/v1/attendance/check-out').set(authHeader(tokenA)).send({});
    expect(checkout.status).toBe(200);

    const mine = await request(app).get('/api/v1/attendance/correction-requests/mine').set(authHeader(tokenA));
    expect(mine.body.status).toBe('pending'); // another admin exists, so it is not auto-approved

    const list = await request(app).get('/api/v1/attendance/correction-requests?status=pending').set(authHeader(tokenB));
    const req = list.body.requests.find((r: any) => r.userId === dirA.id);
    expect(req).toBeDefined();

    // forgetter cannot approve their own request
    await request(app).patch(`/api/v1/attendance/correction-requests/${req.id}`).set(authHeader(tokenA)).send({ status: 'approved' }).expect(403);

    // a different director can approve
    const approved = await request(app).patch(`/api/v1/attendance/correction-requests/${req.id}`).set(authHeader(tokenB)).send({ status: 'approved' });
    expect(approved.status).toBe(200);

    const checkedIn = await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenA)).send({});
    expect(checkedIn.status).toBe(201);
  });

  it('auto-approves the forgot-checkout of the last remaining admin', async () => {
    const dir = await createUser({ role: 'hr', password: 'Password123!' });
    const { token } = await loginAs(dir.email, 'Password123!');

    const istNow = getISTNow();
    istNow.setUTCDate(istNow.getUTCDate() - 1);
    const yesterdayStr = istNow.toISOString().split('T')[0]!;
    const staleId = randomUUID();
    await db.prepare(
      'INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(staleId, dir.id, yesterdayStr, 'present', `${yesterdayStr} 09:00:00`, 0);

    const checkout = await request(app).post('/api/v1/attendance/check-out').set(authHeader(token)).send({});
    expect(checkout.status).toBe(200);

    const others = (await db.prepare(
      "SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.name = u.role WHERE r.access_level IN ('director', 'hr') AND u.status = 'active' AND u.id != ?"
    ).get(dir.id)) as any;
    const mine = await request(app).get('/api/v1/attendance/correction-requests/mine').set(authHeader(token));

    if (Number(others?.c ?? 0) === 0) {
      // no other active admin exists, so the request is auto-approved
      expect(mine.body.status).toBe('approved');
      const checkedIn = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({});
      expect(checkedIn.status).toBe(201);
    } else {
      // other admins exist, so this stays pending and needs an outside reviewer
      expect(mine.body.status).toBe('pending');
    }
  });
});

describe('POST /api/v1/attendance/pause-start and /pause-end', () => {
  it('pauses and resumes with location without server errors', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });

    const paused = await request(app).post('/api/v1/attendance/pause-start').set(authHeader(token)).send({ ...LOC });
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('on_break');
    expect(paused.body.pause_start_time ?? paused.body.pauseStartTime).toBeTruthy();
    expect(paused.body.pause_end_time ?? paused.body.pauseEndTime ?? null).toBeNull();

    const today = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(today.body.status).toBe('on_break');

    const resumed = await request(app).post('/api/v1/attendance/pause-end').set(authHeader(token)).send({ ...LOC });
    expect(resumed.status).toBe(200);
    expect(resumed.body.status).toBe('present');
    expect(Number(resumed.body.pause_minutes)).toBeGreaterThanOrEqual(0);

    const after = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(after.body.status).toBe('present');
  });

  it('rejects pause without checking in first', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app).post('/api/v1/attendance/pause-start').set(authHeader(token)).send({ ...LOC });
    expect(res.status).toBe(404);
  });

  it('resuming without an active pause is a no-op', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });

    const res = await request(app).post('/api/v1/attendance/pause-end').set(authHeader(token)).send({ ...LOC });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('present');
  });
});

describe('self-edit of own attendance record', () => {
  it('lets an employee update location fields on their own record', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });

    const mine = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(mine.status).toBe(200);
    const id = mine.body.id;

    const res = await request(app)
      .patch(`/api/v1/attendance/${id}`)
      .set(authHeader(token))
      .send({ latitude: 20.2961, longitude: 85.8245, accuracy: 50, locationCapturedAt: new Date().toISOString() });
    expect(res.status).toBe(200);
    expect(Number(res.body.latitude)).toBeCloseTo(20.2961, 4);
    expect(Number(res.body.longitude)).toBeCloseTo(85.8245, 4);
  });

  it('rejects an employee trying to edit status or working hours', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });

    const mine = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    const id = mine.body.id;

    const res = await request(app).patch(`/api/v1/attendance/${id}`).set(authHeader(token)).send({ workingHours: 8, status: 'work_end' });
    expect(res.status).toBe(403);
  });

  it('blocks an employee from editing another employees attendance', async () => {
    const empA = await createUser({ role: 'employee', password: 'Password123!' });
    const empB = await createUser({ role: 'employee', password: 'Password123!' });
    const { token: tokenA } = await loginAs(empA.email, 'Password123!');
    const { token: tokenB } = await loginAs(empB.email, 'Password123!');
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenA)).send({ status: 'present' });

    const mineA = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenA));
    const id = mineA.body.id;

    // empB tries to PATCH empA's record: rejected because this is empB's session
    const res = await request(app).patch(`/api/v1/attendance/${id}`).set(authHeader(tokenB)).send({ latitude: 12.34, longitude: 56.78 });
    expect(res.status).toBe(403);
  });
});

describe('per-user location isolation', () => {
  it('stores and returns each user\'s coordinates individually, never shared', async () => {
    const empA = await createUser({ role: 'employee', password: 'Password123!' });
    const empB = await createUser({ role: 'employee', password: 'Password123!' });
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const { token: tokenA } = await loginAs(empA.email, 'Password123!');
    const { token: tokenB } = await loginAs(empB.email, 'Password123!');
    const { token: tokenD } = await loginAs(director.email, 'Password123!');

    await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenA)).send({ status: 'present' });
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenB)).send({ status: 'present' });

    const mineA = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenA));
    const mineB = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenB));
    expect(mineA.status).toBe(200);
    expect(mineB.status).toBe(200);
    const idA = mineA.body.id;
    const idB = mineB.body.id;
    expect(idA).not.toBe(idB);

    const coordsA = { latitude: 10.1111, longitude: 20.2222, accuracy: 8, locationCapturedAt: new Date().toISOString() };
    const coordsB = { latitude: 30.3333, longitude: 40.4444, accuracy: 8, locationCapturedAt: new Date().toISOString() };
    const patchA = await request(app).patch(`/api/v1/attendance/${idA}`).set(authHeader(tokenA)).send(coordsA);
    const patchB = await request(app).patch(`/api/v1/attendance/${idB}`).set(authHeader(tokenB)).send(coordsB);
    expect(patchA.status).toBe(200);
    expect(patchB.status).toBe(200);

    // Each user's own record returns their own coords
    const todayA = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenA));
    const todayB = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenB));
    expect(Number(todayA.body.latitude)).toBeCloseTo(10.1111, 4);
    expect(Number(todayA.body.longitude)).toBeCloseTo(20.2222, 4);
    expect(Number(todayB.body.latitude)).toBeCloseTo(30.3333, 4);
    expect(Number(todayB.body.longitude)).toBeCloseTo(40.4444, 4);

    // Director's today-all view keeps the two users' coords separate (rows keyed by user id)
    const todayAll = await request(app).get('/api/v1/attendance/today-all?limit=50').set(authHeader(tokenD));
    expect(todayAll.status).toBe(200);
    const rowA = (todayAll.body ?? []).find((r: any) => r.id === empA.id);
    const rowB = (todayAll.body ?? []).find((r: any) => r.id === empB.id);
    expect(rowA).toBeDefined();
    expect(rowB).toBeDefined();
    expect(Number(rowA.latitude)).toBeCloseTo(10.1111, 4);
    expect(Number(rowA.longitude)).toBeCloseTo(20.2222, 4);
    expect(Number(rowB.latitude)).toBeCloseTo(30.3333, 4);
    expect(Number(rowB.longitude)).toBeCloseTo(40.4444, 4);
  });

  it('admin editing user A leaves user B coords untouched', async () => {
    const empA = await createUser({ role: 'employee', password: 'Password123!' });
    const empB = await createUser({ role: 'employee', password: 'Password123!' });
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const { token: tokenA } = await loginAs(empA.email, 'Password123!');
    const { token: tokenB } = await loginAs(empB.email, 'Password123!');
    const { token: tokenD } = await loginAs(director.email, 'Password123!');

    await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenA)).send({ status: 'present' });
    await request(app).post('/api/v1/attendance/check-in').set(authHeader(tokenB)).send({ status: 'present' });

    const mineA = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenA));
    const mineB = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenB));
    const idA = mineA.body.id;
    const idB = mineB.body.id;

    await request(app).patch(`/api/v1/attendance/${idA}`).set(authHeader(tokenA))
      .send({ latitude: 10.1111, longitude: 20.2222, accuracy: 8, locationCapturedAt: new Date().toISOString() });
    await request(app).patch(`/api/v1/attendance/${idB}`).set(authHeader(tokenB))
      .send({ latitude: 30.3333, longitude: 40.4444, accuracy: 8, locationCapturedAt: new Date().toISOString() });

    // Director edits A only — B must remain unchanged
    const editA = await request(app).patch(`/api/v1/attendance/${idA}`).set(authHeader(tokenD))
      .send({ latitude: 15.5555, longitude: 25.6666, accuracy: 5, locationCapturedAt: new Date().toISOString() });
    expect(editA.status).toBe(200);

    const todayA = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenA));
    const todayB = await request(app).get('/api/v1/attendance/today').set(authHeader(tokenB));
    expect(Number(todayA.body.latitude)).toBeCloseTo(15.5555, 4);
    expect(Number(todayB.body.latitude)).toBeCloseTo(30.3333, 4);
  });
});

describe('monthly overtime engine', () => {
  const insertCompleted = async (userId: string, date: string, hours: number, overtime = Math.max(0, hours - 8), manual = 0) => {
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, working_hours, overtime_hours, overtime_manual, pause_minutes) VALUES (?, ?, ?, 'work_end', ?, ?, ?, ?, ?, 0)"
    ).run(randomUUID(), userId, date, `${date} 09:00:00`, `${date} 19:00:00`, hours, overtime, manual);
  };

  const insertLeave = async (userId: string, date: string, duration: 'full_day' | 'half_day') => {
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration) VALUES (?, ?, 'casual', 'approved', ?, ?, ?)"
    ).run(randomUUID(), userId, date, date, duration);
  };

  it('prorates the current month through the as-of date and uses the full month afterwards', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    await insertCompleted(emp.id, '2025-04-01', 10);
    await insertCompleted(emp.id, '2025-04-02', 9);
    await insertCompleted(emp.id, '2025-04-03', 8);

    // Through 3 April 2025: 3 working days = 24h standard, 27h worked → 3h OT.
    const early = await AttendanceService.calculateMonthlyOvertime(emp.id, 2025, 4, '2025-04-03');
    expect(early.standardHours).toBe(24);
    expect(early.actualHours).toBe(27);
    expect(early.overtimeHours).toBe(3);

    // Whole April 2025: 26 non-Sunday days = 208h standard, so the same work is not OT.
    const full = await AttendanceService.calculateMonthlyOvertime(emp.id, 2025, 4, '2025-05-01');
    expect(full.standardHours).toBe(208);
    expect(full.overtimeHours).toBe(0);
  });

  it('returns zero for a month that has not started yet', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const future = await AttendanceService.calculateMonthlyOvertime(emp.id, 2026, 1, '2025-12-31');
    expect(future.standardHours).toBe(0);
    expect(future.actualHours).toBe(0);
    expect(future.overtimeHours).toBe(0);
  });

  it('does not deduct a full-day leave on a date that was actually worked, but still deducts a half day', async () => {
    const worked = await createUser({ role: 'employee', password: 'Password123!' });
    const idle = await createUser({ role: 'employee', password: 'Password123!' });
    await insertCompleted(worked.id, '2025-04-01', 8);
    await insertLeave(worked.id, '2025-04-01', 'full_day');
    await insertLeave(idle.id, '2025-04-01', 'full_day');

    const workedSummary = await AttendanceService.calculateMonthlyOvertime(worked.id, 2025, 4, '2025-05-01');
    const idleSummary = await AttendanceService.calculateMonthlyOvertime(idle.id, 2025, 4, '2025-05-01');
    expect(workedSummary.standardHours).toBe(208);
    expect(idleSummary.standardHours).toBe(200);

    // A half day still removes 4h even when the employee worked that date.
    await insertLeave(worked.id, '2025-04-02', 'half_day');
    const withHalf = await AttendanceService.calculateMonthlyOvertime(worked.id, 2025, 4, '2025-05-01');
    expect(withHalf.standardHours).toBe(204);
  });

  it('lets a manual overtime value replace that day\'s automatic overtime', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    await insertCompleted(emp.id, '2025-04-01', 10); // auto OT 2
    await insertCompleted(emp.id, '2025-04-02', 8);

    const before = await AttendanceService.calculateMonthlyOvertime(emp.id, 2025, 4, '2025-04-02');
    expect(before.standardHours).toBe(16);
    expect(before.actualHours).toBe(18);
    expect(before.overtimeHours).toBe(2);

    await db.prepare(
      "UPDATE attendance SET overtime_hours = 5, overtime_manual = 1 WHERE user_id = ? AND date = '2025-04-01'"
    ).run(emp.id);
    const after = await AttendanceService.calculateMonthlyOvertime(emp.id, 2025, 4, '2025-04-02');
    // 18 actual − 16 standard + (5 manual − 2 auto) = 5.
    expect(after.overtimeHours).toBe(5);
    expect(after.hasManualOvertime).toBe(true);
  });

  it('returns the same overtime in the history panel as the monthly summary', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');
    await insertCompleted(emp.id, '2025-04-01', 10);
    await insertCompleted(emp.id, '2025-04-02', 9);
    await insertCompleted(emp.id, '2025-04-03', 8);

    const history = await request(app).get(`/api/v1/attendance/history/${emp.id}?year=2025&month=4`).set(authHeader(dirToken));
    expect(history.status).toBe(200);
    const monthly = await request(app).get('/api/v1/attendance/monthly?year=2025&month=4&userId=' + emp.id).set(authHeader(dirToken));
    expect(monthly.status).toBe(200);
    expect(Number(history.body.totalOvertimeHours)).toBeCloseTo(Number(monthly.body.totalOvertimeHours), 2);
    expect(Number(history.body.standardHours)).toBeCloseTo(Number(monthly.body.standardHours), 2);
  });

  it('lists users without a stored monthly row with zero overtime in the all-users report', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');

    const res = await request(app).get('/api/v1/attendance/overtime/2025/3').set(authHeader(dirToken));
    expect(res.status).toBe(200);
    const row = (res.body ?? []).find((r: any) => r.user_id === emp.id);
    expect(row).toBeDefined();
    expect(Number(row.overtime_hours)).toBe(0);
  });
});

describe('half-day leave check-in', () => {
  const today = getISTNow().toISOString().split('T')[0]!;

  const seedLeave = async (userId: string, duration: 'full_day' | 'half_day') => {
    await db.prepare(
      "INSERT INTO leaves (id, user_id, type, status, start_date, end_date, duration) VALUES (?, ?, 'casual', 'approved', ?, ?, ?)"
    ).run(randomUUID(), userId, today, today, duration);
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, notes) VALUES (?, ?, ?, 'leave', 'leave')"
    ).run(randomUUID(), userId, today);
  };

  it('allows check-in on a half-day leave and keeps the leave record', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    await seedLeave(emp.id, 'half_day');

    const status = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(status.body.canCheckInOnLeave).toBe(true);
    expect(status.body.halfDayLeave).toBe(true);

    const res = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('present');
    expect(res.body.login_time).not.toBeNull();
    // The approved half-day leave note on the record must survive check-in.
    expect(String(res.body.notes ?? '')).toContain('leave');

    const leave = await db.prepare("SELECT status, duration FROM leaves WHERE user_id = ?").get(emp.id) as any;
    expect(leave.status).toBe('approved');
    expect(leave.duration).toBe('half_day');
  });

  it('still blocks check-in on a full-day leave', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    await seedLeave(emp.id, 'full_day');

    const status = await request(app).get('/api/v1/attendance/today').set(authHeader(token));
    expect(status.body.canCheckInOnLeave).toBe(false);

    const res = await request(app).post('/api/v1/attendance/check-in').set(authHeader(token)).send({ status: 'present' });
    expect(res.status).toBe(403);
  });
});

describe('remote status and pauses', () => {
  it('keeps a remote workday remote across pause and resume', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const today = getISTNow().toISOString().split('T')[0]!;
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, 'remote', ?, 0)"
    ).run(randomUUID(), emp.id, today, `${today} 03:30:00`);

    const paused = await request(app).post('/api/v1/attendance/pause-start').set(authHeader(token)).send({});
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('remote');
    expect(paused.body.pause_start_time).not.toBeNull();

    const resumed = await request(app).post('/api/v1/attendance/pause-end').set(authHeader(token)).send({});
    expect(resumed.status).toBe(200);
    expect(resumed.body.status).toBe('remote');
    expect(resumed.body.pause_end_time).not.toBeNull();
  });

  it('caps an overnight pause at the end of the paused date', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const yesterday = getISTNow();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0]!;

    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, pause_start_time, pause_minutes) VALUES (?, ?, ?, 'on_break', ?, ?, 0)"
    ).run(randomUUID(), emp.id, yesterdayStr, `${yesterdayStr} 09:00:00`, `${yesterdayStr} 12:30:00`);

    const resumed = await request(app).post('/api/v1/attendance/pause-end').set(authHeader(token)).send({});
    expect(resumed.status).toBe(200);
    // ~6h until the end of that date, not ~a full day until "now".
    expect(Number(resumed.body.pause_minutes)).toBeGreaterThan(300);
    expect(Number(resumed.body.pause_minutes)).toBeLessThan(400);
    expect(String(resumed.body.pause_end_time).slice(0, 10)).toBe(yesterdayStr);
  });

  it('caps the missed-checkout preview at the end of the missed date', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const yesterday = getISTNow();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0]!;

    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, 'present', ?, 0)"
    ).run(randomUUID(), emp.id, yesterdayStr, `${yesterdayStr} 03:30:00`);

    const mine = await request(app).get('/api/v1/attendance/correction-requests/mine').set(authHeader(token));
    expect(mine.status).toBe(200);
    expect(mine.body.staleRecord).toBeTruthy();
    // 09:00 -> end of the same business date is ~15h, never a multi-day figure.
    expect(Number(mine.body.staleRecord.hoursWorked)).toBeLessThanOrEqual(15.01);
    expect(Number(mine.body.staleRecord.hoursWorked)).toBeGreaterThan(14.5);
  });
});

describe('GET /attendance/monthly side effects', () => {
  it('does not persist a monthly_overtime snapshot', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    const res = await request(app).get('/api/v1/attendance/monthly?year=2025&month=4').set(authHeader(token));
    expect(res.status).toBe(200);

    const row = await db.prepare(
      'SELECT id FROM monthly_overtime WHERE user_id = ? AND year = 2025 AND month = 4'
    ).get(emp.id);
    expect(row).toBeUndefined();
  });

  it('defaults the query month to IST rather than the server local date', () => {
    const parsed = monthlyQuerySchema.parse({});
    const [year, month] = getISTDate().split('-').map(Number);
    expect(parsed.year).toBe(year);
    expect(parsed.month).toBe(month);
  });
});

describe('GET /attendance/overtime side effects', () => {
  it('computes overtime on read without persisting a monthly snapshot', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token: empToken } = await loginAs(emp.email, 'Password123!');
    const { token: dirToken } = await loginAs(dir.email, 'Password123!');
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, working_hours, overtime_hours, overtime_manual, pause_minutes) VALUES (?, ?, '2025-04-01', 'work_end', '2025-04-01 09:00:00', '2025-04-01 19:00:00', 10, 2, 0, 0)"
    ).run(randomUUID(), emp.id);

    const mine = await request(app).get('/api/v1/attendance/overtime/my/2025/4').set(authHeader(empToken));
    expect(mine.status).toBe(200);
    expect(Number(mine.body.standard_hours)).toBeGreaterThan(0);

    const all = await request(app).get('/api/v1/attendance/overtime/2025/4').set(authHeader(dirToken));
    expect(all.status).toBe(200);
    const row = (all.body ?? []).find((r: any) => r.user_id === emp.id);
    expect(row).toBeDefined();
    expect(Number(row.standard_hours)).toBeGreaterThan(0);

    const stored = await db.prepare(
      'SELECT id FROM monthly_overtime WHERE user_id = ? AND year = 2025 AND month = 4'
    ).get(emp.id);
    expect(stored).toBeUndefined();
  });
});

describe('employee location edits', () => {
  it('rejects a location patch on a past record', async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const id = randomUUID();
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, logout_time, working_hours, pause_minutes) VALUES (?, ?, '2025-01-02', 'work_end', '2025-01-02 09:00:00', '2025-01-02 18:00:00', 8, 0)"
    ).run(id, emp.id);

    const res = await request(app).patch(`/api/v1/attendance/${id}`).set(authHeader(token)).send({
      latitude: 20.2961,
      longitude: 85.8245,
      accuracy: 10,
      locationCapturedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(403);
  });

  it("allows a location patch on today's record", async () => {
    const emp = await createUser({ role: 'employee', password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');
    const today = getISTNow().toISOString().split('T')[0]!;
    const id = randomUUID();
    await db.prepare(
      "INSERT INTO attendance (id, user_id, date, status, login_time, pause_minutes) VALUES (?, ?, ?, 'present', ?, 0)"
    ).run(id, emp.id, today, `${today} 03:30:00`);

    const res = await request(app).patch(`/api/v1/attendance/${id}`).set(authHeader(token)).send({
      latitude: 20.2961,
      longitude: 85.8245,
      accuracy: 10,
      locationCapturedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(200);
    expect(Number(res.body.latitude)).toBeCloseTo(20.2961, 4);
  });
});
