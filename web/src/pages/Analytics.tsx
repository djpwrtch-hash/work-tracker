import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { useQuery } from '@tanstack/react-query';
import { api, analyticsApi } from '@/lib/api';
import { useState } from 'react';
import { BarChart3, TrendingUp, Users, CalendarCheck, Briefcase, Zap, Building2, Trophy, LayoutDashboard } from 'lucide-react';
import { dynamic } from '@/lib/dynamic';
import { buildProductivityTrend, getProductivityUserIds, getProductivityUserNames } from '@/lib/analyticsProductivity';
import { formatDurationHours } from '@/lib/taskTime';

const AttendanceTrendsChart = dynamic(() => import('./charts').then(m => m.AttendanceTrendsChart), {
  ssr: false,
  loading: () => <div className="h-[280px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const DeptAttendanceChart = dynamic(() => import('./charts').then(m => m.DeptAttendanceChart), {
  ssr: false,
  loading: () => <div className="h-[280px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const LeaveUsageChart = dynamic(() => import('./charts').then(m => m.LeaveUsageChart), {
  ssr: false,
  loading: () => <div className="h-[280px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const TaskPieChart = dynamic(() => import('./charts').then(m => m.TaskPieChart), {
  ssr: false,
  loading: () => <div className="h-[200px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const OvertimeChart = dynamic(() => import('./charts').then(m => m.OvertimeChart), {
  ssr: false,
  loading: () => <div className="h-[280px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const ProductivityTrendChart = dynamic(() => import('./charts').then(m => m.ProductivityTrendChart), {
  ssr: false,
  loading: () => <div className="h-[280px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const DepartmentPerformanceChart = dynamic(() => import('./charts').then(m => m.DepartmentPerformanceChart), {
  ssr: false,
  loading: () => <div className="h-[300px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const EmployeeLeaderboardTable = dynamic(() => import('./charts').then(m => m.EmployeeLeaderboardTable), {
  ssr: false,
  loading: () => <div className="h-[200px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

const ManagerDashboardPanel = dynamic(() => import('./charts').then(m => m.ManagerDashboardPanel), {
  ssr: false,
  loading: () => <div className="h-[300px] bg-slate-800/50 rounded-xl animate-pulse" />,
});

export default function AnalyticsPage() {
  const { user, loading } = useAuth();
  const canViewAnalytics = user?.accessLevel === 'director' || user?.accessLevel === 'hr';
  const now = new Date();
  const [monthYear, setMonthYear] = useState({ month: now.getMonth() + 1, year: now.getFullYear() });
  const [leaveYear, setLeaveYear] = useState(now.getFullYear());
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [leaderboardDept, setLeaderboardDept] = useState<string>('');
  const [taskTimeTeam, setTaskTimeTeam] = useState<string>('');

  const { data: trends, isError: trendsErr } = useQuery({
    queryKey: ['attendanceTrends', monthYear],
    queryFn: async () => (await api.get('/analytics/attendance-trends', { params: monthYear })).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: deptStats, isError: deptErr } = useQuery({
    queryKey: ['deptStats'],
    queryFn: async () => (await api.get('/analytics/department-stats')).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: leaveUsage, isError: leaveErr } = useQuery({
    queryKey: ['leaveUsage', leaveYear],
    queryFn: async () => (await api.get('/analytics/leave-usage', { params: { year: leaveYear } })).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: taskSummary, isError: taskErr } = useQuery({
    queryKey: ['taskSummary'],
    queryFn: async () => (await api.get('/analytics/task-summary')).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: teams } = useQuery({
    queryKey: ['teamsList'],
    queryFn: async () => (await api.get('/teams')).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: taskTimeData, isError: taskTimeErr } = useQuery({
    queryKey: ['taskTimeAnalytics', taskTimeTeam],
    queryFn: async () => (await api.get('/analytics/task-time', { params: taskTimeTeam ? { teamName: taskTimeTeam } : {} })).data,
    enabled: !loading && canViewAnalytics,
    refetchInterval: 30_000,
  });

  const { data: overtimeData, isError: overtimeErr } = useQuery({
    queryKey: ['overtimeAnalytics', leaveYear],
    queryFn: async () => (await api.get('/analytics/overtime', { params: { year: leaveYear } })).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: productivityData, isError: productivityErr } = useQuery({
    queryKey: ['productivity', selectedUserId],
    queryFn: async () => (await analyticsApi.productivity(selectedUserId ? { userId: selectedUserId } : undefined)).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: deptPerfData, isError: deptPerfErr } = useQuery({
    queryKey: ['departmentPerformance'],
    queryFn: async () => (await analyticsApi.departmentPerformance()).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: leaderboardData, isError: leaderboardErr } = useQuery({
    queryKey: ['employeeProductivity', leaderboardDept],
    queryFn: async () => (await analyticsApi.employeeProductivity(leaderboardDept ? { departmentId: leaderboardDept } : undefined)).data,
    enabled: !loading && canViewAnalytics,
  });

  const { data: managerData, isError: managerErr } = useQuery({
    queryKey: ['managerDashboard', user?.id],
    queryFn: async () => (await analyticsApi.managerDashboard(user!.id)).data,
    enabled: !loading && canViewAnalytics,
  });

  const showManagerPanel = canViewAnalytics;

  const productivityTrend = buildProductivityTrend(productivityData, selectedUserId);
  const productivityUsers = productivityTrend.users;

  const currentProductivityUserIds = getProductivityUserIds(productivityData);
  const productivityUserNames = getProductivityUserNames(productivityData);
  const leaderboardEmployees = Array.isArray(leaderboardData?.employees) ? leaderboardData.employees : [];
  const leaderboardUserIds = leaderboardEmployees
    .map((employee: any) => typeof employee.userId === 'string' ? employee.userId : '')
    .filter(Boolean);
  const leaderboardNames = new Map<string, string>(
    leaderboardEmployees
      .filter((employee: any) => typeof employee.userId === 'string')
      .map((employee: any) => [employee.userId, `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim()])
  );
  const productivityUserOptions = [...new Set([
    ...currentProductivityUserIds,
    ...leaderboardUserIds,
    ...(selectedUserId ? [selectedUserId] : []),
  ])];
  const productivityUserLabel = (id: string) => productivityUserNames[id] || leaderboardNames.get(id) || id;

  const analyticsError =
    trendsErr ||
    deptErr ||
    leaveErr ||
    taskErr ||
    taskTimeErr ||
    overtimeErr ||
    productivityErr ||
    deptPerfErr ||
    leaderboardErr ||
    managerErr;

  return (
    <DashboardLayout>
      <div className="space-y-6 animate-fade-in">
        <h1 className="text-2xl font-bold text-white flex items-center gap-2"><BarChart3 className="h-6 w-6 text-violet-400" />Analytics</h1>
        {analyticsError && (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3">
            Failed to load some analytics data. Refresh to try again.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><CalendarCheck className="h-4 w-4 text-violet-400" />Attendance Trends</h2>
              <div className="flex gap-1">
                <button onClick={() => setMonthYear(p => ({ ...p, month: p.month - 1 <= 0 ? 12 : p.month - 1, year: p.month - 1 <= 0 ? p.year - 1 : p.year }))}
                  className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&larr;</button>
                <span className="px-2 py-1 text-xs text-slate-300">{new Date(monthYear.year, monthYear.month - 1).toLocaleString('en-US', { month: 'short', year: 'numeric' })}</span>
                <button onClick={() => setMonthYear(p => ({ ...p, month: p.month + 1 > 12 ? 1 : p.month + 1, year: p.month + 1 > 12 ? p.year + 1 : p.year }))}
                  className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&rarr;</button>
              </div>
            </div>
            <AttendanceTrendsChart data={trends?.filter((_: any, i: number) => i % 2 === 0 || trends.length <= 31) ?? []} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2 mb-4"><Users className="h-4 w-4 text-violet-400" />Department Attendance</h2>
            <DeptAttendanceChart data={deptStats?.departments ?? []} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><Briefcase className="h-4 w-4 text-violet-400" />Leave Usage</h2>
              <div className="flex gap-1">
                <button onClick={() => setLeaveYear(y => y - 1)} className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&larr;</button>
                <span className="px-2 py-1 text-xs text-slate-300">{leaveYear}</span>
                <button onClick={() => setLeaveYear(y => y + 1)} className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&rarr;</button>
              </div>
            </div>
            <LeaveUsageChart data={leaveUsage?.monthly ?? []} types={leaveUsage?.totals ? Object.keys(leaveUsage.totals) : []} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><TrendingUp className="h-4 w-4 text-amber-400" />Overtime by Department <span className="text-xs font-normal text-slate-500">(sum of daily OT)</span></h2>
              <div className="flex gap-1">
                <button onClick={() => setLeaveYear(y => y - 1)} className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&larr;</button>
                <span className="px-2 py-1 text-xs text-slate-300">{leaveYear}</span>
                <button onClick={() => setLeaveYear(y => y + 1)} className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white text-xs">&rarr;</button>
              </div>
            </div>
            <OvertimeChart data={overtimeData?.monthly ?? []} departments={overtimeData?.departments ?? []} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2 mb-4"><TrendingUp className="h-4 w-4 text-violet-400" />Task Summary</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
              <div className="bg-slate-800 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-white">{taskSummary?.total ?? 0}</p>
                <p className="text-xs text-slate-400">Total Tasks</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-emerald-400">{taskSummary?.completionRate ?? 0}%</p>
                <p className="text-xs text-slate-400">Completion</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-rose-400">{taskSummary?.overdue ?? 0}</p>
                <p className="text-xs text-slate-400">Overdue</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-amber-400">{taskSummary?.byStatus?.find((s: any) => s.status === 'in_progress')?.count ?? 0}</p>
                <p className="text-xs text-slate-400">In Progress</p>
              </div>
            </div>
            <TaskPieChart data={taskSummary?.byStatus?.map((s: any) => ({ name: s.status, value: s.count })) ?? []} />
          </div>
        </div>

        <div className="border-t border-slate-800 pt-6">
          <h2 className="text-lg font-bold text-white mb-4">Advanced Analytics</h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 lg:col-span-2">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><CalendarCheck className="h-4 w-4 text-violet-400" />Task Time</h2>
              <select
                value={taskTimeTeam}
                onChange={(e) => setTaskTimeTeam(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white"
              >
                <option value="">All Teams</option>
                {(teams ?? []).map((t: any) => (
                  <option key={t.teamName} value={t.teamName}>{t.teamName}</option>
                ))}
              </select>
            </div>
            {taskTimeTeam && (
              <p className="text-xs text-slate-400 mb-4">
                Showing task time stats for <span className="text-white font-semibold">{taskTimeTeam}</span>. Task time is measured from first assignment to project completion; attendance working hours are not included.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-800 rounded-xl p-4 text-center">
                <p className="text-lg font-bold text-white">{formatDurationHours(taskTimeData?.sumTaskHours ?? 0)}</p>
                <p className="text-xs text-slate-400 mt-1">Project task hours</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-4 text-center">
                <p className="text-lg font-bold text-white">{formatDurationHours(taskTimeData?.averagePerMember ?? 0)}</p>
                <p className="text-xs text-slate-400 mt-1">Average per member</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-4 text-center">
                <p className="text-lg font-bold text-white">{taskTimeData?.inProgress ?? 0}</p>
                <p className="text-xs text-slate-400 mt-1">Tasks in progress</p>
              </div>
              <div className="bg-slate-800 rounded-xl p-4 text-center">
                <p className="text-lg font-bold text-white">{taskTimeData?.completedWithDuration ?? 0}</p>
                <p className="text-xs text-slate-400 mt-1">Completed with duration</p>
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><Zap className="h-4 w-4 text-violet-400" />Productivity Trend</h2>
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white"
              >
                <option value="">All (Top 5)</option>
                {productivityUserOptions.map((u: string) => (
                  <option key={u} value={u}>{productivityUserLabel(u)}</option>
                ))}
              </select>
            </div>
            <ProductivityTrendChart data={productivityTrend.data} users={productivityUsers} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2 mb-4"><Building2 className="h-4 w-4 text-violet-400" />Department Performance</h2>
            <DepartmentPerformanceChart data={deptPerfData?.departments ?? []} />
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2"><Trophy className="h-4 w-4 text-amber-400" />Employee Leaderboard</h2>
              <select
                value={leaderboardDept}
                onChange={(e) => setLeaderboardDept(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white"
              >
                <option value="">All Departments</option>
                {deptPerfData?.departments?.map((d: any) => (
                  <option key={d.id ?? d.name} value={d.id ?? ''}>{d.name}</option>
                ))}
              </select>
            </div>
            <EmployeeLeaderboardTable data={leaderboardData?.employees ?? []} />
          </div>

          {showManagerPanel && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2 mb-4"><LayoutDashboard className="h-4 w-4 text-violet-400" />Manager Dashboard</h2>
              {managerData ? (
                <ManagerDashboardPanel data={managerData} />
              ) : (
                <div className="h-[300px] bg-slate-800/50 rounded-xl animate-pulse" />
              )}
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
