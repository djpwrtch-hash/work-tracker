import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';
import db from '../../db/index.js';

const YEAR = 2026;
const MONTH = 4;

const fullData = {
  employee_data: { name: 'Test Employee', designation: 'Developer', grade: 'A', qualification: 'B.Tech', joiningDate: '2025-01-06' },
  works: {
    workRatings: [
      { work: 'First task', ratings: { A: 8, B: 7, C: 6, D: 5, E: 4, F: 3, G: 2, H: 1 } },
      { work: 'Second task', ratings: { A: 6, B: 6, C: 6, D: 6, E: 6, F: 6, G: 6, H: 6 } },
    ],
    restrictions: 'None',
    trainingSuggestions: 'Attend a course',
    nextWorkPlan: 'Plan for next month',
    nextStrategy: 'Strategy for next month',
    teamMateOrder: ['Second task', 'First task'],
  },
  competencies: {
    items: [
      { label: 'Performance on the Job', selfAppraisal: 85, officerComment: 'Strong' },
      { label: 'Technical Knowledge', selfAppraisal: 80, officerComment: 'Good' },
      { label: 'Leadership Competencies', selfAppraisal: 75, officerComment: 'Developing' },
      { label: 'Punctuality', selfAppraisal: 90, officerComment: 'On time' },
      { label: 'Sincerity', selfAppraisal: 88, officerComment: 'Honest' },
      { label: 'Effectiveness in Commercial Issues Handling', selfAppraisal: 70, officerComment: 'Needs work' },
      { label: 'Overall Rating', selfAppraisal: 80, officerComment: 'Satisfactory' },
    ],
    overall: 82,
    overallComment: 'Good overall',
  },
  leave_status: {
    opening: { casual: 2, sick: 1, proposal: 0 },
    claimed: { casual: 0, sick: 0, proposal: 0 },
    closing: { casual: 0, sick: 0, proposal: 0 },
  },
  proposal_report: {
    items: [
      { key: 'prop_report', label: 'Property report', done: true, withinTime: true, timeLine: '3 days' },
      { key: 'review', label: 'Review', done: true, withinTime: false, timeLine: '1 week' },
      { key: 'field_measurement', label: 'Field measurement', done: false, withinTime: null, timeLine: '' },
      { key: 'excel_development', label: 'Excel development', done: false, withinTime: null, timeLine: '' },
      { key: 'payment_followup', label: 'Payment follow-up', done: false, withinTime: null, timeLine: '' },
    ],
  },
  lists: {
    entries: [
      { from: 'cost-control area', to: 'Consolidate cost control' },
      { from: 'works released', to: 'Release completed works' },
      { from: 'works to release', to: 'Release pending works' },
      { from: 'new business ideas', to: 'Convert ideas to business' },
      { from: 'project-leader area', to: 'Lead projects' },
      { from: 'research/study', to: 'Study new topics' },
      { from: 'new enquiry/client', to: 'Get new clients' },
    ],
  },
  punctuality: { status: 'Good', bottomLineImprovement: 'Arrived on time' },
  signatures: { employee: 'Test Employee', immediateSuperior: 'Manager One' },
};

