import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';
import db from '../../db/index.js';

describe('task deletion (admin can delete any task)', () => {
  it('lets a director delete ANY task (employee-created, team-tagged, untagged); blocks HR/employee', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const employee = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const { token: empToken } = await loginAs(employee.email, 'Password123!');

    // employee-created task (employee must be in a team to assign)
    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName: `EmpTeam ${Date.now()}`, memberIds: [employee.id] });
    const empTask = await request(app).post('/api/v1/tasks').set(authHeader(empToken))
      .send({ title: 'Employee task', assigneeIds: [employee.id] });
    expect(empTask.status).toBe(201);

    // director creates a team + a team-tagged task
    const teamName = `DelTeam ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName, memberIds: [employee.id] });
    const teamTask = await request(app).post('/api/v1/tasks').set(authHeader(dirToken))
      .send({ title: 'Team task', assigneeIds: [employee.id], teamName });
    expect(teamTask.status).toBe(201);

    // untagged task
    const plainTask = await request(app).post('/api/v1/tasks').set(authHeader(dirToken))
      .send({ title: 'Plain', assigneeIds: [employee.id] });
    expect(plainTask.status).toBe(201);

    // HR cannot delete
    const hrAttempt = await request(app).delete(`/api/v1/tasks/${empTask.body.id}`).set(authHeader(hrToken));
    expect(hrAttempt.status).toBe(403);
    // employee cannot delete
    const empAttempt = await request(app).delete(`/api/v1/tasks/${empTask.body.id}`).set(authHeader(empToken));
    expect(empAttempt.status).toBe(403);

    // director deletes each kind
    for (const id of [empTask.body.id, teamTask.body.id, plainTask.body.id]) {
      const res = await request(app).delete(`/api/v1/tasks/${id}`).set(authHeader(dirToken));
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Task deleted');
    }

    // gone afterwards
    const list = await request(app).get('/api/v1/tasks').query({ limit: 100 }).set(authHeader(dirToken));
    const ids = list.body.tasks.map((t: any) => t.id);
    expect(ids).not.toContain(empTask.body.id);
    expect(ids).not.toContain(teamTask.body.id);
    expect(ids).not.toContain(plainTask.body.id);

    // no team-tag leakage: team list empty
    const teamList = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(dirToken));
    expect(teamList.body.tasks.map((t: any) => t.id)).not.toContain(teamTask.body.id);
  });

  it('lets any member of the task team open detail + view/post comments; blocks non-members', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const memberA = await createUser({ password: 'Password123!' });
    const memberB = await createUser({ password: 'Password123!' });
    const outsider = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: bToken } = await loginAs(memberB.email, 'Password123!');
    const { token: outToken } = await loginAs(outsider.email, 'Password123!');
    const teamName = `CommentTeam ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName, memberIds: [memberA.id, memberB.id] });

    // task assigned ONLY to memberA, tagged with team
    const task = await request(app).post('/api/v1/tasks').set(authHeader(dirToken)).send({ title: 'T', assigneeIds: [memberA.id], teamName });
    const id = task.body.id;

    // memberB (member, NOT assigned) can open detail + view comments + comment
    expect((await request(app).get(`/api/v1/tasks/${id}`).set(authHeader(bToken))).status).toBe(200);
    expect((await request(app).get(`/api/v1/tasks/${id}/comments`).set(authHeader(bToken))).status).toBe(200);
    expect((await request(app).post(`/api/v1/tasks/${id}/comments`).set(authHeader(bToken)).send({ message: 'hi' })).status).toBe(201);

    // outsider (not a member, not assigned) blocked
    expect((await request(app).get(`/api/v1/tasks/${id}`).set(authHeader(outToken))).status).toBe(403);
    expect((await request(app).get(`/api/v1/tasks/${id}/comments`).set(authHeader(outToken))).status).toBe(403);
    expect((await request(app).post(`/api/v1/tasks/${id}/comments`).set(authHeader(outToken)).send({ message: 'x' })).status).toBe(403);
  });

  it('returns 404 for a missing task and 400 for an invalid id', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const missing = await request(app).delete('/api/v1/tasks/11111111-1111-1111-1111-111111111111').set(authHeader(token));
    expect(missing.status).toBe(404);
    const invalid = await request(app).delete('/api/v1/tasks/not-a-uuid').set(authHeader(token));
    expect(invalid.status).toBe(400);
  });
});

