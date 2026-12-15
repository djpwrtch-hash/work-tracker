import db, { uuid } from '../../db/index.js';
import { getISTDate, getISTNow, isSundayIST, parseUTC, endOfBusinessDate } from '../../lib/time.js';
import { getIO } from '../../lib/socket.js';
import { cache } from '../../lib/cache.js';
import { AppError } from '../../lib/app-error.js';
import { parseJsonArray } from '../../lib/json.js';
import { ActivityLogsService } from '../activity-logs/activity-logs.service.js';

const HALF_DAY_THRESHOLD = 4;

async function invalidateAttendanceCache(): Promise<void> {
  try {
    await cache.delContaining('/api/v1/attendance/');
    await cache.delContaining('/api/v1/analytics/');
  } catch (e) {
    console.error('[Attendance] Cache invalidation failed:', e);
  }
}

function emitAttendanceUpdated(userId: string, record: any) {
  try {
    getIO().to(`user:${userId}`).emit('attendance:updated', record);
    // Also notify HR/director admins so their attendance views refresh in real time.
    getIO().to('admins').emit('attendance:updated', record);
  } catch (e) {
    console.error('[Attendance] Socket emit failed:', e);
  }
}

async function logEvent(attendanceId: string, userId: string, eventType: string, loc?: { latitude?: number; longitude?: number; accuracy?: number; locationCapturedAt?: string }, occurredAt?: string) {
  try {
    await db.prepare(
      "INSERT INTO attendance_events (id, attendance_id, user_id, event_type, occurred_at, latitude, longitude, location_accuracy, location_captured_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      uuid(), attendanceId, userId, eventType,
      occurredAt ?? new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ''),
      loc?.latitude ?? null, loc?.longitude ?? null, loc?.accuracy ?? null, loc?.locationCapturedAt ?? null
    );
  } catch (e) {
    console.error('[Attendance] Event log failed:', e);
  }
}

async function notifyAdmins(userId: string, senderId: string, title: string, message: string, type: string, link: string, excludeUserId?: string) {
  try {
    const admins = await db.prepare(
      "SELECT u.id FROM users u JOIN roles r ON r.name = u.role WHERE r.access_level IN ('director', 'hr') AND u.status = 'active'"
    ).all() as any[];
    const insertNotif = db.prepare('INSERT INTO notifications (id, recipient_id, sender_id, title, message, type, link) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const a of admins) {
      if (excludeUserId && a.id === excludeUserId) continue;
      await insertNotif.run(uuid(), a.id, senderId, title, message, type, link);
    }
  } catch (e) {
    console.error('[Attendance] Notify admins failed:', e);
  }
}

async function getAccessLevel(userId: string): Promise<string> {
  try {
    const r = await db.prepare('SELECT r.access_level FROM users u JOIN roles r ON r.name = u.role WHERE u.id = ?').get(userId) as any;
    return r?.access_level ?? 'employee';
  } catch {
    return 'employee';
  }
}

async function countOtherActiveAdmins(userId: string): Promise<number> {
  try {
    const r = await db.prepare(
      "SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.name = u.role WHERE r.access_level IN ('director', 'hr') AND u.status = 'active' AND u.id != ?"
    ).get(userId) as any;
    return Number(r?.c ?? 0);
  } catch {
    return 0;
  }
}

function mapExtraWork(r: any) {
  return {
    id: r.id,
    userId: r.user_id,
    date: r.date ? String(r.date).slice(0, 10) : r.date,
    startTime: r.start_time ? String(r.start_time).slice(0, 5) : null,
    endTime: r.end_time ? String(r.end_time).slice(0, 5) : null,
    hours: Number(r.hours),
    notes: r.notes,
    accepted: !!r.accepted,
    acceptedById: r.accepted_by_id ?? null,
    acceptedByName: r.accepted_by_name ?? (r.accepted_first_name ? `${r.accepted_first_name} ${r.accepted_last_name}`.trim() : null),
    firstName: r.first_name,
    lastName: r.last_name,
    employeeId: r.employee_id,
    createdAt: r.created_at,
  };
}

/** Statuses that count as an attended day (same convention as analytics). */
const PRESENT_ATTENDANCE_STATUSES = ['present', 'work_end', 'on_break', 'half_day', 'remote'] as const;

/**
 * Group every attended status under `present`. A checked-out day is stored as
 * work_end/half_day (never literally 'present'), so reading the raw status map
 * would undercount present days.
 */
function normalizeAttendanceSummary(summary: Record<string, number>): Record<string, number> {
  const present = PRESENT_ATTENDANCE_STATUSES.reduce((n, s) => n + (summary[s] ?? 0), 0);
  // Keep the raw status counts as well: attendance clients and the analytics
  // daily shape read them directly, while `present` is the aggregated display
  // value that also counts checked-out/half-day/remote days.
  return { ...summary, present };
}

/**
 * Hours of approved leave inside [start, end] that remove standard working time:
 * a full-day leave removes 8h per working date, a half-day leave 4h. Sundays,
 * applicable holidays and cancelled dates are already excluded from the
 * standard allowance, so they are skipped here (no double deduction).
 * Overlapping leave rows are de-duplicated per date (the largest deduction wins).
 */
async function approvedLeaveHours(userId: string, start: string, end: string, excludedDates: Set<string>, workedDates: Set<string> = new Set()): Promise<number> {
  const rows = await db.prepare(
    "SELECT start_date, end_date, duration, cancelled_dates FROM leaves WHERE user_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?"
  ).all(userId, end, start) as any[];

  const hoursByDate = new Map<string, number>();
  const add = (date: string, hours: number) => {
    hoursByDate.set(date, Math.max(hoursByDate.get(date) ?? 0, hours));
  };

  for (const row of rows) {
    const cancelledDates = new Set(parseJsonArray(row.cancelled_dates));

    const from = String(row.start_date).slice(0, 10) > start ? String(row.start_date).slice(0, 10) : start;
    const to = String(row.end_date).slice(0, 10) < end ? String(row.end_date).slice(0, 10) : end;
    if (from > to) continue;

    if (row.duration === 'half_day') {
      // Half-day leave is a single date by design: deduct 4h once.
      if (!cancelledDates.has(from) && !isSundayIST(from) && !excludedDates.has(from)) add(from, 4);
      continue;
    }

    const cur = new Date(`${from}T00:00:00Z`);
    const endD = new Date(`${to}T00:00:00Z`);
    while (cur <= endD) {
      const iso = cur.toISOString().split('T')[0]!;
      cur.setUTCDate(cur.getUTCDate() + 1);
      if (cancelledDates.has(iso) || isSundayIST(iso) || excludedDates.has(iso)) continue;
      // A full-day leave on a date the employee actually worked is treated as a
      // normal working day instead (no 8h standard deduction). The leave record
      // stays; HR can still cancel it.
      if (workedDates.has(iso)) continue;
      add(iso, 8);
    }
  }

  let total = 0;
  for (const h of hoursByDate.values()) total += h;
  return total;
}

/** YYYY-MM-DD in the business timezone, tolerant of Date/string DB values. */
function dateOnly(v: any): string {
  return String(v ?? '').slice(0, 10);
}

