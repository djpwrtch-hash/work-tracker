import db, { uuid } from '../../db/index.js';
import { AppError } from '../../lib/app-error.js';
import { getISTDate } from '../../lib/time.js';
import { AttendanceService } from '../attendance/attendance.service.js';
import { LeavesService } from '../leaves/leaves.service.js';
import { validateSectionPayload } from './appraisals.schema.js';

const WORKS_LABELS: Record<string, string> = {
  A: 'Quality of work',
  B: 'New lead / business ideas',
  C: 'Gathering technical knowledge on your own interest to improve work quality',
  D: 'Completed in a time-bound manner as desired by your team mate',
  E: 'Leadership attitude in the work',
  F: 'Control of cost during handling the work',
  G: 'Client interaction / feedback on your work',
  H: 'Brand value / monetary benefit to the organization',
};

const monthRange = (year: number, month: number) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(year, month, 0).getDate();
  const start = `${year}-${pad(month)}-01`;
  const end = `${year}-${pad(month)}-${pad(lastDay)}`;
  const endExclusive = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  return { start, end, endExclusive, lastDay };
};

function parsePayloads(rows: any[]): Record<string, any> | null {
  if (!rows || rows.length === 0) return null;
  const data: Record<string, any> = {};
  for (const r of rows) {
    try { data[r.section] = JSON.parse(r.payload); } catch { data[r.section] = null; }
  }
  return data;
}

