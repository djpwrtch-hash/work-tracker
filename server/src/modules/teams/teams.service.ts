import db, { uuid } from '../../db/index.js';
import { AppError } from '../../lib/app-error.js';

// Normalize team process lines: trim, drop empties/duplicates, preserve order.
function normalizeProcesses(lines?: string[]): string[] {
  if (!lines) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const label = raw.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out.slice(0, 100);
}

async function getProcessesByTeamNames(teamNames: string[]): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  if (teamNames.length === 0) return map;
  const ph = teamNames.map(() => '?').join(',');
  const rows = await db.prepare(
    `SELECT id, team_name, label, sort_order FROM team_processes WHERE team_name IN (${ph}) ORDER BY team_name, sort_order, created_at`
  ).all(...teamNames) as any[];
  for (const r of rows) {
    const arr = map.get(r.team_name) ?? [];
    arr.push({ id: r.id, label: r.label, sortOrder: r.sort_order });
    map.set(r.team_name, arr);
  }
  for (const tn of teamNames) if (!map.has(tn)) map.set(tn, []);
  return map;
}

async function getTeamProjectsByNames(teamNames: string[]): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  if (teamNames.length === 0) return map;
  const ph = teamNames.map(() => '?').join(',');
  const rows = await db.prepare(
    `SELECT team_name, status, completed_at FROM team_projects WHERE team_name IN (${ph})`
  ).all(...teamNames) as any[];
  for (const r of rows) map.set(r.team_name, r);
  return map;
}

async function replaceTeamProcesses(teamName: string, processes: string[]): Promise<void> {
  // "Remove everything": deleting process rows cascades to task_process_selections.
  await db.prepare('DELETE FROM team_processes WHERE team_name = ?').run(teamName);
  for (let i = 0; i < processes.length; i++) {
    await db.prepare(
      'INSERT INTO team_processes (id, team_name, label, sort_order) VALUES (?, ?, ?, ?)'
    ).run(uuid(), teamName, processes[i], i);
  }
}

export class TeamsService {
  static async isLeader(teamName: string, userId: string): Promise<boolean> {
    const row = await db.prepare(
      "SELECT 1 FROM team_members WHERE team_name = ? AND user_id = ? AND role = 'leader'"
    ).get(teamName, userId);
    return !!row;
  }