/** Inclusive list of calendar dates between two YYYY-MM-DD strings. */
function datesInRange(from: string, to: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T00:00:00Z`);
  const endD = new Date(`${to}T00:00:00Z`);
  while (cur <= endD) {
    out.push(cur.toISOString().split('T')[0]!);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/**
 * Holidays that actually apply to this user inside [start, end]. Assignee-less
 * holidays apply to everyone; assigned holidays only to their assignees.
 */
async function applicableHolidayDates(userId: string, start: string, end: string): Promise<Set<string>> {
  const dates = new Set<string>();
  const holidays = await db.prepare('SELECT id, date FROM holidays WHERE date >= ? AND date <= ?').all(start, end) as any[];
  if (holidays.length === 0) return dates;

  const ids = holidays.map((h: any) => h.id);
  const placeholders = ids.map(() => '?').join(',');
  const assignees = await db.prepare(
    `SELECT holiday_id, user_id FROM holiday_assignees WHERE holiday_id IN (${placeholders})`
  ).all(...ids) as any[];

  const byHoliday = new Map<string, string[]>();
  for (const a of assignees) {
    const list = byHoliday.get(a.holiday_id) ?? [];
    list.push(a.user_id);
    byHoliday.set(a.holiday_id, list);
  }

  for (const h of holidays) {
    const date = dateOnly(h.date);
    if (isSundayIST(date)) continue;
    const list = byHoliday.get(h.id) ?? [];
    if (list.length === 0 || list.includes(userId)) dates.add(date);
  }
  return dates;
}

/** Working days in [from, to]: excludes Sundays and applicable holidays. */
function countWorkingDays(from: string, to: string, holidayDates: Set<string>): number {
  let count = 0;
  for (const date of datesInRange(from, to)) {
    if (isSundayIST(date) || holidayDates.has(date)) continue;
    count++;
  }
  return count;
}

/** Dates where the user has a real attendance record (login captured). */
async function workedDatesInRange(userId: string, start: string, end: string): Promise<Set<string>> {
  const rows = await db.prepare(
    'SELECT DISTINCT date FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? AND login_time IS NOT NULL'
  ).all(userId, start, end) as any[];
  return new Set(rows.map((r: any) => dateOnly(r.date)));
}

/**
 * Live elapsed hours for an open (not checked-out) record on `date`.
 * Completed rows are excluded here because they are summed from working_hours.
 */
async function liveOpenHours(userId: string, date: string): Promise<number> {
  const row = await db.prepare(
    'SELECT login_time, logout_time, pause_minutes, pause_start_time, pause_end_time FROM attendance WHERE user_id = ? AND date = ?'
  ).get(userId, date) as any;
  if (!row || !row.login_time || row.logout_time) return 0;

  const now = new Date();
  const login = parseUTC(row.login_time);
  if (isNaN(login.getTime())) return 0;
  let pauseMs = (Number(row.pause_minutes ?? 0) || 0) * 60000;
  if (row.pause_start_time && !row.pause_end_time) {
    const pauseStart = parseUTC(row.pause_start_time);
    if (!isNaN(pauseStart.getTime())) pauseMs += Math.max(0, now.getTime() - pauseStart.getTime());
  }
  const ms = Math.max(0, now.getTime() - login.getTime() - pauseMs);
  return Math.round((ms / 3600000) * 100) / 100;
}

interface OvertimeComputation {
  standardHours: number;
  actualHours: number;
  overtimeHours: number;
  hasManualOvertime: boolean;
  windowStart: string;
  windowEnd: string;
}

/**
 * Single source of truth for overtime:
 *   overtime = max(0, actual worked hours - standard hours + manual adjustments)
 * Standard hours are prorated to the elapsed days: a past month uses the whole
 * month, the current month stops at `asOfDate`, and a future month has none.
 * A manual HR overtime edit replaces that day's automatic (working_hours - 8)
 * contribution instead of being layered on top of it.
 */
async function computeOvertimeForWindow(userId: string, requestedStart: string, requestedEnd: string, asOfDate: string): Promise<OvertimeComputation> {
  const empty: OvertimeComputation = { standardHours: 0, actualHours: 0, overtimeHours: 0, hasManualOvertime: false, windowStart: requestedStart, windowEnd: requestedStart };

  const to = requestedEnd < asOfDate ? requestedEnd : asOfDate;
  let from = requestedStart;
  if (from > to) return empty;

  // Never count standard time before the employee actually joined.
  const user = await db.prepare('SELECT joining_date FROM users WHERE id = ?').get(userId) as any;
  const joined = user?.joining_date ? dateOnly(user.joining_date) : null;
  if (joined && joined > from) from = joined;
  if (from > to) return { ...empty, windowStart: from, windowEnd: to };

  const holidayDates = await applicableHolidayDates(userId, from, to);
  const workedDates = await workedDatesInRange(userId, from, to);
  const leaveHours = await approvedLeaveHours(userId, from, to, holidayDates, workedDates);
  const workingDays = countWorkingDays(from, to, holidayDates);
  const standardHours = Math.max(0, Math.round((workingDays * 8 - leaveHours) * 100) / 100);

  const agg = await db.prepare(
    'SELECT COALESCE(SUM(working_hours), 0) AS hours FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? AND logout_time IS NOT NULL'
  ).get(userId, from, to) as any;
  let actualHours = Number(agg?.hours ?? 0) || 0;
  // The current day is a live running total, not a completed one. Only the real
  // business "today" has live time; a fixed asOfDate is a completed snapshot.
  if (to === asOfDate && asOfDate === getISTDate()) actualHours += await liveOpenHours(userId, asOfDate);
  actualHours = Math.round(actualHours * 100) / 100;

  const manualRows = await db.prepare(
    'SELECT working_hours, overtime_hours FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? AND overtime_manual = 1'
  ).all(userId, from, to) as any[];
  let manualAdjustment = 0;
  for (const r of manualRows) {
    const auto = Math.max(0, (Number(r.working_hours ?? 0) || 0) - 8);
    manualAdjustment += (Number(r.overtime_hours ?? 0) || 0) - auto;
  }
  manualAdjustment = Math.round(manualAdjustment * 100) / 100;

  const overtimeHours = Math.max(0, Math.round((actualHours - standardHours + manualAdjustment) * 100) / 100);
  return { standardHours, actualHours, overtimeHours, hasManualOvertime: manualRows.length > 0, windowStart: from, windowEnd: to };
}

/** Approved, non-cancelled half-day leave covering `date`. */
async function hasApprovedHalfDayLeave(userId: string, date: string): Promise<boolean> {
  const rows = await db.prepare(
    "SELECT cancelled_dates FROM leaves WHERE user_id = ? AND status = 'approved' AND duration = 'half_day' AND start_date <= ? AND end_date >= ?"
  ).all(userId, date, date) as any[];
  return rows.some((r: any) => !parseJsonArray(r.cancelled_dates).includes(date));
}

export async function getAttendanceEvents(attendanceId: string): Promise<any[]> {
  return await db.prepare(
    "SELECT id, event_type, occurred_at, latitude, longitude, location_accuracy, location_captured_at FROM attendance_events WHERE attendance_id = ? ORDER BY occurred_at ASC"
  ).all(attendanceId);
}

export async function getAttendanceEventsForUser(userId: string, attendanceId: string): Promise<any[]> {
  return await db.prepare(
    "SELECT id, event_type, occurred_at, latitude, longitude, location_accuracy, location_captured_at FROM attendance_events WHERE attendance_id = ? AND user_id = ? ORDER BY occurred_at ASC"
  ).all(attendanceId, userId);
}

export async function getPauseLog(startDate?: string, endDate?: string): Promise<any[]> {
  const conds: string[] = ["ae.event_type IN ('pause_start', 'pause_end')"];
  const params: any[] = [];
  if (startDate) { conds.push('a.date >= ?'); params.push(startDate); }
  if (endDate) { conds.push('a.date <= ?'); params.push(endDate); }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  return await db.prepare(`
    SELECT ae.event_type, ae.occurred_at, a.id as attendance_id, a.date,
           a.user_id, u.first_name, u.last_name, u.employee_id, d.name as department_name
    FROM attendance_events ae
    JOIN attendance a ON ae.attendance_id = a.id
    JOIN users u ON a.user_id = u.id
    LEFT JOIN departments d ON u.department_id = d.id
    ${where}
    ORDER BY a.date DESC, a.user_id, ae.occurred_at ASC
  `).all(...params);
}

export class AttendanceService {
  static async checkIn(userId: string, input: { status?: string; notes?: string; latitude?: number; longitude?: number; accuracy?: number; locationCapturedAt?: string }, ipAddress?: string) {
    const today = getISTDate();

    // Director may have disabled location capture for this user — silently drop any location data.
    const priv = await db.prepare('SELECT location_enabled FROM users WHERE id = ?').get(userId) as any;
    if (priv && Number(priv.location_enabled) === 0) {
      (input as any).latitude = undefined;
      (input as any).longitude = undefined;
      (input as any).accuracy = undefined;
      (input as any).locationCapturedAt = undefined;
    }
    // A pending correction request (created after closing a missed check-out) blocks check-in until HR/director approves.
    const pending = await db.prepare("SELECT id FROM attendance_correction_requests WHERE user_id = ? AND status = 'pending' ORDER BY requested_at DESC LIMIT 1").get(userId) as any;
    if (pending) throw new AppError(409, 'PENDING_APPROVAL');

    // Missed check-out from a previous day blocks check-in until it is closed and approved.
    const stale = await db.prepare(
      "SELECT id, date, login_time FROM attendance WHERE user_id = ? AND date < ? AND login_time IS NOT NULL AND logout_time IS NULL ORDER BY date DESC LIMIT 1"
    ).get(userId, today) as any;
    if (stale) throw new AppError(409, 'STALE_ATTENDANCE');

    const id = uuid();
    const now = new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
    const hasLocation = input.latitude !== undefined && input.longitude !== undefined;
    if (!hasLocation) {
      console.info(`[Attendance] Check-in queued (location captures in background) for user ${userId}`);
    }

    // Check if record exists (e.g., from approved leave or holiday)
    const existing = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND date = ?').get(userId, today) as any;
    if (existing) {
      if (existing.logout_time) throw new AppError(409, 'Already checked out today');
      if (existing.status === 'holiday') throw new AppError(403, 'Cannot check in on a holiday');
      if (existing.status === 'leave') {
        // Half-day leave only covers half the day, so the employee may still
        // check in for the other half. Full-day leave blocks check-in.
        if (!(await hasApprovedHalfDayLeave(userId, today))) {
          throw new AppError(403, 'Cannot check in — approved leave for today');
        }
      }
      if (existing.status === 'absent' || existing.status === 'leave') {
        // Keep the existing note (e.g. an approved half-day leave note) unless
        // the employee explicitly supplies one for this check-in.
        const notes = input.notes ?? existing.notes ?? null;
        if (hasLocation) {
          await db.prepare("UPDATE attendance SET status = 'present', login_time = ?, notes = ?, latitude = ?, longitude = ?, location_accuracy = ?, location_captured_at = ?, updated_at = ? WHERE id = ?")
            .run(now, notes, input.latitude, input.longitude, input.accuracy ?? null, input.locationCapturedAt ?? now, now, existing.id);
        } else {
          await db.prepare("UPDATE attendance SET status = 'present', login_time = ?, notes = ?, updated_at = ? WHERE id = ?")
            .run(now, notes, now, existing.id);
        }
        const rec = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(existing.id);
        logEvent(existing.id, userId, 'check_in', { latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy, locationCapturedAt: input.locationCapturedAt }, now);
        try { await ActivityLogsService.createDiff(userId, 'check_in', 'attendance', existing.id, `Checked in${hasLocation ? ' with location' : ''}`, ipAddress); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
        await invalidateAttendanceCache();
        emitAttendanceUpdated(userId, rec);
        return rec;
      }
      if (existing.login_time) throw new AppError(409, 'Already checked in today');
    }

    try {
      if (hasLocation) {
        await db.prepare("INSERT INTO attendance (id, user_id, date, status, login_time, notes, latitude, longitude, location_accuracy, location_captured_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, userId, today, input.status ?? 'present', now, input.notes ?? null, input.latitude, input.longitude, input.accuracy ?? null, input.locationCapturedAt ?? now);
      } else {
        await db.prepare("INSERT INTO attendance (id, user_id, date, status, login_time, notes) VALUES (?, ?, ?, ?, ?, ?)")
          .run(id, userId, today, input.status ?? 'present', now, input.notes ?? null);
      }
    } catch (err: any) {
      if (err.message?.includes('UNIQUE constraint') || err.message?.includes('Duplicate entry') || err.message?.includes('ER_DUP_ENTRY')) throw new AppError(409, 'Already checked in today');
      throw err;
    }
    const rec = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
    logEvent(id, userId, 'check_in', { latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy, locationCapturedAt: input.locationCapturedAt }, now);
    try { await ActivityLogsService.createDiff(userId, 'check_in', 'attendance', id, `Checked in${hasLocation ? ' with location' : ''}`, ipAddress); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    await invalidateAttendanceCache();
    emitAttendanceUpdated(userId, rec);
    return rec;
  }

  static async startPause(userId: string) {
    const today = getISTDate();
    const rec = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND date = ?').get(userId, today) as any;
    if (!rec) throw new AppError(404, 'No check-in found for today');
    if (!rec.login_time) throw new AppError(400, 'No check-in found for today');
    if (rec.logout_time) throw new AppError(409, 'Already checked out today');
    if (rec.pause_start_time && !rec.pause_end_time) {
      // Ensure the status reflects the break even if a previous update failed.
      // Remote stays remote: the open pause is what marks the break.
      if (rec.status !== 'on_break' && rec.status !== 'remote') {
        const now = new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
        await db.prepare("UPDATE attendance SET status = 'on_break', updated_at = ? WHERE id = ?").run(now, rec.id);
        rec.status = 'on_break';
      }
      return rec;
    }

    const now = new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
    // Keep a remote workday remote across pauses so resuming/checking out does
    // not silently downgrade it to a regular office day.
    const pauseStatus = rec.status === 'remote' ? 'remote' : 'on_break';
    // Pause does not capture location.
    await db.prepare("UPDATE attendance SET pause_start_time = ?, pause_end_time = NULL, status = ?, updated_at = ? WHERE id = ?").run(now, pauseStatus, now, rec.id);
    logEvent(rec.id, userId, 'pause_start', {}, now);
    const updated = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(rec.id);
    await invalidateAttendanceCache();
    emitAttendanceUpdated(userId, updated);
    return updated;
  }

  static async endPause(userId: string) {
    let today = getISTDate();
    let rec = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND date = ?').get(userId, today) as any;
    if (!rec) {
      const istNow = getISTNow();
      istNow.setUTCDate(istNow.getUTCDate() - 1);
      const yesterdayStr = istNow.toISOString().split('T')[0]!;
      rec = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND date = ?').get(userId, yesterdayStr) as any;
      if (rec) today = yesterdayStr;
    }
    if (!rec) throw new AppError(404, 'No check-in found');
    if (!rec.pause_start_time || rec.pause_end_time) return rec;

    const now = new Date();
    const pauseEnd = rec.date && dateOnly(rec.date) < getISTDate() ? endOfBusinessDate(dateOnly(rec.date)) : now;
    const pauseStart = parseUTC(rec.pause_start_time);
    const prevMinutes = Number(rec.pause_minutes ?? 0) || 0;
    // A pause left open overnight ends at the end of its own business date, so it
    // can never swallow the following day's hours.
    const pauseDuration = Math.max(0, Math.round((pauseEnd.getTime() - pauseStart.getTime()) / 600) / 100);
    const totalPause = Math.round((prevMinutes + pauseDuration) * 100) / 100;
    const nowIso = now.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
    const pauseEndIso = pauseEnd.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');

    const restoreStatus = rec.status === 'remote' ? 'remote' : 'present';
    // Resume does not capture location.
    await db.prepare(`UPDATE attendance SET pause_end_time = ?, pause_minutes = ?, status = ?, updated_at = ? WHERE id = ?`)
      .run(pauseEndIso, totalPause, restoreStatus, nowIso, rec.id);
    logEvent(rec.id, userId, 'pause_end', {}, nowIso);
    const updated = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(rec.id);
    await invalidateAttendanceCache();
    emitAttendanceUpdated(userId, updated);
    return updated;
  }

  static async checkOut(userId: string, input?: { latitude?: number; longitude?: number; accuracy?: number; locationCapturedAt?: string }, ipAddress?: string) {
    const realToday = getISTDate();
    let today = getISTDate();

    // Director may have disabled location capture for this user — ignore location if disabled.
    const priv = await db.prepare('SELECT location_enabled FROM users WHERE id = ?').get(userId) as any;
    if (priv && Number(priv.location_enabled) === 0 && input) {
      (input as any).latitude = undefined;
      (input as any).longitude = undefined;
      (input as any).accuracy = undefined;
      (input as any).locationCapturedAt = undefined;
    }
    // A stale missed check-out (previous day, login_time set, logout_time absent)
    // takes priority: closing it must not be blocked by a today row that already
    // exists (absent/leave/holiday, or a fresh check-in).
    let rec = await db.prepare(
      "SELECT * FROM attendance WHERE user_id = ? AND date < ? AND login_time IS NOT NULL AND logout_time IS NULL ORDER BY date DESC LIMIT 1"
    ).get(userId, realToday) as any;
    if (rec) {
      today = rec.date;
    } else {
      rec = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND date = ?').get(userId, realToday) as any;
    }
    if (!rec) throw new AppError(404, 'No check-in found');
    if (!rec.login_time) throw new AppError(400, 'No check-in found');
    if (rec.logout_time) throw new AppError(409, 'Already checked out today');
    if (!input?.latitude && !input?.longitude) {
      console.info(`[Attendance] Check-out queued (location captures in background) for user ${userId}`);
    }

    const now = new Date();
    const nowIso = now.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
    // Closing a missed (previous-day) check-out must not span into today: cap
    // the row's end at the end of its own business date. `now` is still used
    // for updated_at, activity logs and notifications.
    const checkoutAt = today !== realToday ? endOfBusinessDate(today) : now;
    const checkoutIso = checkoutAt.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
    const loginTime = rec.login_time ? parseUTC(rec.login_time) : now;

    let pauseMinutes = Number(rec.pause_minutes ?? 0) || 0;
    if (rec.pause_start_time && !rec.pause_end_time) {
      const pauseStart = parseUTC(rec.pause_start_time);
      pauseMinutes += Math.round((checkoutAt.getTime() - pauseStart.getTime()) / 600) / 100;
      logEvent(rec.id, userId, 'pause_end', {}, checkoutIso);
    }

    const totalMs = checkoutAt.getTime() - loginTime.getTime();
    const pauseMs = pauseMinutes * 60000;
    // Round once at the end: rounding hours and pause separately can drift ±0.01.
    const workingHours = Math.max(0, Math.round(((totalMs - pauseMs) / 3600000) * 100) / 100);
    const status = rec.status === 'remote' ? 'remote' : (workingHours < HALF_DAY_THRESHOLD ? 'half_day' : 'work_end');

    const DAY_MS = 8 * 3600000;
    const overtimeMs = Math.max(0, totalMs - pauseMs - DAY_MS);
    const overtimeHours = Math.round((overtimeMs / 3600000) * 100) / 100;

    await db.prepare(`UPDATE attendance SET
      logout_time = ?, working_hours = ?, overtime_hours = ?,
      pause_minutes = ?, pause_end_time = COALESCE(pause_end_time, ?),
      latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude),
      location_accuracy = COALESCE(?, location_accuracy), location_captured_at = COALESCE(?, location_captured_at),
      status = ?, updated_at = ? WHERE id = ?`)
      .run(checkoutIso, workingHours, overtimeHours, pauseMinutes, rec.pause_start_time ? checkoutIso : null, input?.latitude ?? null, input?.longitude ?? null, input?.accuracy ?? null, input?.locationCapturedAt ?? null, status, nowIso, rec.id);

    const updated = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(rec.id);
    logEvent(rec.id, userId, 'check_out', input, nowIso);
    // Closing a missed (yesterday) check-out automatically requests permission to check in today.
    if (today !== realToday) {
      const accessLevel = await getAccessLevel(userId);
      const isAdmin = accessLevel === 'director' || accessLevel === 'hr';
      const otherAdmins = isAdmin ? await countOtherActiveAdmins(userId) : 0;

      if (isAdmin && otherAdmins === 0) {
        // Sole admin: auto-approve so they aren't stuck with no one available to review.
        await db.prepare(
          `INSERT INTO attendance_correction_requests (id, user_id, attendance_id, reason, status, requested_at, reviewed_by_id, reviewed_at, review_comment)
           VALUES (?, ?, ?, 'Auto-approved: no other reviewer available', 'approved', NOW(), ?, NOW(), 'Auto-approved: no other reviewer available')`
        ).run(uuid(), userId, rec.id, userId);
      } else if (isAdmin) {
        await db.prepare(
          `INSERT INTO attendance_correction_requests (id, user_id, attendance_id, reason, status, requested_at)
           VALUES (?, ?, ?, 'Missed check-out — permission requested to check in today', 'pending', NOW())`
        ).run(uuid(), userId, rec.id);
        await notifyAdmins(userId, userId, 'Permission needed to check in',
          `An HR/Director forgot to check out on ${rec.date ?? today}. Please review the request to check in today.`,
          'approval', '/attendance', userId);
      } else {
        await db.prepare(
          `INSERT INTO attendance_correction_requests (id, user_id, attendance_id, reason, status, requested_at)
           VALUES (?, ?, ?, 'Missed check-out — permission requested to check in today', 'pending', NOW())`
        ).run(uuid(), userId, rec.id);
        await notifyAdmins(userId, userId, 'Permission needed to check in',
          `An employee forgot to check out on ${rec.date ?? today}. Please review the request to check in today.`,
          'approval', '/attendance');
      }
    }
    try { await ActivityLogsService.createDiff(userId, 'check_out', 'attendance', rec.id, `Checked out${input?.latitude !== undefined || input?.longitude !== undefined ? ' with location' : ''}; worked ${Number(updated?.working_hours ?? 0)}h`, ipAddress); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    await invalidateAttendanceCache();
    emitAttendanceUpdated(userId, updated);
    return updated;
  }

  /** Employee's own latest check-in permission request status (for today) + any missed check-out from a previous day. */
  static async getMyCorrectionRequest(userId: string) {
    const row = await db.prepare(
      `SELECT cr.id, cr.status, cr.reason, cr.review_comment, cr.requested_at, cr.reviewed_at, cr.reviewed_by_id,
              u.first_name AS reviewer_first_name, u.last_name AS reviewer_last_name
       FROM attendance_correction_requests cr
       LEFT JOIN users u ON u.id = cr.reviewed_by_id
       WHERE cr.user_id = ? ORDER BY cr.requested_at DESC LIMIT 1`
    ).get(userId) as any;

    const today = getISTDate();
    const stale = await db.prepare(
      `SELECT id, date, login_time, pause_minutes, pause_start_time FROM attendance
       WHERE user_id = ? AND date < ? AND login_time IS NOT NULL AND logout_time IS NULL ORDER BY date DESC LIMIT 1`
    ).get(userId, today) as any;

    let staleInfo: any = null;
    if (stale) {
      const loginTime = stale.login_time ? parseUTC(stale.login_time) : new Date();
      // The preview must not exceed the stale record's own business date; a
      // missed check-out seen the next day is not 20+ hours of work.
      const cap = endOfBusinessDate(dateOnly(stale.date));
      const endAt = Date.now() < cap.getTime() ? new Date() : cap;
      let pauseMinutes = Number(stale.pause_minutes ?? 0) || 0;
      if (stale.pause_start_time) {
        const pauseStart = parseUTC(stale.pause_start_time);
        pauseMinutes += Math.max(0, Math.round((endAt.getTime() - pauseStart.getTime()) / 60000));
      }
      const hoursWorked = Math.max(0, Math.round(((endAt.getTime() - loginTime.getTime()) / 3600000 - pauseMinutes / 60) * 100) / 100);
      staleInfo = { id: stale.id, date: stale.date, loginTime: stale.login_time, hoursWorked };
    }

    return { status: row?.status ?? 'none', ...(row ? { reason: row.reason, reviewComment: row.review_comment } : {}), staleRecord: staleInfo };
  }

  /** HR/director: list correction requests (oldest first so pending are reviewed in order). */
  static async listCorrectionRequests(status?: string) {
    const conds: string[] = [];
    const params: any[] = [];
    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      conds.push('acr.status = ?');
      params.push(status);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = await db.prepare(
      `SELECT acr.id, acr.user_id, acr.attendance_id, acr.reason, acr.status, acr.requested_at, acr.reviewed_at, acr.review_comment,
              u.first_name, u.last_name, u.employee_id, u.email,
              a.date AS attendance_date, a.login_time, a.logout_time
       FROM attendance_correction_requests acr
       JOIN users u ON u.id = acr.user_id
       LEFT JOIN attendance a ON a.id = acr.attendance_id
       ${where}
       ORDER BY acr.status = 'pending' DESC, acr.requested_at ASC`
    ).all(...params) as any[];
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      attendanceId: r.attendance_id,
      reason: r.reason,
      status: r.status,
      requestedAt: r.requested_at,
      reviewedAt: r.reviewed_at,
      reviewComment: r.review_comment,
      firstName: r.first_name,
      lastName: r.last_name,
      employeeId: r.employee_id,
      email: r.email,
      attendanceDate: r.attendance_date,
      loginTime: r.login_time,
      logoutTime: r.logout_time,
    }));
  }

  /** HR/director: approve or reject a check-in permission request. */
  static async reviewCorrectionRequest(id: string, status: 'approved' | 'rejected', reviewerId: string, comment?: string) {
    const request = await db.prepare('SELECT * FROM attendance_correction_requests WHERE id = ?').get(id) as any;
    if (!request) throw new AppError(404, 'Correction request not found');
    if (request.user_id === reviewerId) throw new AppError(403, 'Cannot review your own correction request');
    if (request.status !== 'pending') throw new AppError(409, 'Request already reviewed');

    await db.transaction(async () => {
      const upd = await db.prepare(
        `UPDATE attendance_correction_requests SET status = ?, reviewed_by_id = ?, reviewed_at = NOW(), review_comment = ? WHERE id = ? AND status = 'pending'`
      ).run(status, reviewerId, comment ?? null, id);
      if (upd.changes === 0) throw new AppError(409, 'Request already reviewed');

      await db.prepare('INSERT INTO notifications (id, recipient_id, sender_id, title, message, type, link) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(uuid(), request.user_id, reviewerId,
          status === 'approved' ? 'Check-in approved' : 'Check-in request rejected',
          status === 'approved'
            ? 'Your request to check in today has been approved. You can now check in.'
            : `Your request to check in today was rejected${comment ? `: ${comment}` : ''}.`,
          status === 'approved' ? 'success' : 'warning', '/attendance');
    })();

    await invalidateAttendanceCache();
    return { message: `Correction request ${status}` };
  }

  static async createExtraWork(userId: string, input: { date: string; startTime: string; endTime: string; notes?: string }) {
    const today = getISTDate();
    if (input.date > today) throw new AppError(400, 'Future dates are not allowed');
    const [sH0, sM0] = input.startTime.split(':');
    const [eH0, eM0] = input.endTime.split(':');
    const [sH, sM] = [Number(sH0 ?? 0), Number(sM0 ?? 0)];
    const [eH, eM] = [Number(eH0 ?? 0), Number(eM0 ?? 0)];
    if ([sH, sM, eH, eM].some((n) => Number.isNaN(n) || n < 0 || n > 59)) throw new AppError(400, 'Invalid time format');
    if (sH > 23 || eH > 23) throw new AppError(400, 'Invalid time format');
    const startMinutes = sH * 60 + sM;
    const endMinutes = eH * 60 + eM;
    if (endMinutes <= startMinutes) throw new AppError(400, 'End time must be after start time');
    const hours = Math.round(((endMinutes - startMinutes) / 60) * 100) / 100;
    if (hours > 24) throw new AppError(400, 'Extra work cannot exceed 24 hours');
    const id = uuid();
    await db.prepare(
      'INSERT INTO attendance_extra_work (id, user_id, date, start_time, end_time, hours, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, userId, input.date, `${String(sH).padStart(2, '0')}:${String(sM).padStart(2, '0')}:00`, `${String(eH).padStart(2, '0')}:${String(eM).padStart(2, '0')}:00`, hours, input.notes ?? null);
    try { await ActivityLogsService.createDiff(userId, 'create_extra_work', 'attendance', id, `Logged ${hours}h extra work on ${input.date} (${input.startTime}–${input.endTime})`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    await notifyAdmins(userId, userId, 'Extra work logged', `Extra work of ${hours}h on ${input.date} needs review`, 'approval', '/attendance');
    await invalidateAttendanceCache();
    return this.getExtraWorkById(id);
  }

  static async getExtraWorkById(id: string) {
    const row = await db.prepare(
      `SELECT xw.*, u.first_name, u.last_name, u.employee_id, a.first_name AS accepted_first_name, a.last_name AS accepted_last_name
       FROM attendance_extra_work xw JOIN users u ON u.id = xw.user_id LEFT JOIN users a ON a.id = xw.accepted_by_id WHERE xw.id = ?`
    ).get(id) as any;
    if (!row) throw new AppError(404, 'Extra work entry not found');
    return mapExtraWork(row);
  }

  static async listExtraWork(input: { userId?: string; startDate?: string; endDate?: string; accepted?: boolean; requesterId: string; requesterAccessLevel: string }) {
    const conds: string[] = [];
    const params: any[] = [];
    if (input.requesterAccessLevel === 'employee') {
      conds.push('xw.user_id = ?');
      params.push(input.requesterId);
    } else if (input.userId) {
      conds.push('xw.user_id = ?');
      params.push(input.userId);
    }
    if (input.startDate) { conds.push('xw.date >= ?'); params.push(input.startDate); }
    if (input.endDate) { conds.push('xw.date <= ?'); params.push(input.endDate); }
    if (input.accepted !== undefined) { conds.push('xw.accepted = ?'); params.push(input.accepted ? 1 : 0); }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = await db.prepare(
      `SELECT xw.*, u.first_name, u.last_name, u.employee_id, a.first_name AS accepted_first_name, a.last_name AS accepted_last_name FROM attendance_extra_work xw JOIN users u ON u.id = xw.user_id LEFT JOIN users a ON a.id = xw.accepted_by_id ${where} ORDER BY xw.date DESC`
    ).all(...params) as any[];
    const totalHours = rows.reduce((sum, r) => sum + Number(r.hours), 0);
    return { entries: rows.map(mapExtraWork), totalHours: Math.round(totalHours * 100) / 100 };
  }

  static async acceptExtraWork(id: string, reviewerId: string) {
    const row = await db.prepare('SELECT * FROM attendance_extra_work WHERE id = ?').get(id) as any;
    if (!row) throw new AppError(404, 'Extra work entry not found');
    if (row.user_id === reviewerId) throw new AppError(403, 'Cannot accept your own extra work');
    if (row.accepted) throw new AppError(409, 'Already accepted');
    await db.prepare('UPDATE attendance_extra_work SET accepted = 1, accepted_by_id = ?, updated_at = NOW() WHERE id = ? AND accepted = 0').run(reviewerId, id);
    try { await ActivityLogsService.createDiff(reviewerId, 'accept_extra_work', 'attendance', id, `Accepted ${row.hours}h extra work on ${row.date}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    const reviewer = await db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(reviewerId) as any;
    const reviewerName = reviewer ? `${reviewer.first_name} ${reviewer.last_name}`.trim() : 'An admin';
    await db.prepare('INSERT INTO notifications (id, recipient_id, sender_id, title, message, type, link) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(uuid(), row.user_id, reviewerId, 'Extra work accepted', `Your extra work of ${row.hours}h on ${row.date} was accepted by ${reviewerName}`, 'success', '/attendance');
    await invalidateAttendanceCache();
    return { message: 'Extra work accepted' };
  }

  static async deleteExtraWork(id: string, userId: string, accessLevel: string) {
    const row = await db.prepare('SELECT * FROM attendance_extra_work WHERE id = ?').get(id) as any;
    if (!row) throw new AppError(404, 'Extra work entry not found');
    if (accessLevel === 'employee') {
      if (row.user_id !== userId) throw new AppError(403, 'Forbidden');
      if (row.accepted) throw new AppError(409, 'Accepted entries cannot be deleted');
    } else if (accessLevel === 'hr') {
      throw new AppError(403, 'Only director can delete extra work entries');
    }
    await db.prepare('DELETE FROM attendance_extra_work WHERE id = ?').run(id);
    try { await ActivityLogsService.createDiff(userId, 'delete_extra_work', 'attendance', id, `Deleted ${row.hours}h extra work on ${row.date}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    await invalidateAttendanceCache();
    return { message: 'Extra work entry deleted' };
  }

  static async list(input: any) {
    const { page = 1, limit = 20, userId, userIds, startDate, endDate, status, statuses, includeHolidays } = input;
    const offset = (page - 1) * limit;
    const conds: string[] = []; const params: any[] = [];
    const hasExplicitStatusFilter = (!!status && status.length > 0) || (Array.isArray(statuses) && statuses.length > 0);
    if (!includeHolidays && !hasExplicitStatusFilter) { conds.push("a.status != 'holiday'"); }
    if (userId) { conds.push('a.user_id = ?'); params.push(userId); }
    if (userIds && userIds.length > 0) {
      const placeholders = userIds.map(() => '?').join(',');
      conds.push(`a.user_id IN (${placeholders})`);
      params.push(...userIds);
    }
    if (status) { conds.push('a.status = ?'); params.push(status); }
    if (statuses && statuses.length > 0) {
      const placeholders = statuses.map(() => '?').join(',');
      conds.push(`a.status IN (${placeholders})`);
      params.push(...statuses);
    }
    if (startDate) { conds.push('a.date >= ?'); params.push(startDate); }
    if (endDate) { conds.push('a.date <= ?'); params.push(endDate); }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

    // Accepted extra work is tracked separately from attendance. A person can log
    // extra work for a day without checking in (e.g. Sunday). Those days have no
    // attendance row, so we synthesise one that carries only extra_work_hours and
    // leaves status/login/logout/duration blank.
    const xConds: string[] = ['xw.accepted = 1'];
    const xParams: any[] = [];
    if (userId) { xConds.push('xw.user_id = ?'); xParams.push(userId); }
    if (userIds && userIds.length > 0) {
      const placeholders = userIds.map(() => '?').join(',');
      xConds.push(`xw.user_id IN (${placeholders})`);
      xParams.push(...userIds);
    }
    if (startDate) { xConds.push('xw.date >= ?'); xParams.push(startDate); }
    if (endDate) { xConds.push('xw.date <= ?'); xParams.push(endDate); }
    // Synthetic rows have no attendance status, so they cannot match an explicit
    // status filter. Exclude them instead of leaking NULL-status rows into a
    // filtered list (e.g. status=present) and inflating the pagination total.
    if (hasExplicitStatusFilter) { xConds.push('1 = 0'); }
    // A hidden holiday row must not suppress the extra-work-only row: otherwise
    // accepted extra work logged on a declared holiday disappears from the day
    // list even though the monthly total still counts it. Only a row that is
    // actually visible under the current filters should block the synthetic row.
    const visibleRowExists = (!includeHolidays && !hasExplicitStatusFilter)
      ? "a2.user_id = xw.user_id AND a2.date = xw.date AND a2.status != 'holiday'"
      : 'a2.user_id = xw.user_id AND a2.date = xw.date';
    const xWhere = `WHERE ${xConds.join(' AND ')} AND NOT EXISTS (SELECT 1 FROM attendance a2 WHERE ${visibleRowExists})`;

    const base = `
      SELECT a.id, a.user_id, a.date, a.status, a.login_time, a.logout_time,
             a.working_hours, a.overtime_hours, a.overtime_manual, a.pause_start_time, a.pause_end_time,
             a.pause_minutes, a.latitude, a.longitude, a.location_accuracy,
             a.location_captured_at, a.notes, a.created_at, a.updated_at,
             COALESCE((SELECT SUM(xw.hours) FROM attendance_extra_work xw
                       WHERE xw.user_id = a.user_id AND xw.date = a.date AND xw.accepted = 1), 0) AS extra_work_hours
      FROM attendance a ${where}
      UNION ALL
      SELECT CONCAT('xw-', xw.user_id, '-', DATE_FORMAT(xw.date, '%Y-%m-%d')) AS id,
             xw.user_id, xw.date, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL,
             SUM(xw.hours) AS extra_work_hours
      FROM attendance_extra_work xw ${xWhere}
      GROUP BY xw.user_id, xw.date`;

    const count = (await db.prepare(`SELECT COUNT(*) as c FROM (${base}) t`).get(...params, ...xParams) as any).c;
    const rows = await db.prepare(`SELECT t.*, u.first_name, u.last_name, u.employee_id, d.name as department_name FROM (${base}) t JOIN users u ON t.user_id = u.id LEFT JOIN departments d ON u.department_id = d.id ORDER BY t.date DESC LIMIT ? OFFSET ?`).all(...params, ...xParams, limit, offset);
    return { records: rows, total: count, page, limit };
  }

  static async getTodayStatus(userId: string) {
    const today = getISTDate();
    const record = await db.prepare('SELECT id, user_id, date, status, login_time, logout_time, working_hours, overtime_hours, overtime_manual, pause_start_time, pause_end_time, pause_minutes, latitude, longitude, location_accuracy, location_captured_at, notes, created_at, updated_at FROM attendance WHERE user_id = ? AND date = ?').get(userId, today) as any;
    if (!record) return null;
    const halfDayLeave = await hasApprovedHalfDayLeave(userId, today);
    return { ...record, halfDayLeave, canCheckInOnLeave: record.status === 'leave' && halfDayLeave };
  }

  static async getTodayAll() {
    const today = getISTDate();
    const rows = await db.prepare(`
      SELECT u.id, u.first_name, u.last_name, u.employee_id, u.role,
             a.id AS attendance_id, a.date, a.notes,
             a.status as today_status, a.login_time, a.logout_time, a.working_hours, a.overtime_hours, a.overtime_manual, a.pause_minutes, a.pause_start_time, a.pause_end_time,
             a.latitude, a.longitude, a.location_accuracy, a.location_captured_at
      FROM users u
      LEFT JOIN attendance a ON a.user_id = u.id AND a.date = ?
      WHERE u.status = 'active'
      ORDER BY u.first_name, u.last_name
    `).all(today);
    return rows;
  }

  static async getUserHistory(userId: string, year: number, month: number, startDate?: string, endDate?: string, includeHolidays = false) {
    const start = startDate || `${year}-${String(month).padStart(2, '0')}-01`;
    const end = endDate || (() => {
      const lastDay = new Date(year, month, 0).getDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    })();

    const holidayClause = includeHolidays ? '' : "AND a.status != 'holiday'";

    // Include accepted extra work in the person's sheet. Days that only have
    // accepted extra work (no attendance row, e.g. Sunday) are synthesised as
    // blank rows that carry extra_work_hours only. When holidays are hidden, a
    // holiday row must not suppress the synthetic row either — otherwise
    // extra work logged on a declared holiday vanishes from the day list.
    const visibleRowExists = includeHolidays
      ? 'a2.user_id = xw.user_id AND a2.date = xw.date'
      : "a2.user_id = xw.user_id AND a2.date = xw.date AND a2.status != 'holiday'";
    const records = await db.prepare(`
      SELECT a.id, a.user_id, a.date, a.status, a.login_time, a.logout_time, a.working_hours, a.overtime_hours, a.overtime_manual, a.pause_start_time, a.pause_end_time, a.pause_minutes, a.latitude, a.longitude, a.location_accuracy, a.location_captured_at, a.notes, a.created_at, a.updated_at,
             COALESCE((SELECT SUM(xw.hours) FROM attendance_extra_work xw WHERE xw.user_id = a.user_id AND xw.date = a.date AND xw.accepted = 1), 0) AS extra_work_hours
      FROM attendance a WHERE a.user_id = ? AND a.date >= ? AND a.date <= ? ${holidayClause}
      UNION ALL
      SELECT CONCAT('xw-', xw.user_id, '-', DATE_FORMAT(xw.date, '%Y-%m-%d')) AS id, xw.user_id, xw.date,
             NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
             SUM(xw.hours) AS extra_work_hours
      FROM attendance_extra_work xw
      WHERE xw.user_id = ? AND xw.date >= ? AND xw.date <= ? AND xw.accepted = 1
        AND NOT EXISTS (SELECT 1 FROM attendance a2 WHERE ${visibleRowExists})
      GROUP BY xw.user_id, xw.date
      ORDER BY date DESC
    `).all(userId, start, end, userId, start, end);

    const isMonthView = !startDate && !endDate;
    const overtime = isMonthView
      ? await AttendanceService.calculateMonthlyOvertime(userId, year, month, getISTDate(), false)
      : await computeOvertimeForWindow(userId, start, end, getISTDate());

    const pauseRow = await db.prepare(
      'SELECT COALESCE(SUM(pause_minutes), 0) as total FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? AND logout_time IS NOT NULL'
    ).get(userId, start, end) as any;

    const extraWorkRow = await db.prepare('SELECT COALESCE(SUM(hours), 0) as total FROM attendance_extra_work WHERE user_id = ? AND date >= ? AND date <= ? AND accepted = 1').get(userId, start, end) as any;

    return {
      year, month,
      records,
      summary: normalizeAttendanceSummary((records as any[]).reduce((acc: Record<string, number>, r: any) => { if (r.status) acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {} as Record<string, number>)),
      totalWorkingHours: overtime.actualHours,
      totalOvertimeHours: overtime.overtimeHours,
      standardHours: overtime.standardHours,
      overtimeDays: Math.floor(overtime.overtimeHours / 8),
      totalPauseMinutes: Number(pauseRow?.total ?? 0),
      totalExtraWorkHours: Number(extraWorkRow?.total ?? 0),
      hasManualOvertime: overtime.hasManualOvertime,
    };
  }

  static async bulkDelete(input: any) {
    const normalizedDate = input.date ? input.date : null;
    const startDate = input.startDate ?? (normalizedDate ? normalizedDate : undefined);
    const endDate = input.endDate ?? (normalizedDate ? normalizedDate : undefined);

    const conds: string[] = []; const params: any[] = [];
    if (input.userId) { conds.push('user_id = ?'); params.push(input.userId); }
    if (input.userIds && input.userIds.length > 0) {
      const placeholders = input.userIds.map(() => '?').join(',');
      conds.push(`user_id IN (${placeholders})`);
      params.push(...input.userIds);
    }
    if (input.status) { conds.push('status = ?'); params.push(input.status); }
    if (input.statuses && input.statuses.length > 0) {
      const placeholders = input.statuses.map(() => '?').join(',');
      conds.push(`status IN (${placeholders})`);
      params.push(...input.statuses);
    }
    if (startDate) { conds.push('date >= ?'); params.push(startDate); }
    if (endDate) { conds.push('date <= ?'); params.push(endDate); }

    const hasAnyFilter = !!(input.userId || (input.userIds && input.userIds.length > 0) || input.status || (input.statuses && input.statuses.length > 0) || startDate || endDate);
    if (!hasAnyFilter) {
      throw new AppError(400, 'Deleting attendance requires at least one filter dimension (dates, statuses, or users). Refusing to delete the whole table.');
    }
    if (input.confirm !== 'DELETE') {
      throw new AppError(400, 'Deleting attendance requires confirm=DELETE');
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const count = (await db.prepare(`SELECT COUNT(*) as c FROM attendance ${where}`).get(...params) as any).c;

    let deleted = 0;
    if (count > 0) {
      const result = await db.transaction(async () => {
        return await db.prepare(`DELETE FROM attendance ${where}`).run(...params);
      })();
      deleted = result.changes;
    }
    const result = { deleted, scope: { userId: input.userId ?? null, userIds: input.userIds ?? null, status: input.status ?? null, startDate: startDate ?? null, endDate: endDate ?? null, date: normalizedDate } };
    await invalidateAttendanceCache();
    return result;
  }

  static async update(id: string, input: any, userId?: string, accessLevel?: string, ipAddress?: string) {
    const existing = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(id) as any;
    if (!existing) throw new AppError(404, 'Record not found');
    const isAdmin = accessLevel === 'director' || accessLevel === 'hr';

    // Non-admins may only update their own attendance record, and only location fields.
    if (!isAdmin) {
      if (!userId || existing.user_id !== userId) throw new AppError(403, 'Cannot edit attendance of another employee');
      const allowedForSelf = ['latitude', 'longitude', 'accuracy', 'locationCapturedAt'];
      const requested = Object.keys(input ?? {}).filter((k) => input[k] !== undefined);
      const disallowed = requested.filter((k) => !allowedForSelf.includes(k));
      if (disallowed.length > 0) throw new AppError(403, `Only location fields can be updated by an employee (disallowed: ${disallowed.join(', ')})`);
      // Enforce the director-controlled location toggle on the server too (the client may be stale).
      if (requested.some((k) => allowedForSelf.includes(k))) {
        // Employees may only attach location to today's record (or yesterday's
        // just-closed stale record while the GPS fix lands). Older records are
        // HR-only.
        const recDate = dateOnly(existing.date);
        const updatedMs = existing.updated_at ? parseUTC(String(existing.updated_at)).getTime() : 0;
        const recentlyClosed = !!existing.logout_time && Date.now() - updatedMs <= 10 * 60000;
        const istNow = getISTNow();
        istNow.setUTCDate(istNow.getUTCDate() - 1);
        const yesterday = istNow.toISOString().split('T')[0]!;
        const editableDate = recDate === getISTDate() || (recDate === yesterday && recentlyClosed);
        if (!editableDate) {
          throw new AppError(403, "Location can only be updated for today's attendance record");
        }
        const priv = await db.prepare('SELECT location_enabled FROM users WHERE id = ?').get(existing.user_id) as any;
        if (priv && Number(priv.location_enabled) === 0) throw new AppError(403, 'Location capture is disabled for your account (director-controlled).');
      }
    }

    // Auto-calculate hours/pause from the edited times when the caller did not supply the
    // computed fields explicitly. Overtime uses the same 8-hour (480 min) workday threshold as check-out.
    let autoOvertimeComputed = false;
    if (isAdmin && (input.loginTime !== undefined || input.logoutTime !== undefined || input.pauseStartTime !== undefined || input.pauseEndTime !== undefined)) {
      const eff = (key: string, dbVal: any) => {
        if (input[key] !== undefined && String(input[key]).trim() !== '') {
          const d = parseUTC(String(input[key]));
          if (!isNaN(d.getTime())) return d;
        }
        return dbVal ? parseUTC(String(dbVal)) : null;
      };
      const login = eff('loginTime', existing.login_time);
      const logout = eff('logoutTime', existing.logout_time);
      const ps = eff('pauseStartTime', existing.pause_start_time);
      const pe = eff('pauseEndTime', existing.pause_end_time);
      const minsBetween = (a: Date | null, b: Date | null): number | null => (a && b && !isNaN(a.getTime()) && !isNaN(b.getTime()) ? Math.round((b.getTime() - a.getTime()) / 60000) : null);

      let pauseMinutes: number | null = null;
      const sessionPause = minsBetween(ps, pe);
      if (sessionPause !== null) pauseMinutes = Math.max(0, sessionPause);
      else if (input.pauseMinutes === undefined) pauseMinutes = Number(existing.pause_minutes ?? 0) || 0;

      if (login && logout && input.workingHours === undefined) {
        const raw = Math.max(0, Math.round((logout.getTime() - login.getTime()) / 60000));
        const pause = pauseMinutes ?? 0;
        const workMinutes = Math.max(0, raw - pause);
        (input as any).workingHours = Math.round((workMinutes / 60) * 100) / 100;
        if (input.overtimeHours === undefined) {
          (input as any).overtimeHours = Math.max(0, Math.round((raw - pause - 480) / 60 * 100) / 100);
          autoOvertimeComputed = true;
        }
        if (sessionPause !== null && input.pauseMinutes === undefined) {
          (input as any).pauseMinutes = pauseMinutes;
        }
      } else if (sessionPause !== null && input.pauseMinutes === undefined) {
        (input as any).pauseMinutes = pauseMinutes;
      }
    }

    const sets: string[] = ["updated_at = NOW()"]; const params: any[] = [];
    // Admin-only fields — skip entirely for non-admins
    const adminOnly = !isAdmin;
    if (input.status && !adminOnly) { sets.push('status = ?'); params.push(input.status); }
    if (input.loginTime && !adminOnly) { sets.push('login_time = ?'); params.push(input.loginTime); }
    if (input.logoutTime && !adminOnly) { sets.push('logout_time = ?'); params.push(input.logoutTime); }
    if (input.workingHours !== undefined && !adminOnly) {
      if (input.workingHours < 0 || input.workingHours > 24) throw new AppError(400, 'Working hours must be between 0 and 24');
      sets.push('working_hours = ?'); params.push(input.workingHours);
    }
    if (input.overtimeHours !== undefined && !adminOnly) {
      if (input.overtimeHours < 0 || input.overtimeHours > 24) throw new AppError(400, 'Overtime hours must be between 0 and 24');
      sets.push('overtime_hours = ?'); params.push(input.overtimeHours);
    }
    // A manual HR overtime value is authoritative for that day; an automatic
    // time-based recompute clears the override so the day returns to auto.
    if (input.overtimeManual !== undefined && !adminOnly) {
      sets.push('overtime_manual = ?'); params.push(input.overtimeManual ? 1 : 0);
    } else if (autoOvertimeComputed) {
      sets.push('overtime_manual = 0');
    } else if (input.overtimeHours !== undefined && !adminOnly) {
      sets.push('overtime_manual = 1');
    }
    if (input.pauseStartTime !== undefined && !adminOnly) { sets.push('pause_start_time = ?'); params.push(input.pauseStartTime); }
    if (input.pauseEndTime !== undefined && !adminOnly) { sets.push('pause_end_time = ?'); params.push(input.pauseEndTime); }
    if (input.pauseMinutes !== undefined && !adminOnly) {
      if (input.pauseMinutes < 0 || input.pauseMinutes > 480) throw new AppError(400, 'Pause minutes must be between 0 and 480');
      sets.push('pause_minutes = ?'); params.push(input.pauseMinutes);
    }
    if (input.notes !== undefined && !adminOnly) { sets.push('notes = ?'); params.push(input.notes); }
    if (input.latitude !== undefined) { sets.push('latitude = ?'); params.push(input.latitude); }
    if (input.longitude !== undefined) { sets.push('longitude = ?'); params.push(input.longitude); }
    if (input.accuracy !== undefined) { sets.push('location_accuracy = ?'); params.push(input.accuracy); }
    if (input.locationCapturedAt !== undefined) { sets.push('location_captured_at = ?'); params.push(input.locationCapturedAt); }
    params.push(id);
    await db.prepare(`UPDATE attendance SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    await invalidateAttendanceCache();
    const updated = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
    // Log a short diff of what changed
    try {
      const before = isAdmin ? existing : { latitude: existing.latitude, longitude: existing.longitude, location_accuracy: existing.location_accuracy, location_captured_at: existing.location_captured_at };
      await ActivityLogsService.createFromDiff(userId ?? null, isAdmin ? 'update_attendance' : 'update_attendance_location', 'attendance', id, before, updated, undefined, ipAddress);
    } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    emitAttendanceUpdated(existing.user_id, updated);
    return updated;
  }

  static async getMonthlySummary(userId: string, year: number, month: number) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const end = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    // Single source of truth: prorated standard, actual (including today's live
    // time), manual adjustments and the resulting overtime. Read-only: GET must
    // not write a monthly snapshot.
    const overtime = await AttendanceService.calculateMonthlyOvertime(userId, year, month, getISTDate(), false);

    const statusRows = await db.prepare('SELECT status, count(*) as count FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? GROUP BY status').all(userId, start, end) as any[];
    const summary: Record<string, number> = {};
    for (const r of statusRows) summary[r.status] = r.count;
    const normalizedSummary = normalizeAttendanceSummary(summary);

    const pauseRow = await db.prepare(
      'SELECT COALESCE(SUM(pause_minutes), 0) as total FROM attendance WHERE user_id = ? AND date >= ? AND date <= ? AND logout_time IS NOT NULL'
    ).get(userId, start, end) as any;

    // Extra work is separate from working/overtime hours and only counts once HR accepts it.
    const extraWorkRow = await db.prepare('SELECT COALESCE(SUM(hours), 0) as total FROM attendance_extra_work WHERE user_id = ? AND date >= ? AND date <= ? AND accepted = 1').get(userId, start, end) as any;
    const totalExtraWorkHours = Number(extraWorkRow?.total ?? 0);

    const totalWorkingHours = overtime.actualHours;
    const standardHours = overtime.standardHours;
    const totalOvertimeHours = overtime.overtimeHours;
    const totalPauseMinutes = Number(pauseRow?.total ?? 0);

    return {
      year, month,
      summary: normalizedSummary,
      totalWorkingHours,
      totalOvertimeHours,
      standardHours,
      regularHours: Math.max(0, Math.round((totalWorkingHours - totalOvertimeHours) * 100) / 100),
      totalPauseMinutes,
      totalExtraWorkHours,
      hasManualOvertime: overtime.hasManualOvertime,
    };
  }

  static async calculateMonthlyOvertime(userId: string, year: number, month: number, asOfDate: string = getISTDate(), persist = true): Promise<OvertimeComputation> {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const end = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const overtime = await computeOvertimeForWindow(userId, start, end, asOfDate);

    // Reads (GET /monthly, history) stay side-effect free; only the cron and
    // explicit recalculation persist a snapshot.
    if (persist) {
      const id = uuid();
      await db.prepare(
        "INSERT INTO monthly_overtime (id, user_id, year, month, standard_hours, actual_hours, overtime_hours, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW()) ON DUPLICATE KEY UPDATE standard_hours = VALUES(standard_hours), actual_hours = VALUES(actual_hours), overtime_hours = VALUES(overtime_hours), updated_at = NOW()"
      ).run(id, userId, year, month, overtime.standardHours, overtime.actualHours, overtime.overtimeHours);
    }

    return overtime;
  }

  static async getMonthlyOvertime(userId: string, year: number, month: number) {
    // Read-only: compute the live value but never persist a snapshot from a GET.
    const overtime = await this.calculateMonthlyOvertime(userId, year, month, getISTDate(), false);
    const stored = await db.prepare(
      'SELECT id, created_at, updated_at FROM monthly_overtime WHERE user_id = ? AND year = ? AND month = ?'
    ).get(userId, year, month) as any;
    return {
      id: stored?.id ?? null,
      user_id: userId,
      year, month,
      standard_hours: overtime.standardHours,
      actual_hours: overtime.actualHours,
      overtime_hours: overtime.overtimeHours,
      created_at: stored?.created_at ?? null,
      updated_at: stored?.updated_at ?? null,
    };
  }

  static async getMonthlyOvertimeAll(year: number, month: number) {
    // Read-only: the report is computed live per user, but a GET must never
    // write a monthly snapshot. LEFT JOIN users so people without a stored row
    // are still listed (with their computed values).
    const rows = await db.prepare(`
      SELECT u.id AS user_id, u.first_name, u.last_name, u.employee_id,
             d.name AS department_name,
             ? AS year, ? AS month,
             COALESCE(mo.standard_hours, 0) AS standard_hours,
             COALESCE(mo.actual_hours, 0) AS actual_hours,
             COALESCE(mo.overtime_hours, 0) AS overtime_hours,
             mo.id AS id, mo.updated_at AS updated_at
      FROM users u
      LEFT JOIN monthly_overtime mo ON mo.user_id = u.id AND mo.year = ? AND mo.month = ?
      LEFT JOIN departments d ON u.department_id = d.id
      WHERE u.status = 'active'
      ORDER BY u.first_name, u.last_name
    `).all(year, month, year, month) as any[];

    for (const row of rows) {
      try {
        const overtime = await this.calculateMonthlyOvertime(row.user_id, year, month, getISTDate(), false);
        row.standard_hours = overtime.standardHours;
        row.actual_hours = overtime.actualHours;
        row.overtime_hours = overtime.overtimeHours;
      } catch (e: any) {
        console.error(`[Attendance] Overtime calc failed for ${row.user_id}:`, e.message);
      }
    }
    return rows;
  }

  static async recalculateAllOvertime(year: number, month: number): Promise<void> {
    const users = await db.prepare("SELECT id FROM users WHERE status = 'active'").all() as any[];
    for (const user of users) {
      try {
        await this.calculateMonthlyOvertime(user.id, year, month);
      } catch (e: any) {
        console.error(`[Attendance] Overtime calc failed for ${user.id}:`, e.message);
      }
    }
  }
}