describe('appraisal form lifecycle', () => {
  it('employee creates an appraisal with all sections, duplicate is rejected', async () => {
    const user = await createUser({ firstName: 'Appraiser', lastName: 'One', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');

    const req = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, data: fullData });
    expect(req.status).toBe(201);
    expect(req.body.status).toBe('draft');
    expect(req.body.userId).toBe(user.id);
    expect(req.body.year).toBe(YEAR);
    expect(req.body.month).toBe(MONTH);
    expect(req.body.data.employee_data).toEqual(fullData.employee_data);
    expect(req.body.data.works.restrictions).toBe('None');
    expect(req.body.data.competencies.items).toHaveLength(7);
    expect(req.body.data.lists.entries).toHaveLength(7);

    const dup = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, data: fullData });
    expect(dup.status).toBe(409);
  });

  it('prefills employee_data from the user record when data is missing', async () => {
    const user = await createUser({ firstName: 'Prefill', lastName: 'Person', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const req = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH });
    expect(req.status).toBe(201);
    expect(req.body.data.employee_data).toEqual({
      name: 'Prefill Person',
      designation: '',
      grade: '',
      qualification: '',
      joiningDate: '',
    });
    // Leave figures are snapshotted from the database, not typed by the employee.
    const ls = req.body.data.leave_status;
    expect(ls).toBeDefined();
    for (const bucket of ['opening', 'claimed', 'closing']) {
      for (const t of ['casual', 'sick', 'proposal']) expect(typeof ls[bucket][t]).toBe('number');
    }
    expect(ls.closing.casual).toBe(ls.opening.casual - ls.claimed.casual);
    expect(ls.closing.sick).toBe(ls.opening.sick - ls.claimed.sick);
    expect(ls.closing.proposal).toBe(ls.opening.proposal - ls.claimed.proposal);
  });

  it('lists and fetches the created form with data', async () => {
    const user = await createUser({ firstName: 'List', lastName: 'Person', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, data: fullData });
    expect(create.status).toBe(201);
    const id = create.body.id;

    const listRes = await request(app)
      .get(`/api/v1/appraisals?year=${YEAR}&month=${MONTH}`)
      .set(authHeader(token));
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].id).toBe(id);
    expect(listRes.body.items[0].data.employee_data.name).toBe('Test Employee');
    expect(listRes.body.items[0].employee.id).toBe(user.id);

    const fetched = await request(app).get(`/api/v1/appraisals/${id}`).set(authHeader(token));
    expect(fetched.status).toBe(200);
    expect(fetched.body.id).toBe(id);
    expect(fetched.body.data.works.restrictions).toBe('None');
    expect(fetched.body.data.lists.entries).toHaveLength(7);
    expect(fetched.body.data.signatures.employee).toBe('Test Employee');
  });

  it('employee submits the form, HR reviews it', async () => {
    const user = await createUser({ firstName: 'Submit', lastName: 'Person', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, data: fullData });
    expect(create.status).toBe(201);
    const id = create.body.id;

    const submit = await request(app).post(`/api/v1/appraisals/${id}/submit`).set(authHeader(token));
    expect(submit.status).toBe(200);
    expect(submit.body.status).toBe('submitted');
    expect(submit.body.submittedAt).not.toBeNull();

    // Only a draft can be submitted / updated.
    const resubmit = await request(app).post(`/api/v1/appraisals/${id}/submit`).set(authHeader(token));
    expect(resubmit.status).toBe(409);

    const rejectNoComment = await request(app).post(`/api/v1/appraisals/${id}/review`).set(authHeader(hrToken)).send({ status: 'rejected' });
    expect(rejectNoComment.status).toBe(400);

    const review = await request(app)
      .post(`/api/v1/appraisals/${id}/review`)
      .set(authHeader(hrToken))
      .send({ status: 'approved', reviewComment: 'Well done' });
    expect(review.status).toBe(200);
    expect(review.body.status).toBe('approved');
    expect(review.body.reviewComment).toBe('Well done');
    expect(review.body.reviewedById).toBe(hr.id);
    expect(review.body.reviewedAt).not.toBeNull();

    // An employee cannot review.
    const empReview = await request(app).post(`/api/v1/appraisals/${id}/review`).set(authHeader(token)).send({ status: 'rejected', reviewComment: 'no' });
    expect(empReview.status).toBe(403);
  });

  it('cannot submit an incomplete form', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const create = await request(app).post('/api/v1/appraisals').set(authHeader(token)).send({ year: YEAR, month: MONTH });
    expect(create.status).toBe(201);
    const submit = await request(app).post(`/api/v1/appraisals/${create.body.id}/submit`).set(authHeader(token));
    expect(submit.status).toBe(400);
    expect(String(submit.body.error)).toContain('Complete the form');
  });

  it('submit requires punctuality, employee signature and last/next month lists', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const data = {
      ...fullData,
      lists: { entries: fullData.lists.entries.map(() => ({ from: '', to: '' })) },
      punctuality: { status: '', bottomLineImprovement: '' },
      signatures: { employee: '', immediateSuperior: '' },
    };
    const create = await request(app).post('/api/v1/appraisals').set(authHeader(token)).send({ year: YEAR, month: MONTH, data });
    expect(create.status).toBe(201);
    const submit = await request(app).post(`/api/v1/appraisals/${create.body.id}/submit`).set(authHeader(token));
    expect(submit.status).toBe(400);
    const message = String(submit.body.error);
    expect(message).toContain('Last Month');
    expect(message).toContain('Punctuality status');
    expect(message).toContain('Employee signature');
  });

  it('prefills blank profile fields including D.O.J. from the users table', async () => {
    const user = await createUser({ firstName: 'Dee', lastName: 'Ohjay', password: 'Password123!' });
    await db.prepare('UPDATE users SET joining_date = ?, designation = ?, qualification = ? WHERE id = ?')
      .run('2024-03-11', 'Engineer', 'B.Sc', user.id);
    const { token } = await loginAs(user.email, 'Password123!');

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({
        year: YEAR,
        month: MONTH,
        data: { ...fullData, employee_data: { name: 'Dee Ohjay', designation: '', grade: 'B', qualification: '', joiningDate: '' } },
      });
    expect(create.status).toBe(201);
    // Typed values win, blank ones come from the database.
    expect(create.body.data.employee_data).toEqual({
      name: 'Dee Ohjay',
      designation: 'Engineer',
      grade: 'B',
      qualification: 'B.Sc',
      joiningDate: '2024-03-11',
    });

    const summary = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}`)
      .set(authHeader(token));
    expect(summary.status).toBe(200);
    expect(summary.body.employees[0].employee.joiningDate).toBe('2024-03-11');
    expect(summary.body.employees[0].form.data.employee_data.joiningDate).toBe('2024-03-11');
  });

  it('HR files an appraisal for an employee and it shows in that employee summary', async () => {
    const employee = await createUser({ firstName: 'Filed', lastName: 'Person', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(hrToken))
      .send({ year: YEAR, month: MONTH, userId: employee.id, data: fullData });
    expect(create.status).toBe(201);
    // Filed against the selected employee, not the HR user who typed it.
    expect(create.body.userId).toBe(employee.id);
    expect(create.body.employee.id).toBe(employee.id);

    const summary = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}&userId=${employee.id}`)
      .set(authHeader(hrToken));
    expect(summary.status).toBe(200);
    expect(summary.body.employees).toHaveLength(1);
    expect(summary.body.employees[0].form.id).toBe(create.body.id);

    // HR can submit on the employee's behalf; it stays on the employee's card.
    const submit = await request(app).post(`/api/v1/appraisals/${create.body.id}/submit`).set(authHeader(hrToken));
    expect(submit.status).toBe(200);
    expect(submit.body.status).toBe('submitted');

    const afterSubmit = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}&userId=${employee.id}`)
      .set(authHeader(hrToken));
    expect(afterSubmit.body.employees[0].form.status).toBe('submitted');

    // Nothing was filed against the HR user themselves.
    const hrSummary = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}&userId=${hr.id}`)
      .set(authHeader(hrToken));
    expect(hrSummary.body.employees[0].form).toBeNull();
  });

  it('an employee cannot file an appraisal for another user', async () => {
    const employee = await createUser({ password: 'Password123!' });
    const other = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(employee.email, 'Password123!');
    const res = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, userId: other.id });
    expect(res.status).toBe(403);
  });

  it('HR can edit an employee draft before it is submitted', async () => {
    const employee = await createUser({ password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(hrToken))
      .send({ year: YEAR, month: MONTH, userId: employee.id });
    expect(create.status).toBe(201);

    const patch = await request(app)
      .patch(`/api/v1/appraisals/${create.body.id}`)
      .set(authHeader(hrToken))
      .send({ data: { works: fullData.works } });
    expect(patch.status).toBe(200);
    expect(patch.body.data.works.workRatings).toHaveLength(2);
  });

  it('reviewer can add officer comments while submitted, but not edit other sections', async () => {
    const user = await createUser({ password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const create = await request(app).post('/api/v1/appraisals').set(authHeader(token)).send({ year: YEAR, month: MONTH, data: fullData });
    expect(create.status).toBe(201);
    const id = create.body.id;
    expect((await request(app).post(`/api/v1/appraisals/${id}/submit`).set(authHeader(token))).status).toBe(200);

    const officerData = {
      competencies: {
        ...fullData.competencies,
        items: fullData.competencies.items.map((c) => ({ ...c, officerComment: `Reviewed: ${c.label}` })),
        overallComment: 'Overall good',
      },
      signatures: { employee: 'Test Employee', immediateSuperior: 'HR Officer' },
    };
    const patch = await request(app).patch(`/api/v1/appraisals/${id}`).set(authHeader(hrToken)).send({ data: officerData });
    expect(patch.status).toBe(200);
    expect(patch.body.data.competencies.items[0].officerComment).toBe('Reviewed: Performance on the Job');
    expect(patch.body.data.signatures.immediateSuperior).toBe('HR Officer');

    const forbidden = await request(app).patch(`/api/v1/appraisals/${id}`).set(authHeader(hrToken)).send({ data: { works: fullData.works } });
    expect(forbidden.status).toBe(403);
  });

  it('omits today worktime for a non-current month', async () => {
    const user = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');
    const res = await request(app).get('/api/v1/appraisals/summary?year=2000&month=1').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.employees).toHaveLength(1);
    expect(res.body.employees[0].todayWorkMinutes).toBeNull();
  });

  it('summary returns per-employee planVsProgress, performance, attendance and leave', async () => {
    const user = await createUser({ firstName: 'Summary', lastName: 'Person', password: 'Password123!' });
    const { token } = await loginAs(user.email, 'Password123!');

    // A work plan and a work report for one April date: planVsProgress must show
    // both sides side by side, sourced from the plans and reports modules.
    const plan = await request(app)
      .post('/api/v1/plans')
      .set(authHeader(token))
      .send({ date: `${YEAR}-${String(MONTH).padStart(2, '0')}-15T00:00:00Z`, plannedWork: 'Appraisal plan line one\nAppraisal plan line two' });
    expect(plan.status).toBe(201);

    const report = await request(app)
      .post('/api/v1/reports')
      .set(authHeader(token))
      .send({ date: `${YEAR}-${String(MONTH).padStart(2, '0')}-15T00:00:00Z`, workCompletedToday: 'Finished the appraisal groundwork', currentProgress: 60, pendingWork: 'Remaining items', blockers: 'None', tomorrowPlan: 'Continue' });
    expect(report.status).toBe(201);

    const create = await request(app)
      .post('/api/v1/appraisals')
      .set(authHeader(token))
      .send({ year: YEAR, month: MONTH, data: fullData });
    expect(create.status).toBe(201);

    const res = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}`)
      .set(authHeader(token));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.employees)).toBe(true);
    // An employee only sees themselves.
    expect(res.body.employees).toHaveLength(1);
    const emp = res.body.employees[0];
    expect(emp.employee.id).toBe(user.id);
    expect(Array.isArray(emp.planVsProgress)).toBe(true);
    expect(emp.planVsProgress).toHaveLength(30); // April has 30 days
    expect(emp.planVsProgress[0].planned).toEqual({ text: null, status: null, submittedAt: null, items: [] });
    expect(emp.planVsProgress[0].progress).toEqual({ reportId: null, workCompletedToday: null, currentProgress: null, pendingWork: null, blockers: null, tomorrowPlan: null, status: null, submittedAt: null });
    const plannedDay = emp.planVsProgress.find((d: any) => d.date === `${YEAR}-${String(MONTH).padStart(2, '0')}-15`);
    expect(plannedDay.planned.text).toBe('Appraisal plan line one\nAppraisal plan line two');
    expect(plannedDay.planned.items).toHaveLength(2);
    expect(plannedDay.planned.status).toBeTruthy();
    expect(plannedDay.progress.workCompletedToday).toBe('Finished the appraisal groundwork');
    expect(plannedDay.progress.currentProgress).toBe(60);
    expect(plannedDay.progress.blockers).toBe('None');
    expect(plannedDay.progress.status).toBe('submitted');
    expect(emp.performance.works).toHaveLength(8);
    expect(emp.performance.works.map((w: any) => w.letter)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    expect(emp.performance.works[0].rating).toBe(7); // average of 8 and 6
    expect(emp.performance.ratedWorks).toHaveLength(2);
    expect(emp.performance.ratedWorks[0].total).toBe(36); // 8+7+6+5+4+3+2+1
    expect(emp.performance.ratedWorks[0].max).toBe(80);
    expect(Array.isArray(emp.performance.bestWorks)).toBe(true);
    expect(emp.performance.competencies).toHaveLength(7);
    expect(emp.performance.nextWorkPlan).toBe('Plan for next month');
    expect(emp.performance.restrictions).toBe('None');
    expect(typeof emp.attendance.totalWorkingHours).toBe('number');
    expect(emp.attendance.totalWorkingHours).toBeGreaterThanOrEqual(0);
    expect(emp.attendance.summary).toBeDefined();
    expect(typeof emp.todayWorkMinutes === 'number' || emp.todayWorkMinutes === null).toBe(true);
    expect(emp.leave.balances).toBeDefined();
    expect(emp.leave.balances.casual).toBeDefined();
    expect(emp.form.status).toBe('draft');

    // An employee cannot request another employee's summary.
    const other = await createUser({ firstName: 'Other', lastName: 'Person', password: 'Password123!' });
    const forbidden = await request(app)
      .get(`/api/v1/appraisals/summary?year=${YEAR}&month=${MONTH}&userId=${other.id}`)
      .set(authHeader(token));
    expect(forbidden.status).toBe(403);
  });
});