  static async listMemberCandidates(teamName: string) {
    const rows = await db.prepare(
      `SELECT u.id, u.first_name, u.last_name, u.role
       FROM users u
       WHERE u.id NOT IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_name = ?)
       ORDER BY u.first_name, u.last_name LIMIT 500`
    ).all(teamName) as any[];
    return rows.map((r: any) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      role: r.role,
    }));
  }
  static async list() {
    const rows = await db.prepare(`SELECT tm.team_name, tm.user_id, u.first_name, u.last_name, u.email, u.role, tm.role as member_role
      FROM team_members tm JOIN users u ON tm.user_id = u.id ORDER BY tm.team_name`).all() as any[];
    const map = new Map<string, any[]>();
    for (const r of rows) {
      const arr = map.get(r.team_name) ?? [];
      arr.push({ userId: r.user_id, firstName: r.first_name, lastName: r.last_name, email: r.email, role: r.role, memberRole: r.member_role });
      map.set(r.team_name, arr);
    }
    const teamNames = Array.from(map.keys());
    const procMap = await getProcessesByTeamNames(teamNames);
    const projectMap = await getTeamProjectsByNames(teamNames);
    return teamNames.map((teamName) => {
      const members = map.get(teamName) ?? [];
      const project = projectMap.get(teamName);
      return { teamName, members, memberCount: members.length, processes: procMap.get(teamName) ?? [], status: project?.status ?? 'active', completedAt: project?.completed_at ?? null };
    });
  }

  static async getMyTeams(userId: string) {
    const rows = await db.prepare(`SELECT tm.team_name, tm.user_id, u.first_name, u.last_name, u.email, u.role, tm.role as member_role
      FROM team_members tm JOIN users u ON tm.user_id = u.id WHERE tm.team_name IN (SELECT team_name FROM team_members WHERE user_id = ?) ORDER BY tm.team_name`).all(userId) as any[];
    const map = new Map<string, any[]>();
    for (const r of rows) {
      const arr = map.get(r.team_name) ?? [];
      arr.push({ userId: r.user_id, firstName: r.first_name, lastName: r.last_name, email: r.email, role: r.role, memberRole: r.member_role });
      map.set(r.team_name, arr);
    }
    const teamNames = Array.from(map.keys());
    const procMap = await getProcessesByTeamNames(teamNames);
    const projectMap = await getTeamProjectsByNames(teamNames);
    return teamNames.map((teamName) => {
      const members = map.get(teamName) ?? [];
      const project = projectMap.get(teamName);
      return { teamName, members, memberCount: members.length, processes: procMap.get(teamName) ?? [], status: project?.status ?? 'active', completedAt: project?.completed_at ?? null };
    });
  }

  static async getByName(teamName: string) {
    const rows = await db.prepare(`SELECT tm.user_id, u.first_name, u.last_name, u.email, u.role, u.employee_id, tm.role as member_role
      FROM team_members tm JOIN users u ON tm.user_id = u.id WHERE tm.team_name = ?`).all(teamName) as any[];
    if (rows.length === 0) throw new AppError(404, 'Team not found');
    const processes = (await db.prepare(
      'SELECT id, label, sort_order FROM team_processes WHERE team_name = ? ORDER BY sort_order, created_at'
    ).all(teamName) as any[]).map((r: any) => ({ id: r.id, label: r.label, sortOrder: r.sort_order }));
    const project = (await db.prepare('SELECT status, completed_at FROM team_projects WHERE team_name = ?').get(teamName) as any) ?? null;
    return { teamName, members: rows.map((r: any) => ({ userId: r.user_id, firstName: r.first_name, lastName: r.last_name, email: r.email, role: r.role, employeeId: r.employee_id, memberRole: r.member_role })), memberCount: rows.length, processes, status: project?.status ?? 'active', completedAt: project?.completed_at ?? null };
  }

  static async create(input: { teamName: string; memberIds: string[]; leaderId?: string; processes?: string[] }) {
    if (input.leaderId && !input.memberIds.includes(input.leaderId)) {
      throw new AppError(400, 'Leader must be a team member');
    }
    const processes = normalizeProcesses(input.processes);
    await db.transaction(async () => {
      const c = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(input.teamName) as any).c;
      if (c > 0) throw new AppError(409, 'Team name already exists');
      if (input.memberIds.length > 0) {
        const ph = input.memberIds.map(() => '(?, ?, ?)').join(', ');
        const p: any[] = [];
        for (const uid of input.memberIds) {
          p.push(uid, input.teamName, uid === input.leaderId ? 'leader' : 'member');
        }
        await db.prepare(`INSERT INTO team_members (user_id, team_name, role) VALUES ${ph}`).run(...p);
      }
      await db.prepare("INSERT INTO team_projects (team_name, status) VALUES (?, 'active')").run(input.teamName);
      await replaceTeamProcesses(input.teamName, processes);
    })();
    return await this.getByName(input.teamName);
  }

  static async update(teamName: string, input: { teamName?: string; memberIds?: string[]; leaderId?: string | null; processes?: string[] }) {
    const exists = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
    if (exists === 0) throw new AppError(404, 'Team not found');
    const current = await this.getByName(teamName);
    const currentMemberIds = current.members.map((m: any) => m.userId);
    const currentLeaderId = current.members.find((m: any) => m.memberRole === 'leader')?.userId;

    const newName = input.teamName && input.teamName !== teamName ? input.teamName : null;
    if (newName) {
      const conflict = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(newName) as any).c;
      if (conflict > 0) throw new AppError(409, 'Team name already exists');
    }

    const memberIdsProvided = input.memberIds !== undefined;
    const leaderProvided = input.leaderId !== undefined;
    const memberIds = input.memberIds ?? currentMemberIds;
    // Preserve the existing leader when memberIds is supplied without an explicit
    // leaderId. An explicit null clears the leader; omitting the key keeps it.
    const leaderId = memberIdsProvided
      ? (leaderProvided
          ? (input.leaderId ?? undefined)
          : (currentLeaderId && memberIds.includes(currentLeaderId) ? currentLeaderId : undefined))
      : (leaderProvided ? (input.leaderId ?? undefined) : currentLeaderId);
    if (leaderId && !memberIds.includes(leaderId)) {
      throw new AppError(400, 'Leader must be a team member');
    }

    const effectiveName = newName ?? teamName;
    const wantsMemberUpdate = memberIdsProvided || leaderProvided;
    const processesProvided = input.processes !== undefined;
    const processes = processesProvided ? normalizeProcesses(input.processes) : undefined;

    await db.transaction(async () => {
      if (newName) {
        await db.prepare('UPDATE team_members SET team_name = ? WHERE team_name = ?').run(newName, teamName);
        await db.prepare('UPDATE tasks SET team_name = ? WHERE team_name = ?').run(newName, teamName);
        await db.prepare('UPDATE team_processes SET team_name = ? WHERE team_name = ?').run(newName, teamName);
        await db.prepare('UPDATE team_projects SET team_name = ? WHERE team_name = ?').run(newName, teamName);
      }
      if (wantsMemberUpdate) {
        await db.prepare('DELETE FROM team_members WHERE team_name = ?').run(effectiveName);
        if (memberIds.length > 0) {
          const ph = memberIds.map(() => '(?, ?, ?)').join(', ');
          const p: any[] = [];
          for (const uid of memberIds) {
            p.push(uid, effectiveName, uid === leaderId ? 'leader' : 'member');
          }
          await db.prepare(`INSERT INTO team_members (user_id, team_name, role) VALUES ${ph}`).run(...p);
        }
      }
      if (processesProvided) {
        await replaceTeamProcesses(effectiveName, processes ?? []);
      }
    })();
    return await this.getByName(effectiveName);
  }

  static async delete(teamName: string) {
    const c = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
    if (c === 0) throw new AppError(404, 'Team not found');
    await db.transaction(async () => {
      // Tasks are independent records. Clearing the tag keeps them (and their
      // history) while preventing a dangling project name for a deleted team.
      await db.prepare('UPDATE tasks SET team_name = NULL WHERE team_name = ?').run(teamName);
      await db.prepare('DELETE FROM team_processes WHERE team_name = ?').run(teamName);
      await db.prepare('DELETE FROM team_members WHERE team_name = ?').run(teamName);
      await db.prepare('DELETE FROM team_projects WHERE team_name = ?').run(teamName);
    })();
    return { message: 'Team deleted' };
  }

  static async addMembers(teamName: string, userIds: string[]) {
    if (userIds.length === 0) return await this.getByName(teamName);
    return await db.transaction(async () => {
      const exists = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
      if (exists === 0) throw new AppError(404, 'Team not found');
      const ph = userIds.map(() => '(?, ?, ?)').join(', ');
      const p: any[] = [];
      for (const uid of userIds) { p.push(uid, teamName, 'member'); }
      await db.prepare(`INSERT IGNORE INTO team_members (user_id, team_name, role) VALUES ${ph}`).run(...p);
      return await this.getByName(teamName);
    })();
  }

  static async removeMembers(teamName: string, userIds: string[]) {
    if (userIds.length === 0) return await this.getByName(teamName);
    return await db.transaction(async () => {
      await db.prepare(`DELETE FROM team_members WHERE team_name = ? AND user_id IN (${userIds.map(() => '?').join(',')})`).run(teamName, ...userIds);
      const remaining = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
      if (remaining === 0) {
        // The team no longer exists once its last member is gone, so drop the
        // project tag from tasks instead of leaving an orphaned team name.
        await db.prepare('UPDATE tasks SET team_name = NULL WHERE team_name = ?').run(teamName);
        await db.prepare('DELETE FROM team_processes WHERE team_name = ?').run(teamName);
        await db.prepare('DELETE FROM team_projects WHERE team_name = ?').run(teamName);
        return { message: 'Team deleted (no members remaining)' };
      }
      return await this.getByName(teamName);
    })();
  }

  static async completeProject(teamName: string, userId?: string) {
    const exists = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
    if (exists === 0) throw new AppError(404, 'Team not found');
    const incomplete = (await db.prepare("SELECT count(*) as c FROM tasks WHERE team_name = ? AND status <> 'completed'").get(teamName) as any).c;
    if (incomplete > 0) throw new AppError(409, `Cannot complete project: ${incomplete} task(s) are not completed`);
    await db.prepare(`
      INSERT INTO team_projects (team_name, status, completed_at, completed_by_id)
      VALUES (?, 'completed', NOW(), ?)
      ON DUPLICATE KEY UPDATE status = 'completed', completed_at = NOW(), completed_by_id = ?
    `).run(teamName, userId ?? null, userId ?? null);
    return await this.getByName(teamName);
  }

  static async setProjectStatus(teamName: string, status: 'active' | 'completed', userId?: string) {
    const exists = (await db.prepare('SELECT count(*) as c FROM team_members WHERE team_name = ?').get(teamName) as any).c;
    if (exists === 0) throw new AppError(404, 'Team not found');
    if (status === 'completed') {
      await db.prepare(`
        INSERT INTO team_projects (team_name, status, completed_at, completed_by_id)
        VALUES (?, 'completed', NOW(), ?)
        ON DUPLICATE KEY UPDATE status = 'completed', completed_at = NOW(), completed_by_id = ?
      `).run(teamName, userId ?? null, userId ?? null);
    } else {
      await db.prepare(`
        INSERT INTO team_projects (team_name, status, completed_at, completed_by_id)
        VALUES (?, 'active', NULL, NULL)
        ON DUPLICATE KEY UPDATE status = 'active', completed_at = NULL, completed_by_id = NULL
      `).run(teamName);
    }
    return await this.getByName(teamName);
  }

  static async getTeamsWithStats() {
    const teams = await this.list();
    if (teams.length === 0) return [];

    // Batch: get all member IDs across all teams
    const allMemberIds = new Set<string>();
    for (const t of teams) {
      for (const m of t.members) allMemberIds.add(m.userId);
    }
    if (allMemberIds.size === 0) return teams.map(t => ({ ...t, avgTaskProgress: 0 }));

    const memberArr = [...allMemberIds];
    const ph = memberArr.map(() => '?').join(',');
    const progressRows = await db.prepare(`
      SELECT ta.user_id, ROUND(AVG(CASE WHEN t.status = 'completed' THEN 100.0 ELSE t.progress_percent END), 0) as avg_progress
      FROM tasks t
      JOIN task_assignments ta ON t.id = ta.task_id
      WHERE ta.user_id IN (${ph})
      GROUP BY ta.user_id
    `).all(...memberArr) as any[];
    const progressMap = new Map<string, number>();
    for (const r of progressRows) progressMap.set(r.user_id, r.avg_progress);

    return teams.map(t => {
      const memberIds = t.members.map((m: any) => m.userId);
      const avg = memberIds.length > 0
        ? Math.round(memberIds.reduce((sum: number, id: string) => sum + (progressMap.get(id) ?? 0), 0) / memberIds.length)
        : 0;
      return { ...t, avgTaskProgress: avg };
    });
  }
}
