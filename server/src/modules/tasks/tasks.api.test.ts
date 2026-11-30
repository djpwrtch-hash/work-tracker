import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';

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
