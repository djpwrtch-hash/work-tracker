import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '@/lib/api';
import { listenOnSocket } from '@/lib/socket';
import { statusColor, displayRole, formatDateTime } from '@/lib/utils';
import { useState, useEffect, useRef, useMemo } from 'react';
import { Users, Plus, Loader2, UserMinus, UserPlus, Trash2, Briefcase, Clock, CheckCircle2, Download, MessageSquare, Send, Pencil, Search, X } from 'lucide-react';
import { useConfirm } from '@/components/ConfirmDialog';
import { formatDurationHours, formatTaskDateTime, getProjectDurationHours, getTaskDurationHours } from '@/lib/taskTime';
import { useNow } from '@/lib/useNow';
import { toast } from 'sonner';
import { dynamic } from '@/lib/dynamic';
import type { ExportColumn } from '@/components/ExportDialog';
import Modal from '@/components/Modal';

const ExportDialog = dynamic(() => import('@/components/ExportDialog'), { ssr: false });

function TeamNameEditor({ initial, pending, onRename }: { initial: string; pending: boolean; onRename: (name: string) => void }) {
  const [value, setValue] = useState(initial);
  const trimmed = value.trim();
  const canRename = trimmed.length > 0 && trimmed !== initial && !pending;
  const submit = () => { if (canRename) onRename(trimmed); };
  return (
    <div className="flex gap-2">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
        maxLength={200}
        className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white"
        aria-label="Team name"
      />
      <button
        onClick={submit}
        disabled={!canRename}
        className="flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
        Rename
      </button>
    </div>
  );
}