describe('task status updates', () => {
  it('lets the assigned employee move a task to any status from any status', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const worker = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: workerToken } = await loginAs(worker.email, 'Password123!');

    const created = await request(app).post('/api/v1/tasks').set(authHeader(dirToken)).send({
      title: 'Any status',
      assigneeIds: [worker.id],
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    // Sequence deliberately includes the jumps the old transition map blocked
    // (completed -> cancelled, pending -> on_hold, on_hold -> completed, ...).
    const sequence = ['completed', 'cancelled', 'pending', 'on_hold', 'completed', 'pending', 'in_progress', 'on_hold', 'cancelled'];
    for (const status of sequence) {
      const res = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
    }
  });

  it('keeps time accounting correct on direct status jumps', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const worker = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: workerToken } = await loginAs(worker.email, 'Password123!');

    const created = await request(app).post('/api/v1/tasks').set(authHeader(dirToken)).send({
      title: 'Jump timing',
      assigneeIds: [worker.id],
    });
    const id = created.body.id;

    // pending clears tracked time; completing straight from pending must not
    // bill the time since the task was created.
    await db.prepare('UPDATE tasks SET started_at = NOW() - INTERVAL 5 HOUR WHERE id = ?').run(id);
    expect((await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'pending' })).status).toBe(200);
    const doneFromPending = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'completed' });
    expect(doneFromPending.status).toBe(200);
    expect(doneFromPending.body.status).toBe('completed');
    expect(Number(doneFromPending.body.actualHours ?? 0)).toBeLessThan(0.1);

    // Reopen, accrue 1 hour, pause, then complete straight from on hold: only
    // the active run is banked and the paused gap is ignored.
    expect((await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'in_progress' })).status).toBe(200);
    await db.prepare('UPDATE tasks SET started_at = NOW() - INTERVAL 60 MINUTE WHERE id = ?').run(id);
    const paused = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'on_hold' });
    expect(paused.status).toBe(200);
    expect(paused.body.actualHours).toBeGreaterThanOrEqual(0.95);
    expect(paused.body.actualHours).toBeLessThan(1.05);
    const doneFromHold = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'completed' });
    expect(doneFromHold.status).toBe(200);
    expect(doneFromHold.body.actualHours).toBeGreaterThanOrEqual(0.95);
    expect(doneFromHold.body.actualHours).toBeLessThan(1.05);
  });

  it('exposes canUpdateStatus per viewer on task lists', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const worker = await createUser({ password: 'Password123!' });
    const other = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: workerToken } = await loginAs(worker.email, 'Password123!');
    const { token: otherToken } = await loginAs(other.email, 'Password123!');
    const teamName = `StatusTeam ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName, memberIds: [worker.id, other.id] });

    const created = await request(app).post('/api/v1/tasks').set(authHeader(dirToken)).send({
      title: 'Permission row',
      assigneeIds: [worker.id],
      teamName,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    const workerList = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(workerToken));
    const workerRow = workerList.body.tasks.find((t: any) => t.id === id);
    expect(workerRow.isAssignee).toBe(true);
    expect(workerRow.canUpdateStatus).toBe(true);

    const otherList = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(otherToken));
    const otherRow = otherList.body.tasks.find((t: any) => t.id === id);
    expect(otherRow.isAssignee).toBe(false);
    expect(otherRow.canUpdateStatus).toBe(false);

    const directorList = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(dirToken));
    const directorRow = directorList.body.tasks.find((t: any) => t.id === id);
    expect(directorRow.canUpdateStatus).toBe(false);
  });
});

describe('task time', () => {
  it('auto-starts an assigned task and lets only an assigned person complete it with measured duration', async () => {
    const assigner = await createUser({ role: 'director', password: 'Password123!' });
    const assignedPerson = await createUser({ password: 'Password123!' });
    const { token: assignerToken } = await loginAs(assigner.email, 'Password123!');
    const { token: assignedToken } = await loginAs(assignedPerson.email, 'Password123!');
    const teamName = `TaskTime ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(assignerToken)).send({ teamName, memberIds: [assignedPerson.id] });

    const created = await request(app).post('/api/v1/tasks').set(authHeader(assignerToken)).send({
      title: 'Track task time',
      assigneeIds: [assignedPerson.id],
      teamName,
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('in_progress');
    expect(created.body.assignedAt).toBeTruthy();
    expect(created.body.startedAt).toBeTruthy();
    expect(created.body.completedAt).toBeNull();
    expect(created.body.actualHours).toBeNull();

    // The assigner is not an assigned person and cannot complete task time.
    const assignerAttempt = await request(app).patch(`/api/v1/tasks/${created.body.id}`).set(authHeader(assignerToken)).send({ status: 'completed' });
    expect(assignerAttempt.status).toBe(403);
    expect(assignerAttempt.body.error).toContain('Only an assigned person');

    await db.prepare("UPDATE tasks SET started_at = NOW() - INTERVAL 90 MINUTE WHERE id = ?").run(created.body.id);

    const completed = await request(app).patch(`/api/v1/tasks/${created.body.id}`).set(authHeader(assignedToken)).send({ status: 'completed' });
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('completed');
    expect(completed.body.completedAt).toBeTruthy();
    expect(completed.body.actualHours).toBeGreaterThanOrEqual(1.5);
    expect(completed.body.actualHours).toBeLessThan(1.6);

    const reporting = await request(app).get('/api/v1/analytics/task-time').query({ teamName }).set(authHeader(assignerToken));
    expect(reporting.status).toBe(200);
    expect(reporting.body.sumTaskHours).toBeGreaterThanOrEqual(1.5);
    expect(reporting.body.completedWithDuration).toBe(1);
    expect(reporting.body.inProgress).toBe(0);
  });

  it('blocks a non-assigned team member from completing another task', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const assignedPerson = await createUser({ password: 'Password123!' });
    const otherPerson = await createUser({ password: 'Password123!' });
    const { token: directorToken } = await loginAs(director.email, 'Password123!');
    const { token: otherToken } = await loginAs(otherPerson.email, 'Password123!');

    const created = await request(app).post('/api/v1/tasks').set(authHeader(directorToken)).send({
      title: 'Assigned-only completion',
      assigneeIds: [assignedPerson.id],
    });
    const denied = await request(app).patch(`/api/v1/tasks/${created.body.id}`).set(authHeader(otherToken)).send({ status: 'completed' });
    expect(denied.status).toBe(403);

    const verify = await request(app).get(`/api/v1/tasks/${created.body.id}`).set(authHeader(directorToken));
    expect(verify.body.status).toBe('in_progress');
    expect(verify.body.completedAt).toBeNull();
  });

  it('freezes task time while on hold and only adds the resumed run', async () => {
    const assigner = await createUser({ role: 'director', password: 'Password123!' });
    const worker = await createUser({ password: 'Password123!' });
    const { token: assignerToken } = await loginAs(assigner.email, 'Password123!');
    const { token: workerToken } = await loginAs(worker.email, 'Password123!');
    const teamName = `Hold Time ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(assignerToken)).send({ teamName, memberIds: [worker.id] });

    const created = await request(app).post('/api/v1/tasks').set(authHeader(assignerToken)).send({
      title: 'Pause the clock',
      assigneeIds: [worker.id],
      teamName,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    // Two hours of work, then the task goes on hold.
    await db.prepare('UPDATE tasks SET started_at = NOW() - INTERVAL 120 MINUTE WHERE id = ?').run(id);
    const paused = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'on_hold' });
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('on_hold');
    expect(paused.body.startedAt).toBeNull();
    expect(paused.body.actualHours).toBeGreaterThanOrEqual(1.9);
    expect(paused.body.actualHours).toBeLessThan(2.1);

    // Resuming starts a fresh run; completing adds only that run.
    const resumed = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'in_progress' });
    expect(resumed.status).toBe(200);
    expect(resumed.body.startedAt).toBeTruthy();

    await db.prepare('UPDATE tasks SET started_at = NOW() - INTERVAL 30 MINUTE WHERE id = ?').run(id);
    const completed = await request(app).patch(`/api/v1/tasks/${id}`).set(authHeader(workerToken)).send({ status: 'completed' });
    expect(completed.status).toBe(200);
    expect(completed.body.actualHours).toBeGreaterThanOrEqual(2.4);
    expect(completed.body.actualHours).toBeLessThan(2.6);
  });
});
