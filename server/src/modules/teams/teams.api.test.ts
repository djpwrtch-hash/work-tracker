import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';

describe('teams API', () => {
  it('lets only a director remove a team member', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token: directorToken } = await loginAs(director.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const teamName = `Removal Team ${Date.now()}`;

    const created = await request(app)
      .post('/api/v1/teams')
      .set(authHeader(directorToken))
      .send({ teamName, memberIds: [leader.id, member.id], leaderId: leader.id });
    expect(created.status).toBe(201);

    const hrAttempt = await request(app)
      .delete(`/api/v1/teams/${encodeURIComponent(teamName)}/members`)
      .set(authHeader(hrToken))
      .send({ userIds: [member.id] });
    expect(hrAttempt.status).toBe(403);

    const removed = await request(app)
      .delete(`/api/v1/teams/${encodeURIComponent(teamName)}/members`)
      .set(authHeader(directorToken))
      .send({ userIds: [member.id] });
    expect(removed.status).toBe(200);
    expect(removed.body.members.map((m: any) => m.userId)).toEqual([leader.id]);
  });

  it('isolates tasks by team even when a member belongs to both teams', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const shared = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const teamA = `Isolation A ${Date.now()}`;
    const teamB = `Isolation B ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName: teamA, memberIds: [shared.id] });
    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName: teamB, memberIds: [shared.id] });

    const task = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(token))
      .send({ title: 'Team A only', assigneeIds: [shared.id], teamName: teamA });
    expect(task.status).toBe(201);
    expect(task.body.teamName).toBe(teamA);

    const listA = await request(app).get('/api/v1/tasks').query({ teamName: teamA }).set(authHeader(token));
    const listB = await request(app).get('/api/v1/tasks').query({ teamName: teamB }).set(authHeader(token));
    expect(listA.body.tasks.map((t: any) => t.id)).toContain(task.body.id);
    expect(listB.body.tasks.map((t: any) => t.id)).not.toContain(task.body.id);
  });

  it('shows ALL team tasks to every member, isolated per team, with assignee + assigned-by names', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const member1 = await createUser({ password: 'Password123!' });
    const member2 = await createUser({ password: 'Password123!' });
    const outsider = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: member2Token } = await loginAs(member2.email, 'Password123!');
    const { token: outsiderToken } = await loginAs(outsider.email, 'Password123!');
    const teamName = `TeamDash ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName, memberIds: [member1.id, member2.id] });

    // Task assigned to member1 only; member2 should still see it on the team dashboard.
    const task = await request(app).post('/api/v1/tasks').set(authHeader(dirToken))
      .send({ title: 'Shared task', assigneeIds: [member1.id], teamName });
    expect(task.status).toBe(201);

    // Team-scoped list for a member NOT personally assigned still returns it.
    const member2List = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(member2Token));
    expect(member2List.status).toBe(200);
    const row = member2List.body.tasks.find((t: any) => t.id === task.body.id);
    expect(row).toBeTruthy();
    expect(row.assignees.map((a: any) => `${a.firstName} ${a.lastName}`)).toContain(`${member1.firstName} ${member1.lastName}`);
    expect(row.createdByName).toBe(`${director.firstName} ${director.lastName}`);

    // Outsider employee (not a member) sees nothing for this team.
    const outsiderList = await request(app).get('/api/v1/tasks').query({ teamName, limit: 100 }).set(authHeader(outsiderToken));
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.tasks).toHaveLength(0);
  });

  it('lets HR create a team and add members', async () => {
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const member1 = await createUser({ password: 'Password123!' });
    const member2 = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(hr.email, 'Password123!');
    const teamName = `HR Team ${Date.now()}`;

    const created = await request(app)
      .post('/api/v1/teams')
      .set(authHeader(token))
      .send({ teamName, memberIds: [member1.id], leaderId: member1.id });
    expect(created.status).toBe(201);
    expect(created.body.teamName).toBe(teamName);

    const added = await request(app)
      .post(`/api/v1/teams/${encodeURIComponent(teamName)}/members`)
      .set(authHeader(token))
      .send({ userIds: [member2.id] });
    expect(added.status).toBe(200);
    expect(added.body.members.map((m: any) => m.userId)).toEqual(expect.arrayContaining([member1.id, member2.id]));
  });

  it('lets HR rename a team, preserving members + re-tagging tasks', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const oldName = `Rename ${Date.now()}`;
    const newName = `Renamed ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(dirToken)).send({ teamName: oldName, memberIds: [member.id], leaderId: member.id });
    const task = await request(app).post('/api/v1/tasks').set(authHeader(dirToken)).send({ title: 'T', assigneeIds: [member.id], teamName: oldName });
    expect(task.status).toBe(201);

    // HR can rename as part of team editing.
    const renamed = await request(app).put(`/api/v1/teams/${encodeURIComponent(oldName)}`).set(authHeader(hrToken)).send({ teamName: newName });
    expect(renamed.status).toBe(200);
    expect(renamed.body.teamName).toBe(newName);
    expect(renamed.body.members.map((m: any) => m.userId)).toContain(member.id);
    expect(renamed.body.members.find((m: any) => m.userId === member.id)?.memberRole).toBe('leader');

    // old name is gone
    const old = await request(app).get(`/api/v1/teams/${encodeURIComponent(oldName)}`).set(authHeader(dirToken));
    expect(old.status).toBe(404);

    // tasks re-tagged under the new name
    const list = await request(app).get('/api/v1/tasks').query({ teamName: newName, limit: 100 }).set(authHeader(dirToken));
    expect(list.body.tasks.map((t: any) => t.id)).toContain(task.body.id);
    const oldTasks = await request(app).get('/api/v1/tasks').query({ teamName: oldName, limit: 100 }).set(authHeader(dirToken));
    expect(oldTasks.body.tasks.map((t: any) => t.id)).not.toContain(task.body.id);
  });

  it('rejects renaming to an existing team name with 409', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const a = await createUser({ password: 'Password123!' });
    const b = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const t1 = `Conflict A ${Date.now()}`;
    const t2 = `Conflict B ${Date.now()}`;
    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName: t1, memberIds: [a.id] });
    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName: t2, memberIds: [b.id] });

    const res = await request(app).put(`/api/v1/teams/${encodeURIComponent(t1)}`).set(authHeader(token)).send({ teamName: t2 });
    expect(res.status).toBe(409);
  });

  it('clears task project tags when a team is deleted', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const teamName = `Delete Team ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName, memberIds: [member.id] });
    const task = await request(app).post('/api/v1/tasks').set(authHeader(token))
      .send({ title: 'Survives team deletion', assigneeIds: [member.id], teamName });
    expect(task.status).toBe(201);
    expect(task.body.teamName).toBe(teamName);

    await request(app).delete(`/api/v1/teams/${encodeURIComponent(teamName)}`).set(authHeader(token)).expect(200);

    // The task still exists but no longer points at the deleted team.
    const after = await request(app).get(`/api/v1/tasks/${task.body.id}`).set(authHeader(token));
    expect(after.status).toBe(200);
    expect(after.body.teamName).toBeNull();
  });

  it('clears task project tags when the last team member is removed', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const teamName = `Empty Team ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token)).send({ teamName, memberIds: [member.id] });
    const task = await request(app).post('/api/v1/tasks').set(authHeader(token))
      .send({ title: 'Survives last member removal', assigneeIds: [member.id], teamName });
    expect(task.status).toBe(201);

    const removed = await request(app)
      .delete(`/api/v1/teams/${encodeURIComponent(teamName)}/members`)
      .set(authHeader(token))
      .send({ userIds: [member.id] });
    expect(removed.status).toBe(200);
    expect(removed.body.message).toContain('no members remaining');

    const after = await request(app).get(`/api/v1/tasks/${task.body.id}`).set(authHeader(token));
    expect(after.status).toBe(200);
    expect(after.body.teamName).toBeNull();
  });

  it('preserves the leader when memberIds is updated without leaderId', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const extra = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const teamName = `Keep Leader ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token))
      .send({ teamName, memberIds: [leader.id, member.id], leaderId: leader.id });

    const updated = await request(app).put(`/api/v1/teams/${encodeURIComponent(teamName)}`).set(authHeader(token))
      .send({ memberIds: [leader.id, member.id, extra.id] });
    expect(updated.status).toBe(200);
    expect(updated.body.members.find((m: any) => m.userId === leader.id)?.memberRole).toBe('leader');
  });

  it('clears the leader when leaderId is null', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const teamName = `Clear Leader ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token))
      .send({ teamName, memberIds: [leader.id], leaderId: leader.id });

    const updated = await request(app).put(`/api/v1/teams/${encodeURIComponent(teamName)}`).set(authHeader(token))
      .send({ memberIds: [leader.id], leaderId: null });
    expect(updated.status).toBe(200);
    expect(updated.body.members.find((m: any) => m.userId === leader.id)?.memberRole).toBe('member');
  });

  it('lets HR assign a team leader', async () => {
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(hr.email, 'Password123!');
    const teamName = `HR Lead ${Date.now()}`;

    await request(app).post('/api/v1/teams').set(authHeader(token))
      .send({ teamName, memberIds: [leader.id] });

    const updated = await request(app).put(`/api/v1/teams/${encodeURIComponent(teamName)}`).set(authHeader(token))
      .send({ leaderId: leader.id });
    expect(updated.status).toBe(200);
    expect(updated.body.members.find((m: any) => m.userId === leader.id)?.memberRole).toBe('leader');
  });

  it('lets team leaders add members and update processes only for their team', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const memberToAdd = await createUser({ password: 'Password123!' });
    const { token: dirToken } = await loginAs(director.email, 'Password123!');
    const { token: leaderToken } = await loginAs(leader.email, 'Password123!');
    const { token: memberToken } = await loginAs(member.email, 'Password123!');
    const teamName = `Leader Team ${Date.now()}`;
    const encodedTeamName = encodeURIComponent(teamName);

    await request(app).post('/api/v1/teams').set(authHeader(dirToken))
      .send({ teamName, memberIds: [leader.id, member.id], leaderId: leader.id, processes: ['Design'] });

    const candidates = await request(app).get(`/api/v1/teams/${encodedTeamName}/member-candidates`).set(authHeader(leaderToken));
    expect(candidates.status).toBe(200);
    expect(candidates.body.map((u: any) => u.id)).toContain(memberToAdd.id);
    expect(candidates.body.find((u: any) => u.id === memberToAdd.id)).not.toHaveProperty('passwordHash');

    const added = await request(app).post(`/api/v1/teams/${encodedTeamName}/members`).set(authHeader(leaderToken))
      .send({ userIds: [memberToAdd.id] });
    expect(added.status).toBe(200);
    expect(added.body.members.map((m: any) => m.userId)).toContain(memberToAdd.id);

    const processUpdate = await request(app).put(`/api/v1/teams/${encodedTeamName}`).set(authHeader(leaderToken))
      .send({ processes: ['Design', 'Testing', 'Review'] });
    expect(processUpdate.status).toBe(200);
    expect(processUpdate.body.processes.map((p: any) => p.label)).toEqual(['Design', 'Testing', 'Review']);
    expect(processUpdate.body.members.map((m: any) => m.userId)).toEqual(expect.arrayContaining([leader.id, member.id, memberToAdd.id]));

    const nonLeaderAttempt = await request(app).put(`/api/v1/teams/${encodedTeamName}`).set(authHeader(memberToken))
      .send({ processes: ['Hacked'] });
    expect(nonLeaderAttempt.status).toBe(403);
  });

  it('blocks team leaders from rename, member removal, leader changes and team deletion', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(director.email, 'Password123!');
    const { token: leaderToken } = await loginAs(leader.email, 'Password123!');
    const teamName = `Leader Restrictions ${Date.now()}`;
    const encodedTeamName = encodeURIComponent(teamName);

    await request(app).post('/api/v1/teams').set(authHeader(token))
      .send({ teamName, memberIds: [leader.id, member.id], leaderId: leader.id });

    const renameAttempt = await request(app).put(`/api/v1/teams/${encodedTeamName}`).set(authHeader(leaderToken))
      .send({ teamName: `${teamName} Renamed` });
    expect(renameAttempt.status).toBe(403);

    const memberChangeAttempt = await request(app).put(`/api/v1/teams/${encodedTeamName}`).set(authHeader(leaderToken))
      .send({ memberIds: [leader.id] });
    expect(memberChangeAttempt.status).toBe(403);

    const leaderChangeAttempt = await request(app).put(`/api/v1/teams/${encodedTeamName}`).set(authHeader(leaderToken))
      .send({ leaderId: member.id });
    expect(leaderChangeAttempt.status).toBe(403);

    const removeMemberAttempt = await request(app).delete(`/api/v1/teams/${encodedTeamName}/members`).set(authHeader(leaderToken))
      .send({ userIds: [member.id] });
    expect(removeMemberAttempt.status).toBe(403);

    const deleteTeamAttempt = await request(app).delete(`/api/v1/teams/${encodedTeamName}`).set(authHeader(leaderToken));
    expect(deleteTeamAttempt.status).toBe(403);

    const verify = await request(app).get(`/api/v1/teams/${encodedTeamName}`).set(authHeader(token));
    expect(verify.status).toBe(200);
    expect(verify.body.teamName).toBe(teamName);
    expect(verify.body.members.map((m: any) => m.userId)).toEqual(expect.arrayContaining([leader.id, member.id]));
    expect(verify.body.members.find((m: any) => m.userId === leader.id)?.memberRole).toBe('leader');
  });
});

describe('project completion', () => {
  it('lets the team leader complete a project when all tasks are completed; blocks incomplete projects and non-leaders', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const member = await createUser({ password: 'Password123!' });
    const { token: directorToken } = await loginAs(director.email, 'Password123!');
    const { token: leaderToken } = await loginAs(leader.email, 'Password123!');
    const { token: memberToken } = await loginAs(member.email, 'Password123!');

    const teamName = `Project ${Date.now()}`;
    const teamPath = `/api/v1/teams/${encodeURIComponent(teamName)}`;
    const created = await request(app).post('/api/v1/teams').set(authHeader(directorToken))
      .send({ teamName, memberIds: [leader.id, member.id], leaderId: leader.id });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('active');
    expect(created.body.completedAt).toBeNull();

    const task = await request(app).post('/api/v1/tasks').set(authHeader(leaderToken))
      .send({ title: 'Finish work', assigneeIds: [member.id], teamName });
    expect(task.status).toBe(201);

    // Non-leader members cannot complete the project.
    const memberAttempt = await request(app).post(`${teamPath}/complete`).set(authHeader(memberToken)).send({});
    expect(memberAttempt.status).toBe(403);

    // Leader cannot complete while tasks are unfinished.
    const incompleteAttempt = await request(app).post(`${teamPath}/complete`).set(authHeader(leaderToken)).send({});
    expect(incompleteAttempt.status).toBe(409);

    // Assigned member completes the only task.
    const taskDone = await request(app).patch(`/api/v1/tasks/${task.body.id}`).set(authHeader(memberToken)).send({ status: 'completed' });
    expect(taskDone.status).toBe(200);

    // Leader clicks Complete Project.
    const completed = await request(app).post(`${teamPath}/complete`).set(authHeader(leaderToken)).send({});
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('completed');
    expect(completed.body.completedAt).toBeTruthy();
  });

  it('lets HR and Director update and change project status', async () => {
    const director = await createUser({ role: 'director', password: 'Password123!' });
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const leader = await createUser({ password: 'Password123!' });
    const { token: directorToken } = await loginAs(director.email, 'Password123!');
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const { token: leaderToken } = await loginAs(leader.email, 'Password123!');

    const teamName = `Status ${Date.now()}`;
    const teamPath = `/api/v1/teams/${encodeURIComponent(teamName)}/status`;
    await request(app).post('/api/v1/teams').set(authHeader(directorToken))
      .send({ teamName, memberIds: [leader.id], leaderId: leader.id });

    // Leader cannot set status; HR can mark completed; Director can reopen; HR can complete again.
    const leaderAttempt = await request(app).patch(teamPath).set(authHeader(leaderToken)).send({ status: 'completed' });
    expect(leaderAttempt.status).toBe(403);

    const hrComplete = await request(app).patch(teamPath).set(authHeader(hrToken)).send({ status: 'completed' });
    expect(hrComplete.status).toBe(200);
    expect(hrComplete.body.status).toBe('completed');
    expect(hrComplete.body.completedAt).toBeTruthy();

    const directorReopen = await request(app).patch(teamPath).set(authHeader(directorToken)).send({ status: 'active' });
    expect(directorReopen.status).toBe(200);
    expect(directorReopen.body.status).toBe('active');
    expect(directorReopen.body.completedAt).toBeNull();

    const hrRecomplete = await request(app).patch(teamPath).set(authHeader(hrToken)).send({ status: 'completed' });
    expect(hrRecomplete.status).toBe(200);
    expect(hrRecomplete.body.status).toBe('completed');

    // Invalid status rejected.
    const invalid = await request(app).patch(teamPath).set(authHeader(hrToken)).send({ status: 'finished' });
    expect(invalid.status).toBe(400);
  });
});
