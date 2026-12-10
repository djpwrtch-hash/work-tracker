import db, { uuid } from '../../db/index.js';
import { AppError } from '../../lib/app-error.js';

function mapInstrument(r: any) {
  return {
    id: r.id,
    title: r.title,
    text: r.text ?? null,
    createdById: r.created_by ?? null,
    createdBy: r.created_by
      ? { id: r.created_by, firstName: r.first_name ?? null, lastName: r.last_name ?? null }
      : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class InstrumentsService {
  static async list(input: { page?: number; limit?: number; search?: string }) {
    const { page = 1, limit = 20, search } = input;
    const offset = (page - 1) * limit;

    const conds: string[] = [];
    const params: any[] = [];
    if (search) {
      conds.push('(i.title LIKE ? OR i.text LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

    const count = (await db.prepare(`SELECT count(*) as c FROM instruments i ${where}`).get(...params) as any).c;
    const rows = await db.prepare(
      `SELECT i.*, u.first_name, u.last_name FROM instruments i LEFT JOIN users u ON i.created_by = u.id ${where} ORDER BY i.created_at DESC, i.id DESC LIMIT ? OFFSET ?`
    ).all(...params, limit, offset) as any[];

    return { instruments: rows.map(mapInstrument), total: count, page, limit };
  }

  static async getById(id: string) {
    const r = await db.prepare(
      'SELECT i.*, u.first_name, u.last_name FROM instruments i LEFT JOIN users u ON i.created_by = u.id WHERE i.id = ?'
    ).get(id) as any;
    if (!r) throw new AppError(404, 'Instrument not found');
    return mapInstrument(r);
  }

  static async create(userId: string, input: { title: string; text?: string | null }) {
    const id = uuid();
    await db.prepare('INSERT INTO instruments (id, title, text, created_by) VALUES (?, ?, ?, ?)')
      .run(id, input.title, input.text ?? null, userId);
    return await this.getById(id);
  }

  static async update(id: string, input: { title?: string; text?: string | null }) {
    if (!await db.prepare('SELECT id FROM instruments WHERE id = ?').get(id)) throw new AppError(404, 'Instrument not found');

    const sets: string[] = [];
    const params: any[] = [];
    if (input.title !== undefined) { sets.push('title = ?'); params.push(input.title); }
    if (input.text !== undefined) { sets.push('text = ?'); params.push(input.text); }
    params.push(id);
    await db.prepare(`UPDATE instruments SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return await this.getById(id);
  }

  static async delete(id: string) {
    if (!await db.prepare('SELECT id FROM instruments WHERE id = ?').get(id)) throw new AppError(404, 'Instrument not found');
    await db.prepare('DELETE FROM instruments WHERE id = ?').run(id);
    return { message: 'Instrument deleted' };
  }
}