export default function TeamPage() {
  const { confirm } = useConfirm();
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const taskTimeNow = useNow(1000);
  const isAdmin = user?.accessLevel === 'director' || user?.accessLevel === 'hr' || user?.role === 'director' || user?.role === 'hr';
  // Directors/HR manage all teams. Team leaders can add members, edit processes,
  // and update existing team content, but cannot remove members, rename or delete.
  const isDirector = user?.accessLevel === 'director' || user?.role === 'director';
  const [showCreate, setShowCreate] = useState(false);
  const [teamSearch, setTeamSearch] = useState('');
  const [showManage, setShowManage] = useState<string | null>(null);
  const [showTasks, setShowTasks] = useState<string | null>(null);
  const [showDashboard, setShowDashboard] = useState<string | null>(null);
  const [form, setForm] = useState({ teamName: '', memberIds: [] as string[], leaderId: undefined as string | undefined, processText: '' });
  const [taskForm, setTaskForm] = useState({ title: '', description: '', priority: 'medium', dueDate: '', estimatedHours: '', assigneeIds: [] as string[], processIds: [] as string[] });
  const [manageProcessText, setManageProcessText] = useState('');
  const [error, setError] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [showComments, setShowComments] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');

  const exportColumns: ExportColumn[] = [
    { id: 'teamName', label: 'Team Name' },
    { id: 'memberCount', label: 'Members' },
  ];

  const { data, isLoading, isError } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => (await api.get(isAdmin ? '/teams' : '/teams/mine', { params: { limit: 50 } })).data,
    enabled: !loading && !!user,
  });
  const { data: users } = useQuery({ queryKey: ['usersList', 100], queryFn: async () => (await api.get('/users?limit=100')).data, enabled: !loading && !!user && isAdmin });

  const canManageTeam = (t: any) => isAdmin || (t?.members ?? []).some((m: any) => m.userId === user?.id && m.memberRole === 'leader');

  // Client-side search over project teams (name + member names); does not affect task isolation.
  const filteredTeams = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return data ?? [];
    return (data ?? []).filter((t: any) =>
      t.teamName.toLowerCase().includes(q) ||
      (t.members ?? []).some((m: any) => `${m.firstName} ${m.lastName}`.toLowerCase().includes(q))
    );
  }, [data, teamSearch]);

  const teamForTasks = showTasks ? data?.find((t: any) => t.teamName === showTasks) : null;
  const { data: teamTasks } = useQuery({
    queryKey: ['teamTasks', showTasks],
    queryFn: async () => {
      const teamName = showTasks!;
      const first = await api.get('/tasks', { params: { teamName, page: 1, limit: 100 } });
      const acc: any[] = [...(first.data.tasks ?? [])];
      const total = first.data.total ?? acc.length;
      let page = 1;
      while (acc.length < total) {
        page += 1;
        const r = await api.get('/tasks', { params: { teamName, page, limit: 100 } });
        const batch = r.data.tasks ?? [];
        if (batch.length === 0) break;
        acc.push(...batch);
      }
      return { ...first.data, tasks: acc, total };
    },
    enabled: !loading && !!user && !!showTasks,
  });

  const { data: comments } = useQuery({
    queryKey: ['teamTaskComments', showComments],
    queryFn: async () => (await api.get(`/tasks/${showComments}/comments`)).data,
    enabled: !loading && !!user && !!showComments,
  });

  useEffect(() => {
    if (!showComments) return;
    const handler = (payload: any) => {
      if (!payload || payload.taskId !== showComments) return;
      qc.invalidateQueries({ queryKey: ['teamTaskComments', showComments] });
    };
    const unsub = listenOnSocket({ 'task:comment': handler });
    return unsub;
  }, [showComments, qc]);

  const commentsEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    commentsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [comments?.comments?.length]);

  const addComment = useMutation({
    mutationFn: async (taskId: string) => (await api.post(`/tasks/${taskId}/comments`, { message: commentText })).data,
    onSuccess: () => { setCommentText(''); qc.invalidateQueries({ queryKey: ['teamTaskComments', showComments] }); },
    onError: (e) => toast.error(getApiError(e, 'Failed to add comment')),
  });

  const teamForDashboard = showDashboard ? data?.find((t: any) => t.teamName === showDashboard) : null;
  const { data: dashboardTasks } = useQuery({
    queryKey: ['teamDashboardTasks', showDashboard],
    queryFn: async () => {
      const teamName = showDashboard!;
      const first = await api.get('/tasks', { params: { teamName, page: 1, limit: 100 } });
      const acc: any[] = [...(first.data.tasks ?? [])];
      const total = first.data.total ?? acc.length;
      let page = 1;
      while (acc.length < total) {
        page += 1;
        const r = await api.get('/tasks', { params: { teamName, page, limit: 100 } });
        const batch = r.data.tasks ?? [];
        if (batch.length === 0) break;
        acc.push(...batch);
      }
      return { tasks: acc, total };
    },
    enabled: !loading && !!user && !!showDashboard,
    refetchInterval: 5000,
  });

  const dashboardTeamTasks: any[] = Array.isArray(dashboardTasks?.tasks) ? dashboardTasks.tasks : [];
  const dashboardTeamMembers: any[] = teamForDashboard?.members ?? [];
  const dashboardProjectStatus: 'active' | 'completed' = teamForDashboard?.status === 'completed' ? 'completed' : 'active';
  const dashboardProjectCompletedAt = teamForDashboard?.completedAt ?? null;
  // Project task time: from when the first task was assigned to when the project was completed.
  const dashboardSumTaskHours = getProjectDurationHours(dashboardTeamTasks, dashboardProjectCompletedAt, taskTimeNow);
  const dashboardInProgress = dashboardTeamTasks.filter((task) => task.status === 'in_progress').length;
  const dashboardCompletedWithDuration = dashboardTeamTasks.filter((task) =>
    task.status === 'completed' && (
      (task.actualHours !== null && task.actualHours !== undefined) ||
      (task.startedAt && task.completedAt)
    )
  ).length;
  const dashboardAveragePerMember = dashboardTeamMembers.length
    ? dashboardSumTaskHours / dashboardTeamMembers.length
    : 0;
  const dashboardTeamLeader = dashboardTeamMembers.some((m: any) => m.userId === user?.id && m.memberRole === 'leader');
  const dashboardAllTasksCompleted = dashboardTeamTasks.every((task: any) => task.status === 'completed');

  // Team leader (+ HR/director) marks the whole project complete.
  const completeProject = useMutation({
    mutationFn: async (teamName: string) => (await api.post(`/teams/${encodeURIComponent(teamName)}/complete`, {})).data,
    onSuccess: () => { toast.success('Project completed'); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: (e) => toast.error(getApiError(e, 'Failed to complete project')),
  });

  // HR and director can update / change the project status.
  const setProjectStatus = useMutation({
    mutationFn: async ({ teamName, status }: { teamName: string; status: 'active' | 'completed' }) =>
      (await api.patch(`/teams/${encodeURIComponent(teamName)}/status`, { status })).data,
    onSuccess: () => { toast.success('Project status updated'); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: (e) => toast.error(getApiError(e, 'Failed to update project status')),
  });

  const createTeam = useMutation({
    mutationFn: async (d: typeof form) => {
      const processes = d.processText.split('\n').map((s) => s.trim()).filter(Boolean);
      return (await api.post('/teams', { teamName: d.teamName, memberIds: d.memberIds, leaderId: d.leaderId, processes })).data;
    },
    onSuccess: () => { toast.success('Team created successfully'); qc.invalidateQueries({ queryKey: ['teams'] }); setShowCreate(false); setForm({ teamName: '', memberIds: [], leaderId: undefined, processText: '' }); setError(''); },
    onError: (e) => { toast.error('Failed to create team'); setError(getApiError(e, 'Failed to create team')); },
  });

  const addMembers = useMutation({
    mutationFn: async ({ teamName, userIds }: { teamName: string; userIds: string[] }) => (await api.post(`/teams/${encodeURIComponent(teamName)}/members`, { userIds })).data,
    onMutate: async ({ teamName, userIds }) => {
      await qc.cancelQueries({ queryKey: ['teams'] });
      const prev = qc.getQueryData(['teams']);
      qc.setQueryData(['teams'], (old: any) => {
        if (!Array.isArray(old)) return old;
        const uData = qc.getQueryData(['usersList', 100]) as any;
        const userMap = new Map((uData?.users ?? []).map((u: any) => [u.id, u]));
        return old.map((team: any) => {
          if (team.teamName !== teamName) return team;
          const newMembers = userIds.map((uid: string) => {
            const u = userMap.get(uid) as any;
            return { userId: uid, firstName: u?.firstName || '', lastName: u?.lastName || '', role: u?.role || '', memberRole: 'member' };
          });
          return { ...team, members: [...team.members, ...newMembers], memberCount: team.memberCount + userIds.length };
        });
      });
      return { prev };
    },
    onSuccess: () => { toast.success('Members added successfully'); qc.invalidateQueries({ queryKey: ['teams'] }); qc.invalidateQueries({ queryKey: ['teamMemberCandidates'] }); setShowManage(null); },
    onError: (_e, _vars, ctx) => { if (ctx?.prev) qc.setQueryData(['teams'], ctx.prev); toast.error('Failed to add members'); setError('Failed to add members'); },
  });

  const removeMembers = useMutation({
    mutationFn: async ({ teamName, userIds }: { teamName: string; userIds: string[] }) => (await api.delete(`/teams/${encodeURIComponent(teamName)}/members`, { data: { userIds } })).data,
    onMutate: async ({ teamName, userIds }) => {
      await qc.cancelQueries({ queryKey: ['teams'] });
      const prev = qc.getQueryData(['teams']);
      const removeSet = new Set(userIds);
      qc.setQueryData(['teams'], (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((team: any) => {
          if (team.teamName !== teamName) return team;
          return { ...team, members: team.members.filter((m: any) => !removeSet.has(m.userId)), memberCount: team.memberCount - userIds.length };
        });
      });
      return { prev };
    },
    onSuccess: () => { toast.success('Member removed successfully'); setShowManage(null); },
    onError: (_e, _vars, ctx) => { if (ctx?.prev) qc.setQueryData(['teams'], ctx.prev); toast.error('Failed to remove members'); setError('Failed to remove members'); },
    onSettled: () => qc.invalidateQueries({ queryKey: ['teams'] }),
  });

  const deleteTeam = useMutation({
    mutationFn: async (teamName: string) => (await api.delete(`/teams/${encodeURIComponent(teamName)}`)).data,
    onSuccess: () => { toast.success('Team deleted successfully'); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: () => toast.error('Failed to delete team'),
  });

  const createTeamTask = useMutation({
    mutationFn: async (teamName: string) => {
      const assigneeIds = taskForm.assigneeIds.length > 0 ? taskForm.assigneeIds : (data?.find((t: any) => t.teamName === teamName)?.members?.map((m: any) => m.userId) || []);
      const payload: any = { title: taskForm.title, description: taskForm.description, priority: taskForm.priority, assigneeIds, teamName, processIds: taskForm.processIds };
      if (taskForm.dueDate) payload.dueDate = new Date(taskForm.dueDate).toISOString();
      if (taskForm.estimatedHours) payload.estimatedHours = Number(taskForm.estimatedHours);
      return (await api.post('/tasks', payload)).data;
    },
    onSuccess: () => { toast.success('Task created successfully'); qc.invalidateQueries({ queryKey: ['teamTasks'] }); qc.invalidateQueries({ queryKey: ['teamDashboardTasks'] }); setShowTasks(null); setTaskForm({ title: '', description: '', priority: 'medium', dueDate: '', estimatedHours: '', assigneeIds: [], processIds: [] }); setError(''); },
    onError: (e) => { toast.error('Failed to create task'); setError(getApiError(e, 'Failed to create task')); },
  });

  // Directors and HR can assign or change the team leader after the team was created.
  const setLeader = useMutation({
    mutationFn: async ({ teamName, leaderId }: { teamName: string; leaderId?: string | null }) => {
      const members = data?.find((t: any) => t.teamName === teamName)?.members?.map((m: any) => m.userId) || [];
      // null clears the leader; undefined would be dropped by JSON serialisation.
      return (await api.put(`/teams/${encodeURIComponent(teamName)}`, { memberIds: members, leaderId: leaderId ?? null })).data;
    },
    onSuccess: () => { toast.success('Team leader updated'); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: (e) => toast.error(getApiError(e, 'Failed to update team leader')),
  });

  const saveProcesses = useMutation({
    mutationFn: async ({ teamName, processText }: { teamName: string; processText: string }) => {
      const processes = processText.split('\n').map((s) => s.trim()).filter(Boolean);
      return (await api.put(`/teams/${encodeURIComponent(teamName)}`, { processes })).data;
    },
    onSuccess: () => { toast.success('Team processes updated'); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: (e) => toast.error(getApiError(e, 'Failed to update processes')),
  });

  const manageProcessInitFor = useRef<string | null>(null);
  useEffect(() => {
    if (!showManage) {
      manageProcessInitFor.current = null;
      return;
    }
    // Initialize once per team. A background refetch must not wipe unsaved edits.
    if (manageProcessInitFor.current === showManage) return;
    const t = data?.find((x: any) => x.teamName === showManage);
    if (!t) return;
    manageProcessInitFor.current = showManage;
    setManageProcessText((t.processes ?? []).map((p: any) => p.label).join('\n'));
  }, [showManage, data]);

  useEffect(() => {
    if (!showTasks) return;
    setTaskForm((f) => ({ ...f, processIds: [] }));
  }, [showTasks]);

  // Director (admin) can delete ANY task; backend enforces requireRole('director').
  const deleteTeamTask = useMutation({
    mutationFn: async (id: string) => (await api.delete(`/tasks/${id}`)).data,
    onSuccess: () => {
      toast.success('Task deleted');
      qc.invalidateQueries({ queryKey: ['teamTasks'] });
      qc.invalidateQueries({ queryKey: ['teamDashboardTasks'] });
      qc.invalidateQueries({ queryKey: ['teams'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => toast.error(getApiError(e, 'Failed to delete task')),
  });

  // Director/HR only: rename a team (project name). Cascades to member + task tags server-side.
  const renameTeam = useMutation({
    mutationFn: async ({ teamName, newName }: { teamName: string; newName: string }) =>
      (await api.put(`/teams/${encodeURIComponent(teamName)}`, { teamName: newName })).data,
    onSuccess: (data: any, { teamName }) => {
      toast.success('Team renamed');
      qc.invalidateQueries({ queryKey: ['teams'] });
      qc.invalidateQueries({ queryKey: ['teamTasks'] });
      qc.invalidateQueries({ queryKey: ['teamDashboardTasks'] });
      if (showTasks === teamName) setShowTasks(data?.teamName ?? null);
      if (showDashboard === teamName) setShowDashboard(data?.teamName ?? null);
      setShowManage(data?.teamName ?? null);
    },
    onError: (e) => toast.error(getApiError(e, 'Failed to rename team')),
  });

  const team = showManage ? data?.find((t: any) => t.teamName === showManage) : null;
  const canManageCurrentTeam = canManageTeam(team);
  const { data: memberCandidates } = useQuery({
    queryKey: ['teamMemberCandidates', showManage],
    queryFn: async () => (await api.get(`/teams/${encodeURIComponent(showManage!)}/member-candidates`)).data,
    enabled: !!showManage && canManageCurrentTeam,
  });
  const memberPool = memberCandidates ?? (isAdmin ? (users?.users ?? []) : []);

  return (
    <DashboardLayout>
      <div className="space-y-6 animate-fade-in">
        {isError && (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3">
            Failed to load teams. Refresh to try again.
          </div>
        )}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h1 className="text-2xl font-bold text-white">Project Teams</h1>
          {isAdmin && (
            <div className="flex gap-2">
              <button onClick={() => setShowExport(true)} className="flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2.5 text-sm font-medium transition border border-slate-700"><Download className="h-4 w-4" />Export</button>
              {isAdmin && (
                <button onClick={() => setShowCreate(true)} className="flex items-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 text-sm font-semibold transition">
                  <Plus className="h-4 w-4" />New Team
                </button>
              )}
            </div>
          )}
        </div>

        {!isLoading && (data?.length ?? 0) > 0 && (
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
            <input
              value={teamSearch}
              onChange={(e) => setTeamSearch(e.target.value)}
              placeholder="Search project teams..."
              aria-label="Search teams"
              maxLength={200}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-9 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
            />
            {teamSearch && (
              <button onClick={() => setTeamSearch('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white transition">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="text-center py-8 text-slate-500">Loading...</div>
        ) : data?.length === 0 ? (
          <div className="text-center py-12 text-slate-500"><Users className="h-12 w-12 mx-auto mb-3 opacity-30" /><p>{isAdmin ? 'No project teams created yet' : 'You are not part of any project team yet'}</p></div>
        ) : filteredTeams.length === 0 ? (
          <div className="text-center py-12 text-slate-500">
            <Search className="h-10 w-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">No project teams match "{teamSearch}"</p>
            <button onClick={() => setTeamSearch('')} className="mt-3 text-violet-400 hover:text-violet-300 text-sm font-medium">Clear search</button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredTeams.map((team: any) => (
              <div key={team.teamName} className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="h-10 w-10 rounded-xl bg-violet-500/15 border border-violet-500/20 flex items-center justify-center text-violet-400 font-bold text-sm">
                    {team.teamName.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="font-semibold text-white">{team.teamName}</h3>
                    <p className="text-xs text-slate-400">{team.memberCount} members</p>
                  </div>
                </div>
                {/* Tasks & Dashboard are available to all team members (employees included) */}
                <div className="flex flex-wrap gap-1.5 mb-4 pb-4 border-b border-slate-800">
                  <button onClick={() => { setShowTasks(team.teamName); setTaskForm((f) => ({ ...f, assigneeIds: (team.members ?? []).map((m: any) => m.userId) })); }} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition text-xs font-medium" aria-label="Team Tasks"><Briefcase className="h-3.5 w-3.5" />Tasks</button>
                  <button onClick={() => setShowDashboard(team.teamName)} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition text-xs font-medium" aria-label="Team Dashboard"><Clock className="h-3.5 w-3.5" />Dashboard</button>
                  {canManageTeam(team) && (
                    <>
                      <button onClick={() => setShowManage(team.teamName)} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition text-xs font-medium" aria-label="Manage Members"><UserPlus className="h-3.5 w-3.5" />Members</button>
                      <button onClick={() => setShowManage(team.teamName)} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition text-xs font-medium" aria-label="Edit team name"><Pencil className="h-3.5 w-3.5" />Edit</button>
                    </>
                  )}
                  {isDirector && (
                    <button onClick={async () => { if (await confirm({ title: 'Delete Team', message: 'This will permanently remove this team and all its members. Continue?', variant: 'danger', confirmText: 'Delete' })) deleteTeam.mutate(team.teamName); }} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition text-xs font-medium" aria-label="Delete Team"><Trash2 className="h-3.5 w-3.5" />Delete</button>
                  )}
                </div>
                <div className="space-y-2">
                  {team.members.map((m: any) => (
                    <div key={m.userId} className="flex items-center gap-2 text-sm">
                      <div className="h-7 w-7 rounded-lg bg-slate-800 flex items-center justify-center text-slate-400 text-xs font-bold">{m.firstName[0]}{m.lastName[0]}</div>
                      <span className="text-slate-300">{m.firstName} {m.lastName}</span>
                      {m.memberRole === 'leader' && <span className="text-xs px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-medium">Lead</span>}
                      <span className="text-xs text-slate-500 ml-auto">{displayRole(m.role)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="New Team">
        {error && <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3 mb-4">{error}</div>}
        <div className="space-y-4">
          <div><label className="block text-sm text-slate-300 mb-1">Team Name *</label><input value={form.teamName} onChange={(e) => setForm({ ...form, teamName: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" /></div>
          <div><label className="block text-sm text-slate-300 mb-1">Members *</label>
            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-700 bg-slate-800 p-3 space-y-2">
              {users?.users?.map((u: any) => (
                <label key={u.id} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer hover:bg-slate-700/50 p-2 rounded-lg">
                  <input type="checkbox" checked={form.memberIds.includes(u.id)} onChange={(e) => { const newIds = e.target.checked ? [...form.memberIds, u.id] : form.memberIds.filter(id => id !== u.id); setForm({ ...form, memberIds: newIds, leaderId: newIds.includes(form.leaderId || '') ? form.leaderId : undefined }); }} className="rounded border-slate-600" />
                  <span>{u.firstName} {u.lastName} ({u.role})</span>
                </label>
              ))}
            </div>
          </div>
          <div><label className="block text-sm text-slate-300 mb-1">Team Leader (optional)</label>
            <select value={form.leaderId || ''} onChange={(e) => setForm({ ...form, leaderId: e.target.value || undefined })} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white">
              <option value="">— No leader —</option>
              {(form.memberIds.length > 0 ? users?.users?.filter((u: any) => form.memberIds.includes(u.id)) : users?.users)?.map((u: any) => (
                <option key={u.id} value={u.id}>{u.firstName} {u.lastName} ({displayRole(u.role)})</option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-slate-500">{form.memberIds.length === 0 ? 'Select members to narrow the leader list, or pick anyone as leader.' : 'Leader list shows the selected members.'}</p>
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Project Processes (optional)</label>
            <p className="text-[11px] text-slate-500 mb-2">One process per line. Each line becomes a checkbox option for tasks in this team only.</p>
            <textarea value={form.processText} onChange={(e) => setForm({ ...form, processText: e.target.value })} rows={4} placeholder={"Design\nDevelopment\nTesting\nDeployment"} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
          <button onClick={() => createTeam.mutate(form)} disabled={!form.teamName || form.memberIds.length === 0 || createTeam.isPending} className="w-full rounded-xl bg-violet-600 hover:bg-violet-700 text-white py-2.5 text-sm font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2">
            {createTeam.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Create Team
          </button>
        </div>
      </Modal>

      <Modal open={!!showManage && !!team} onClose={() => setShowManage(null)} title={team ? `Manage ${team.teamName}` : ''}>
        {error && <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3 mb-4">{error}</div>}
        {team && (
          <div className="space-y-4">
            {isAdmin && (
              <div>
                <h3 className="text-sm font-medium text-slate-300 mb-2">Team Name</h3>
                <TeamNameEditor
                  key={team.teamName}
                  initial={team.teamName}
                  pending={renameTeam.isPending}
                  onRename={(newName) => renameTeam.mutate({ teamName: team.teamName, newName })}
                />
              </div>
            )}
            <div>
              <h3 className="text-sm font-medium text-slate-300 mb-2">Current Members</h3>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {team.members.map((m: any) => (
                  <div key={m.userId} className="flex items-center justify-between bg-slate-800 rounded-lg p-3">
                    <div className="flex items-center gap-2">
                      <div className="h-7 w-7 rounded-lg bg-slate-700 flex items-center justify-center text-slate-400 text-xs font-bold">{m.firstName[0]}{m.lastName[0]}</div>
                      <span className="text-sm text-slate-300">{m.firstName} {m.lastName}</span>
                    </div>
                    {isDirector && (
                      <button onClick={() => removeMembers.mutate({ teamName: team.teamName, userIds: [m.userId] })} disabled={removeMembers.isPending} className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition disabled:opacity-50 disabled:cursor-not-allowed"><UserMinus className="h-4 w-4" /></button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {isAdmin && (
              <div>
                <h3 className="text-sm font-medium text-slate-300 mb-2">Team Leader</h3>
              <select
                value={team.members.find((m: any) => m.memberRole === 'leader')?.userId ?? ''}
                onChange={(e) => setLeader.mutate({ teamName: team.teamName, leaderId: e.target.value || null })}
                disabled={setLeader.isPending}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white disabled:opacity-50"
              >
                <option value="">— No leader —</option>
                {team.members.map((m: any) => (
                  <option key={m.userId} value={m.userId}>{m.firstName} {m.lastName}</option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-slate-500">Only directors and HR can assign or change the team leader.</p>
              </div>
            )}
            {canManageCurrentTeam && (
              <div>
                <h3 className="text-sm font-medium text-slate-300 mb-2">Project Processes</h3>
                <p className="text-[11px] text-slate-500 mb-2">One process per line. Each line becomes a checkbox option for tasks in this team only. Removing a line removes it from task selections.</p>
                <textarea value={manageProcessText} onChange={(e) => setManageProcessText(e.target.value)} rows={4} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" placeholder={"Design\nDevelopment\nTesting"} />
                <button onClick={() => saveProcesses.mutate({ teamName: team.teamName, processText: manageProcessText })} disabled={saveProcesses.isPending} className="mt-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2 text-sm font-semibold transition disabled:opacity-50 flex items-center gap-2">
                  {saveProcesses.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save Processes
                </button>
              </div>
            )}
            <div>
              <h3 className="text-sm font-medium text-slate-300 mb-2">Add Members</h3>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-700 bg-slate-800 p-3 space-y-2">
                {memberPool.filter((u: any) => !team.members.some((m: any) => m.userId === u.id)).map((u: any) => (
                  <label key={u.id} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer hover:bg-slate-700/50 p-2 rounded-lg">
                    <input type="checkbox" onChange={(e) => { if (e.target.checked) addMembers.mutate({ teamName: team.teamName, userIds: [u.id] }); }} disabled={addMembers.isPending} className="rounded border-slate-600 disabled:opacity-50" />
                    <span>{u.firstName} {u.lastName} ({u.role})</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!showTasks} onClose={() => setShowTasks(null)} title={showTasks ? `${showTasks} Tasks` : ''}>
        {error && <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3 mb-4">{error}</div>}
        <div className="mb-4 p-4 bg-slate-800 rounded-xl space-y-3">
          <input value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} placeholder="Task title..." className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <textarea value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} placeholder="Description (optional)" rows={2} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <div className="flex flex-col sm:flex-row gap-2">
            <select value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select>
            <input type="date" value={taskForm.dueDate} onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
            <button onClick={() => showTasks && createTeamTask.mutate(showTasks)} disabled={!taskForm.title || taskForm.assigneeIds.length === 0 || createTeamTask.isPending} className="rounded-lg bg-violet-600 hover:bg-violet-700 text-white px-4 py-2 text-sm font-semibold transition disabled:opacity-50">{createTeamTask.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}</button>
          </div>
          {/* Assignee picker — team members only */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs text-slate-400">Assign to</label>
              <div className="flex gap-2 text-[11px]">
                <button type="button" onClick={() => setTaskForm({ ...taskForm, assigneeIds: (teamForTasks?.members ?? []).map((m: any) => m.userId) })} className="text-violet-400 hover:text-violet-300">Select all</button>
                <button type="button" onClick={() => setTaskForm({ ...taskForm, assigneeIds: [] })} className="text-slate-500 hover:text-white">Clear</button>
              </div>
            </div>
            <div className="space-y-1 max-h-32 overflow-y-auto border border-slate-700 rounded-lg p-2 bg-slate-900">
              {(teamForTasks?.members ?? []).length === 0 ? (
                <p className="px-2 py-2 text-center text-[11px] text-slate-500">No members in this team</p>
              ) : (teamForTasks?.members ?? []).map((m: any) => {
                const checked = taskForm.assigneeIds.includes(m.userId);
                return (
                  <label key={m.userId} className="flex items-center gap-2 p-1.5 rounded hover:bg-slate-800 cursor-pointer">
                    <input type="checkbox" checked={checked} onChange={(e) => setTaskForm({ ...taskForm, assigneeIds: e.target.checked ? [...taskForm.assigneeIds, m.userId] : taskForm.assigneeIds.filter((id) => id !== m.userId) })} className="rounded" />
                    <span className="text-xs text-white">{m.firstName} {m.lastName}</span>
                    <span className="text-[10px] text-slate-500">{m.employeeId}</span>
                  </label>
                );
              })}
            </div>
          </div>
          {Array.isArray(teamForTasks?.processes) && teamForTasks.processes.length > 0 && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Processes</label>
              <div className="space-y-1 max-h-32 overflow-y-auto border border-slate-700 rounded-lg p-2 bg-slate-900">
                {teamForTasks.processes.map((p: any) => {
                  const checked = taskForm.processIds.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-slate-800 cursor-pointer">
                      <input type="checkbox" checked={checked} onChange={(e) => {
                        const checkedNext = e.target.checked;
                        setTaskForm((f) => {
                          const processIds = checkedNext ? [...f.processIds, p.id] : f.processIds.filter((id) => id !== p.id);
                          const processes = teamForTasks?.processes ?? [];
                          const titleFromProcesses = (ids: string[]) => processes
                            .filter((proc: any) => ids.includes(proc.id))
                            .map((proc: any) => proc.label)
                            .join(', ');
                          const currentAutoTitle = titleFromProcesses(f.processIds);
                          const nextAutoTitle = titleFromProcesses(processIds);
                          const canAutoFillTitle = !f.title.trim() || f.title === currentAutoTitle;
                          return { ...f, processIds, title: canAutoFillTitle ? nextAutoTitle : f.title };
                        });
                      }} className="rounded" />
                      <span className="text-xs text-white">{p.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="space-y-3 max-h-60 overflow-y-auto">
          {teamTasks?.tasks?.length === 0 ? (
            <p className="text-center text-slate-500 py-8">No tasks assigned to this team</p>
          ) : (
            teamTasks?.tasks?.map((task: any) => (
              <div key={task.id} className="bg-slate-800 rounded-xl p-4">
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h3 className="font-medium text-white">{task.title}</h3>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setShowComments(task.id)} aria-label="Discuss task" title="Discuss task" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-700 hover:text-violet-300 transition"><MessageSquare className="h-4 w-4" /></button>
                    {isDirector && (
                      <button onClick={async () => { if (await confirm({ title: 'Delete Task', message: 'This permanently removes the task and its assignments, comments and attachments. Continue?', variant: 'danger', confirmText: 'Delete' })) deleteTeamTask.mutate(task.id); }} aria-label="Delete task" title="Delete task" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition"><Trash2 className="h-4 w-4" /></button>
                    )}
                    <span className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-medium border ${statusColor(task.priority)}`}>{task.priority}</span>
                  </div>
                </div>
                {task.description && <p className="text-sm text-slate-400 mb-2">{task.description}</p>}
                <div className="flex items-center gap-4 text-xs text-slate-500 flex-wrap">
                  <span>Status: <span className="capitalize text-slate-300">{task.status.replace('_', ' ')}</span></span>
                  <span>Progress: <span className="text-slate-300">{task.progressPercent}%</span></span>
                  {task.dueDate ? <span>Due: <span className="text-slate-300">{new Date(task.dueDate).toLocaleDateString()}</span></span> : null}
                </div>
                {Array.isArray(task.processes) && task.processes.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {task.processes.map((p: any) => (
                      <span key={p.processId || p.label} className="inline-flex items-center rounded-md bg-violet-500/10 border border-violet-500/20 px-2 py-0.5 text-[11px] text-violet-300">{p.label}</span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </Modal>

      <ExportDialog
        isOpen={showExport}
        onClose={() => setShowExport(false)}
        data={data ?? []}
        columns={exportColumns}
        filename="teams"
        title="Teams Export"
      />

      <Modal open={!!showComments} onClose={() => setShowComments(null)} title="Task Discussion">
        <div className="space-y-3">
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {comments?.comments?.length === 0 ? (
              <p className="text-center text-slate-500 py-6">No messages yet</p>
            ) : (
              comments?.comments?.map((c: any) => {
                const mine = c.authorId === user?.id;
                return (
                  <div key={c.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow ${mine ? 'rounded-br-md bg-violet-600 text-white' : 'rounded-bl-md bg-slate-800 text-slate-100'}`}>
                      {!mine && <p className="text-[10px] font-semibold text-violet-300 mb-0.5">{c.firstName} {c.lastName}</p>}
                      <p className="whitespace-pre-wrap break-words">{c.message}</p>
                      <span className={`mt-1 block text-[10px] ${mine ? 'text-violet-200' : 'text-slate-500'}`}>{formatDateTime(c.createdAt)}</span>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={commentsEndRef} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (showComments && commentText.trim()) addComment.mutate(showComments); }} className="flex gap-2">
            <input value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Message..." className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-white" />
            <button type="submit" disabled={!commentText.trim() || addComment.isPending} aria-label="Send" className="flex items-center justify-center rounded-xl bg-violet-600 hover:bg-violet-700 text-white w-11 transition disabled:opacity-50">{addComment.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}</button>
          </form>
        </div>
      </Modal>

      <Modal open={!!showDashboard} onClose={() => setShowDashboard(null)} maxWidth="max-w-5xl" title={showDashboard ? `${showDashboard} Dashboard` : ''}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 bg-slate-800 rounded-xl p-4">
          <div>
            <p className="text-xs text-slate-400 mb-1">Project status</p>
            <p className="text-sm font-semibold text-white capitalize">{dashboardProjectStatus}</p>
            {dashboardProjectCompletedAt && dashboardProjectStatus === 'completed' && (
              <p className="text-[11px] text-slate-500 mt-1">Completed at {formatTaskDateTime(dashboardProjectCompletedAt)}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dashboardProjectStatus !== 'completed' && (dashboardTeamLeader || isAdmin) && (
              <button
                onClick={() => showDashboard && completeProject.mutate(showDashboard)}
                disabled={!dashboardAllTasksCompleted || completeProject.isPending}
                title={dashboardAllTasksCompleted ? 'Mark the whole project complete' : 'All team tasks must be completed first'}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {completeProject.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Complete Project
              </button>
            )}
            {isAdmin && (
              <label className="flex items-center gap-2 text-xs text-slate-400">
                Change status
                <select
                  value={dashboardProjectStatus}
                  disabled={setProjectStatus.isPending}
                  onChange={(e) => showDashboard && setProjectStatus.mutate({ teamName: showDashboard, status: e.target.value as 'active' | 'completed' })}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white disabled:opacity-50"
                >
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                </select>
              </label>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <div className="bg-slate-800 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-2"><Briefcase className="h-4 w-4 text-violet-400" /><span className="text-sm text-slate-400">Total Tasks</span></div>
            <p className="text-2xl font-bold text-white">{dashboardTasks?.tasks?.length || 0}</p>
          </div>
          <div className="bg-slate-800 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /><span className="text-sm text-slate-400">Completed</span></div>
            <p className="text-2xl font-bold text-white">{dashboardTasks?.tasks?.filter((t: any) => t.status === 'completed').length || 0}</p>
          </div>
          <div className="bg-slate-800 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-2"><Clock className="h-4 w-4 text-blue-400" /><span className="text-sm text-slate-400">Avg Progress</span></div>
            <p className="text-2xl font-bold text-white">{dashboardTasks?.tasks?.length ? Math.round(dashboardTasks.tasks.reduce((acc: number, t: any) => acc + t.progressPercent, 0) / dashboardTasks.tasks.length) : 0}%</p>
          </div>
        </div>

        <div className="space-y-3 mb-6">
          <h3 className="text-sm font-medium text-slate-300">Task Time</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-400 mb-2">Project task hours</p>
              <p className="text-lg font-bold text-white">{formatDurationHours(dashboardSumTaskHours)}</p>
            </div>
            <div className="bg-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-400 mb-2">Average per member</p>
              <p className="text-lg font-bold text-white">{formatDurationHours(dashboardAveragePerMember)}</p>
            </div>
            <div className="bg-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-400 mb-2">Tasks in progress</p>
              <p className="text-lg font-bold text-white">{dashboardInProgress}</p>
            </div>
            <div className="bg-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-400 mb-2">Completed with duration</p>
              <p className="text-lg font-bold text-white">{dashboardCompletedWithDuration}</p>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <h3 className="text-sm font-medium text-slate-300">Member Performance</h3>
          <div className="space-y-2">
            {teamForDashboard?.members?.map((m: any) => {
              const memberTasks = dashboardTasks?.tasks?.filter((t: any) => t.assignees?.some((a: any) => a.userId === m.userId)) || [];
              const done = memberTasks.filter((t: any) => t.status === 'completed').length;
              return (
                <div key={m.userId} className="flex items-center justify-between bg-slate-800 rounded-lg p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-lg bg-slate-700 flex items-center justify-center text-slate-400 text-xs font-bold">{m.firstName[0]}{m.lastName[0]}</div>
                    <span className="text-sm text-slate-300">{m.firstName} {m.lastName}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {memberTasks.length} tasks · {done} completed
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-medium text-slate-300">Tasks &amp; Stages</h3>
          {(!dashboardTasks?.tasks || dashboardTasks.tasks.length === 0) ? (
            <p className="text-center text-slate-500 py-6 text-sm">No tasks assigned to this team</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/60 text-slate-400">
                  <tr>
                    <th className="px-3 py-2 font-medium">Task</th>
                    <th className="px-3 py-2 font-medium">Priority</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Task Time</th>
                    <th className="px-3 py-2 font-medium">Assigned to</th>
                    <th className="px-3 py-2 font-medium">Assigned At</th>
                    <th className="px-3 py-2 font-medium">Assigned by</th>
                    <th className="px-3 py-2 font-medium">Due</th>
                    <th className="px-3 py-2 font-medium">Completed At</th>
                    <th className="px-3 py-2 font-medium">Progress</th>
                    {isDirector && <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {dashboardTasks.tasks.map((task: any) => (
                    <tr key={task.id} className="text-slate-300">
                      <td className="px-3 py-2">
                        <p className="font-medium text-white">{task.title}</p>
                        {task.description && <p className="text-[11px] text-slate-500 truncate max-w-[220px]">{task.description}</p>}
                      </td>
                      <td className="px-3 py-2"><span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-medium border ${statusColor(task.priority)}`}>{task.priority}</span></td>
                      <td className="px-3 py-2"><span className="capitalize">{String(task.status).replace('_', ' ')}</span></td>
                      <td className="px-3 py-2 tabular-nums whitespace-nowrap">{formatDurationHours(getTaskDurationHours(task, taskTimeNow))}</td>
                      <td className="px-3 py-2">{task.assignees?.map((a: any) => `${a.firstName} ${a.lastName}`).join(', ') || '-'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{task.assignedAt ? formatTaskDateTime(task.assignedAt) : '-'}</td>
                      <td className="px-3 py-2">{task.createdByName || '-'}</td>
                      <td className="px-3 py-2">{task.dueDate ? new Date(task.dueDate).toLocaleDateString() : '-'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {task.completedAt
                          ? formatTaskDateTime(task.completedAt)
                          : task.status === 'in_progress'
                            ? <span className="text-amber-400">In progress</span>
                            : '-'}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2 min-w-[110px]">
                          <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden"><div className="h-full bg-violet-500 rounded-full" style={{ width: `${task.progressPercent}%` }} /></div>
                          <span className="text-[11px] text-slate-400">{task.progressPercent}%</span>
                        </div>
                      </td>
                      {isDirector && (
                        <td className="px-3 py-2">
                          <button onClick={async () => { if (await confirm({ title: 'Delete Task', message: 'This permanently removes the task and its assignments, comments and attachments. Continue?', variant: 'danger', confirmText: 'Delete' })) deleteTeamTask.mutate(task.id); }} aria-label="Delete task" title="Delete task" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition"><Trash2 className="h-4 w-4" /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>
    </DashboardLayout>
  );
}