function mapForm(row: any, dataRows: any[] = []) {
  return {
    id: row.id,
    userId: row.user_id,
    year: row.year,
    month: row.month,
    status: row.status,
    submittedAt: row.submitted_at ?? null,
    reviewedAt: row.reviewed_at ?? null,
    reviewComment: row.review_comment ?? null,
    reviewedById: row.reviewed_by_id ?? null,
    employee: {
      id: row.user_id,
      firstName: row.first_name,
      lastName: row.last_name,
      employeeId: row.employee_id,
      designation: row.designation ?? null,
      qualification: row.qualification ?? null,
      joiningDate: row.joining_date ? String(row.joining_date).slice(0, 10) : null,
    },
    data: parsePayloads(dataRows),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FORM_JOIN = `SELECT f.*, u.first_name, u.last_name, u.employee_id, u.designation, u.qualification, u.joining_date
  FROM appraisal_forms f JOIN users u ON f.user_id = u.id`;

/**
 * Fill employee_data from the users table. Values typed in the form win, but
 * anything blank/missing (notably D.O.J.) comes from the database so the form
 * never shows empty profile data that already exists.
 */
function mergeUserDefaults(section: any, user: any) {
  const defaults: Record<string, string> = {
    name: `${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim(),
    designation: user?.designation ?? '',
    grade: '',
    qualification: user?.qualification ?? '',
    joiningDate: user?.joining_date ? String(user.joining_date).slice(0, 10) : '',
  };
  const provided = section && typeof section === 'object' ? section : {};
  const out: Record<string, any> = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = (provided as any)[key];
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  }
  return out;
}

async function loadFormById(id: string) {
  const row = await db.prepare(`${FORM_JOIN} WHERE f.id = ?`).get(id) as any;
  if (!row) throw new AppError(404, 'Appraisal not found');
  const dataRows = await db.prepare('SELECT section, payload FROM appraisal_form_data WHERE form_id = ?').all(id) as any[];
  return mapForm(row, dataRows);
}

async function buildPlanVsProgress(userId: string, year: number, month: number) {
  const { start, end, lastDay } = monthRange(year, month);

  const plans = await db.prepare('SELECT id, date, planned_work, status, submitted_at FROM work_plans WHERE user_id = ? AND date >= ? AND date <= ?').all(userId, start, end) as any[];
  const planByDate = new Map<string, any>();
  for (const p of plans) planByDate.set(String(p.date).slice(0, 10), p);

  const itemsByPlan = new Map<string, any[]>();
  if (plans.length > 0) {
    const placeholders = plans.map(() => '?').join(',');
    const items = await db.prepare(`SELECT plan_id, point_number, item_text, priority, estimated_hours FROM work_plan_items WHERE plan_id IN (${placeholders}) ORDER BY point_number ASC`).all(...plans.map((p: any) => p.id)) as any[];
    for (const it of items) {
      if (!itemsByPlan.has(it.plan_id)) itemsByPlan.set(it.plan_id, []);
      itemsByPlan.get(it.plan_id)!.push(it);
    }
  }

  const reports = await db.prepare('SELECT id, date, work_completed_today, current_progress, pending_work, blockers, tomorrow_plan, status, submitted_at FROM work_reports WHERE user_id = ? AND date >= ? AND date <= ?').all(userId, start, end) as any[];
  const reportByDate = new Map<string, any>();
  for (const r of reports) reportByDate.set(String(r.date).slice(0, 10), r);

  const pad = (n: number) => String(n).padStart(2, '0');
  const days: any[] = [];
  for (let day = 1; day <= lastDay; day++) {
    const date = `${year}-${pad(month)}-${pad(day)}`;
    const plan = planByDate.get(date);
    const report = reportByDate.get(date);
    days.push({
      date,
      planned: {
        text: plan?.planned_work ?? null,
        status: plan?.status ?? null,
        submittedAt: plan?.submitted_at ?? null,
        items: plan ? (itemsByPlan.get(plan.id) ?? []).map((it) => ({
          pointNumber: it.point_number,
          text: it.item_text,
          priority: it.priority,
          estimatedHours: it.estimated_hours != null ? Number(it.estimated_hours) : null,
        })) : [],
      },
      progress: {
        reportId: report?.id ?? null,
        workCompletedToday: report?.work_completed_today ?? null,
        currentProgress: report?.current_progress ?? null,
        pendingWork: report?.pending_work ?? null,
        blockers: report?.blockers ?? null,
        tomorrowPlan: report?.tomorrow_plan ?? null,
        status: report?.status ?? null,
        submittedAt: report?.submitted_at ?? null,
      },
    });
  }
  return days;
}

async function buildPerformance(userId: string, formData: Record<string, any> | null, year: number, month: number) {
  const { start, endExclusive } = monthRange(year, month);
  const workRatings: any[] = Array.isArray(formData?.works?.workRatings) ? formData.works.workRatings : [];

  // Average each A-H criterion across the rated works, and keep the per-work
  // totals (8 criteria x 10 = 80 max) so the summary can show the full grid.
  const sums: Record<string, { total: number; count: number }> = {};
  for (const letter of Object.keys(WORKS_LABELS)) sums[letter] = { total: 0, count: 0 };
  for (const entry of workRatings) {
    for (const letter of Object.keys(WORKS_LABELS)) {
      const v = entry?.ratings?.[letter];
      if (typeof v === 'number') {
        sums[letter]!.total += v;
        sums[letter]!.count += 1;
      }
    }
  }
  const works = Object.entries(WORKS_LABELS).map(([letter, label]) => ({
    letter,
    label,
    rating: sums[letter]!.count > 0 ? Math.round((sums[letter]!.total / sums[letter]!.count) * 10) / 10 : null,
  }));

  const ratedWorks = workRatings.map((entry: any) => {
    const values = Object.values(entry?.ratings ?? {}).filter((v): v is number => typeof v === 'number');
    const total = values.reduce((a, b) => a + b, 0);
    return {
      work: entry?.work ?? '',
      ratings: entry?.ratings ?? {},
      total,
      max: 80,
      percent: Math.round((total / 80) * 1000) / 10,
    };
  });

  // Auto-pick the "best 2-5 works" from tasks assigned to (or created by) the
  // employee in the period, preferring completed and higher-effort tasks.
  const tasks = await db.prepare(`
    SELECT t.title, t.status, t.actual_hours, t.estimated_hours
    FROM tasks t
    WHERE t.id IN (
      SELECT task_id FROM task_assignments WHERE user_id = ?
      UNION SELECT id FROM tasks WHERE created_by_id = ?
    )
    AND ((t.created_at >= ? AND t.created_at < ?) OR (t.completed_at >= ? AND t.completed_at < ?))
    ORDER BY CASE WHEN t.status = 'completed' THEN 0 ELSE 1 END,
      COALESCE(t.actual_hours, t.estimated_hours, 0) DESC,
      t.estimated_hours DESC
    LIMIT 5
  `).all(userId, userId, start, endExclusive, start, endExclusive) as any[];

  return {
    works,
    ratedWorks,
    bestWorks: tasks.map((t) => ({
      title: t.title,
      status: t.status,
      actualHours: t.actual_hours != null ? Number(t.actual_hours) : null,
      estimatedHours: t.estimated_hours != null ? Number(t.estimated_hours) : null,
      completed: t.status === 'completed',
    })),
    competencies: formData?.competencies?.items ?? [],
    overall: formData?.competencies?.overall ?? null,
    nextWorkPlan: formData?.works?.nextWorkPlan ?? null,
    nextStrategy: formData?.works?.nextStrategy ?? null,
    restrictions: formData?.works?.restrictions ?? '',
    trainingSuggestions: formData?.works?.trainingSuggestions ?? '',
    teamMateOrder: formData?.works?.teamMateOrder ?? [],
  };
}

async function computeTodayWorkMinutes(userId: string) {
  const today = getISTDate();
  const rows = await db.prepare('SELECT login_time, logout_time, working_hours, pause_minutes, pause_start_time, pause_end_time FROM attendance WHERE user_id = ? AND date = ?').all(userId, today) as any[];
  const now = Date.now();
  let minutes = 0;
  for (const r of rows) {
    if (!r.login_time) continue;
    if (r.logout_time && r.working_hours != null) { minutes += Number(r.working_hours) * 60; continue; }
    const login = new Date(r.login_time).getTime();
    const end = r.logout_time ? new Date(r.logout_time).getTime() : now;
    let pause = Number(r.pause_minutes ?? 0);
    if (!r.logout_time && r.pause_start_time && !r.pause_end_time) {
      pause += (now - new Date(r.pause_start_time).getTime()) / 60000;
    }
    minutes += Math.max(0, (end - login) / 60000 - pause);
  }
  return Math.max(0, Math.round(minutes));
}

export class AppraisalsService {
  static async create(userId: string, input: any, accessLevel: string) {
    const today = getISTDate();
    const year = input.year ?? parseInt(today.slice(0, 4), 10);
    const month = input.month ?? parseInt(today.slice(5, 7), 10);

    const isElevated = accessLevel === 'director' || accessLevel === 'hr';
    const targetUserId: string = input.userId ?? userId;
    if (targetUserId !== userId && !isElevated) {
      throw new AppError(403, 'Cannot create an appraisal for another user');
    }

    const existing = await db.prepare('SELECT id FROM appraisal_forms WHERE user_id = ? AND year = ? AND month = ?').get(targetUserId, year, month);
    if (existing) throw new AppError(409, 'An appraisal already exists for this month');

    const user = await db.prepare('SELECT first_name, last_name, designation, qualification, joining_date FROM users WHERE id = ?').get(targetUserId) as any;
    if (!user) throw new AppError(404, 'User not found');

    const data: Record<string, any> = {};
    if (input.data && typeof input.data === 'object') {
      for (const [section, payload] of Object.entries(input.data)) {
        if (payload === undefined) continue;
        data[section] = validateSectionPayload(
          section,
          section === 'employee_data' ? mergeUserDefaults(payload, user) : payload,
        );
      }
    }
    // Always backfill profile data (name/designation/qualification/D.O.J.) that
    // was left blank in the payload from the users table.
    data.employee_data = mergeUserDefaults(data.employee_data, user);
    // Leave figures live in the database (leaves table) - snapshot them into the
    // form instead of asking the employee to type them.
    if (!data.leave_status) {
      const balance = await LeavesService.getBalance(targetUserId, year);
      const b = balance.balances;
      data.leave_status = {
        opening: { casual: b.casual?.total ?? 0, sick: b.sick?.total ?? 0, proposal: b.proposal?.total ?? 0 },
        claimed: { casual: b.casual?.used ?? 0, sick: b.sick?.used ?? 0, proposal: b.proposal?.used ?? 0 },
        closing: { casual: b.casual?.remaining ?? 0, sick: b.sick?.remaining ?? 0, proposal: b.proposal?.remaining ?? 0 },
      };
    }

    const id = uuid();
    try {
      await db.transaction(async () => {
        await db.prepare('INSERT INTO appraisal_forms (id, user_id, year, month, status) VALUES (?, ?, ?, ?, ?)').run(id, targetUserId, year, month, 'draft');
        for (const [section, payload] of Object.entries(data)) {
          await db.prepare('INSERT INTO appraisal_form_data (id, form_id, section, payload, position) VALUES (?, ?, ?, ?, 0)').run(uuid(), id, section, JSON.stringify(payload));
        }
      })();
    } catch (e: any) {
      // Two tabs can race past the pre-check; the unique key catches it.
      if (e?.code === 'ER_DUP_ENTRY') throw new AppError(409, 'An appraisal already exists for this month');
      throw e;
    }
    return await loadFormById(id);
  }

  static async list(input: any, userId: string, accessLevel: string) {
    const { page = 1, limit = 50, year, month, status, userId: filterUserId } = input;
    const offset = (page - 1) * limit;
    const conds: string[] = [];
    const params: any[] = [];

    if (accessLevel === 'employee') { conds.push('f.user_id = ?'); params.push(userId); }
    else if (filterUserId) { conds.push('f.user_id = ?'); params.push(filterUserId); }
    if (year) { conds.push('f.year = ?'); params.push(year); }
    if (month) { conds.push('f.month = ?'); params.push(month); }
    if (status) { conds.push('f.status = ?'); params.push(status); }

    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const count = (await db.prepare(`SELECT count(*) as c FROM appraisal_forms f ${where}`).get(...params) as any).c;
    const rows = await db.prepare(`${FORM_JOIN} ${where} ORDER BY f.year DESC, f.month DESC, f.created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as any[];

    const dataByForm: Record<string, any[]> = {};
    if (rows.length > 0) {
      const placeholders = rows.map(() => '?').join(',');
      const dataRows = await db.prepare(`SELECT form_id, section, payload FROM appraisal_form_data WHERE form_id IN (${placeholders})`).all(...rows.map((r) => r.id)) as any[];
      for (const d of dataRows) (dataByForm[d.form_id] ??= []).push(d);
    }

    return { items: rows.map((r) => mapForm(r, dataByForm[r.id] ?? [])), total: count, page, limit };
  }

  static async getById(id: string, userId: string, accessLevel: string) {
    const row = await db.prepare(`${FORM_JOIN} WHERE f.id = ?`).get(id) as any;
    if (!row) throw new AppError(404, 'Appraisal not found');
    if (accessLevel === 'employee' && row.user_id !== userId) throw new AppError(403, 'Forbidden');
    const dataRows = await db.prepare('SELECT section, payload FROM appraisal_form_data WHERE form_id = ?').all(id) as any[];
    return mapForm(row, dataRows);
  }

  static async update(id: string, userId: string, input: any, accessLevel: string) {
    const form = await db.prepare('SELECT * FROM appraisal_forms WHERE id = ?').get(id) as any;
    if (!form) throw new AppError(404, 'Appraisal not found');

    const isOwner = form.user_id === userId;
    const isReviewer = accessLevel === 'director' || accessLevel === 'hr';
    const sections = Object.keys(input.data ?? {});

    if (!isOwner && !isReviewer) throw new AppError(403, 'Cannot update others appraisal');

    if (form.status === 'submitted') {
      // While awaiting review only the reporting officer may add the
      // competency comments and superior signature; everything else is locked.
      if (isOwner) throw new AppError(409, 'Only draft or rejected appraisals can be updated');
      const allowed = ['competencies', 'signatures'];
      const denied = sections.filter((s) => !allowed.includes(s));
      if (denied.length > 0) throw new AppError(403, `A reviewer can only update competencies and signatures (got: ${denied.join(', ')})`);
    } else if (form.status !== 'draft' && form.status !== 'rejected') {
      throw new AppError(409, 'Only draft or rejected appraisals can be updated');
    }

    const validated: Array<[string, any]> = [];
    const needsUserDefaults = sections.includes('employee_data');
    const owner = needsUserDefaults
      ? await db.prepare('SELECT first_name, last_name, designation, qualification, joining_date FROM users WHERE id = ?').get(form.user_id) as any
      : null;
    for (const [section, payload] of Object.entries(input.data ?? {})) {
      if (payload === undefined) continue;
      validated.push([
        section,
        validateSectionPayload(section, section === 'employee_data' ? mergeUserDefaults(payload, owner) : payload),
      ]);
    }

    await db.transaction(async () => {
      for (const [section, payload] of validated) {
        await db.prepare('DELETE FROM appraisal_form_data WHERE form_id = ? AND section = ?').run(id, section);
        await db.prepare('INSERT INTO appraisal_form_data (id, form_id, section, payload, position) VALUES (?, ?, ?, ?, 0)').run(uuid(), id, section, JSON.stringify(payload));
      }
      await db.prepare('UPDATE appraisal_forms SET updated_at = NOW() WHERE id = ?').run(id);
    })();
    return await loadFormById(id);
  }

  static async submit(id: string, userId: string, accessLevel: string) {
    const form = await db.prepare('SELECT * FROM appraisal_forms WHERE id = ?').get(id) as any;
    if (!form) throw new AppError(404, 'Appraisal not found');
    const isElevated = accessLevel === 'director' || accessLevel === 'hr';
    if (form.user_id !== userId && !isElevated) throw new AppError(403, 'Cannot submit others appraisal');
    if (form.status !== 'draft' && form.status !== 'rejected') throw new AppError(409, 'Appraisal is not in a submittable state');

    const dataRows = await db.prepare('SELECT section, payload FROM appraisal_form_data WHERE form_id = ?').all(id) as any[];
    const data = parsePayloads(dataRows) ?? {};
    const missing: string[] = [];
    if (!data.employee_data || !String(data.employee_data.name ?? '').trim()) missing.push('Employee Data');
    if (!Array.isArray(data.works?.workRatings) || data.works.workRatings.length === 0) missing.push('Works Rating (at least one work)');
    if (!Array.isArray(data.competencies?.items) || data.competencies.items.length === 0) missing.push('Functional Competencies');
    if (!Array.isArray(data.proposal_report?.items) || data.proposal_report.items.length === 0) missing.push('Proposal / Report Checklist');
    const listEntries = Array.isArray(data.lists?.entries) ? data.lists.entries : [];
    if (!listEntries.some((e: any) => String(e?.from ?? '').trim() || String(e?.to ?? '').trim())) missing.push('Last Month → Next Month');
    if (!String(data.punctuality?.status ?? '').trim()) missing.push('Punctuality status');
    if (!String(data.signatures?.employee ?? '').trim()) missing.push('Employee signature');
    if (missing.length > 0) throw new AppError(400, `Complete the form before submitting: ${missing.join(', ')}`);

    await db.prepare("UPDATE appraisal_forms SET status = 'submitted', submitted_at = NOW(), updated_at = NOW() WHERE id = ?").run(id);
    return await loadFormById(id);
  }

  static async review(id: string, reviewedById: string, input: { status: 'approved' | 'rejected'; reviewComment?: string }) {
    const form = await db.prepare('SELECT * FROM appraisal_forms WHERE id = ?').get(id) as any;
    if (!form) throw new AppError(404, 'Appraisal not found');
    if (form.status !== 'submitted') throw new AppError(409, 'Appraisal not in reviewable state');
    if (form.user_id === reviewedById) throw new AppError(403, 'Cannot review your own appraisal');

    const upd = await db.prepare("UPDATE appraisal_forms SET status = ?, review_comment = ?, reviewed_by_id = ?, reviewed_at = NOW(), updated_at = NOW() WHERE id = ? AND status = 'submitted'")
      .run(input.status, input.reviewComment ?? null, reviewedById, id);
    if (upd.changes === 0) throw new AppError(409, 'Already reviewed');

    const reviewer = await db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(reviewedById) as any;
    const reviewerName = reviewer ? `${reviewer.first_name} ${reviewer.last_name}`.trim() : 'An admin';
    await db.prepare('INSERT INTO notifications (id, recipient_id, sender_id, title, message, type, link) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(uuid(), form.user_id, reviewedById, `Appraisal ${input.status}`, `Your self appraisal has been ${input.status} by ${reviewerName}${input.reviewComment ? `: ${input.reviewComment}` : ''}`, input.status === 'approved' ? 'success' : 'warning', '/appraisals');

    return await loadFormById(id);
  }

  static async remove(id: string, userId: string, accessLevel: string) {
    const form = await db.prepare('SELECT * FROM appraisal_forms WHERE id = ?').get(id) as any;
    if (!form) throw new AppError(404, 'Appraisal not found');
    if (accessLevel === 'employee') {
      if (form.user_id !== userId) throw new AppError(403, 'Cannot delete others appraisal');
      if (form.status !== 'draft') throw new AppError(409, 'Only draft appraisals can be deleted');
    }
    await db.prepare('DELETE FROM appraisal_forms WHERE id = ?').run(id);
    return { success: true };
  }

  /**
   * Employee-wise appraisal summary for a month: date-wise work plan vs work
   * progress side by side, attendance summary, leave status and performance.
   * Read-only (GET must not write).
   */
  static async getSummary(year: number, month: number, userId: string | undefined, requesterId: string, accessLevel: string) {
    let targetUserId = userId;
    if (accessLevel === 'employee') {
      if (targetUserId && targetUserId !== requesterId) throw new AppError(403, 'Forbidden');
      targetUserId = requesterId;
    }

    const users = targetUserId
      ? await db.prepare('SELECT id, employee_id, first_name, last_name, designation, qualification, joining_date FROM users WHERE id = ?').all(targetUserId) as any[]
      : await db.prepare('SELECT id, employee_id, first_name, last_name, designation, qualification, joining_date FROM users WHERE status = \'active\' ORDER BY first_name, last_name').all() as any[];

    const employees = [];
    for (const user of users) {
      const formRow = await db.prepare('SELECT * FROM appraisal_forms WHERE user_id = ? AND year = ? AND month = ?').get(user.id, year, month) as any;
      let form = null;
      let formData: Record<string, any> | null = null;
      if (formRow) {
        const dataRows = await db.prepare('SELECT section, payload FROM appraisal_form_data WHERE form_id = ?').all(formRow.id) as any[];
        formData = parsePayloads(dataRows);
        form = {
          id: formRow.id,
          status: formRow.status,
          submittedAt: formRow.submitted_at ?? null,
          reviewedAt: formRow.reviewed_at ?? null,
          reviewComment: formRow.review_comment ?? null,
          data: formData,
        };
      }

      const [attendance, leave] = await Promise.all([
        AttendanceService.getMonthlySummary(user.id, year, month),
        LeavesService.getBalance(user.id, year),
      ]);
      const planVsProgress = await buildPlanVsProgress(user.id, year, month);
      const performance = await buildPerformance(user.id, formData, year, month);
      const today = getISTDate();
      const isCurrentMonth = year === parseInt(today.slice(0, 4), 10) && month === parseInt(today.slice(5, 7), 10);
      const todayWorkMinutes = isCurrentMonth ? await computeTodayWorkMinutes(user.id) : null;

      employees.push({
        userId: user.id,
        employee: {
          id: user.id,
          firstName: user.first_name,
          lastName: user.last_name,
          employeeId: user.employee_id,
          designation: user.designation ?? null,
          qualification: user.qualification ?? null,
          joiningDate: user.joining_date ? String(user.joining_date).slice(0, 10) : null,
        },
        form,
        attendance,
        todayWorkMinutes,
        leave,
        planVsProgress,
        performance,
        punctuality: formData?.punctuality ?? null,
        signatures: formData?.signatures ?? null,
      });
    }

    return { year, month, employees };
  }
}
