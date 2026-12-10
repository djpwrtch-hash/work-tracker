import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { app, createUser, loginAs, authHeader } from '../../test/helpers.js';

async function createInstrument(token: string, body: any) {
  const res = await request(app).post('/api/v1/instruments').set(authHeader(token)).send(body);
  expect(res.status).toBe(201);
  return res.body;
}

describe('instruments', () => {
  it('lets every authenticated user (employee, HR, director) read the list', async () => {
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const emp = await createUser({ password: 'Password123!' });
    const { token: hrToken } = await loginAs(hr.email, 'Password123!');
    const { token: empToken } = await loginAs(emp.email, 'Password123!');

    await createInstrument(hrToken, { title: 'Laptop', text: 'Dell Latitude 5440, asset #123' });

    const list = await request(app).get('/api/v1/instruments').set(authHeader(empToken));
    expect(list.status).toBe(200);
    expect(list.body.instruments.some((i: any) => i.title === 'Laptop')).toBe(true);

    const unauthenticated = await request(app).get('/api/v1/instruments');
    expect(unauthenticated.status).toBe(401);
  });

  it('blocks employees from creating, updating or deleting', async () => {
    const emp = await createUser({ password: 'Password123!' });
    const { token } = await loginAs(emp.email, 'Password123!');

    await request(app).post('/api/v1/instruments').set(authHeader(token)).send({ title: 'X' }).expect(403);
    await request(app).patch(`/api/v1/instruments/${randomUUID()}`).set(authHeader(token)).send({ title: 'Y' }).expect(403);
    await request(app).delete(`/api/v1/instruments/${randomUUID()}`).set(authHeader(token)).expect(403);
  });

  it('lets HR create, update and delete an instrument', async () => {
    const hr = await createUser({ role: 'hr', password: 'Password123!' });
    const { token } = await loginAs(hr.email, 'Password123!');

    const created = await createInstrument(token, { title: 'Projector', text: 'Epson EB-X51' });
    expect(created.title).toBe('Projector');
    expect(created.text).toBe('Epson EB-X51');
    expect(created.createdBy?.id).toBe(hr.id);

    const updated = await request(app).patch(`/api/v1/instruments/${created.id}`).set(authHeader(token)).send({ title: 'Projector (hall)', text: null });
    expect(updated.status).toBe(200);
    expect(updated.body.title).toBe('Projector (hall)');
    expect(updated.body.text).toBeNull();

    const deleted = await request(app).delete(`/api/v1/instruments/${created.id}`).set(authHeader(token));
    expect(deleted.status).toBe(200);

    const after = await request(app).get('/api/v1/instruments').set(authHeader(token));
    expect(after.body.instruments.some((i: any) => i.id === created.id)).toBe(false);
  });

  it('validates input and 404s unknown ids', async () => {
    const dir = await createUser({ role: 'director', password: 'Password123!' });
    const { token } = await loginAs(dir.email, 'Password123!');

    await request(app).post('/api/v1/instruments').set(authHeader(token)).send({ title: '   ' }).expect(400);
    await request(app).patch(`/api/v1/instruments/${randomUUID()}`).set(authHeader(token)).send({ title: 'Nope' }).expect(404);
    await request(app).delete(`/api/v1/instruments/${randomUUID()}`).set(authHeader(token)).expect(404);
  });
});
