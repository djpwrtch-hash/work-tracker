import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '@/lib/api';
import { statusColor, formatHoursAsDuration, formatOvertimeHours } from '@/lib/utils';
import { setFormValueAt } from '@/lib/appraisalForm';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Loader2, ArrowUp, ArrowDown, X, Trash2 } from 'lucide-react';
import Modal from '@/components/Modal';
import AppraisalWipBanner from '@/components/AppraisalWipBanner';

const WORK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const LEAVE_TYPES = ['casual', 'sick', 'proposal'] as const;

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
};

const WORK_LABELS: Record<string, string> = {
  A: 'Quality of work',
  B: 'New lead / business ideas',
  C: 'Gathering technical knowledge on your own interest to improve work quality',
  D: 'Completed in a time-bound manner as desired by your team mate',
  E: 'Leadership attitude in the work',
  F: 'Control of cost during handling the work',
  G: 'Client interaction / feedback on your work',
  H: 'Brand value / monetary benefit to the organization',
};

const COMPETENCY_LABELS = [
  'Performance on the Job',
  'Technical Knowledge',
  'Leadership Competencies',
  'Punctuality',
  'Sincerity',
  'Effectiveness in Commercial Issues Handling',
] as const;

const PROPOSAL_ITEM_DEFS = [
  { key: 'prop_report', label: 'Proposal / Report in last month' },
  { key: 'review', label: 'Review of proposal / report' },
  { key: 'field_measurement', label: 'Visit / field measurement' },
  { key: 'excel_development', label: 'Excel development and data entry' },
  { key: 'payment_followup', label: 'Payment follow-up and release of payment' },
] as const;

const LIST_LABELS = [
  'Area where you controlled cost',
  'Works released',
  'Works to release',
  'New business ideas',
  'Area where you acted as project leader',
  'Major research / study',
  'New enquiry / client created by you',
] as const;

const inputCls = 'w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-violet-500';
const smallNumCls = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white text-center';

const emptyRatings = () => Object.fromEntries(WORK_LETTERS.map((L) => [L, null])) as Record<string, number | null>;

function worksStats(ratings: any) {
  const values = WORK_LETTERS.map((L) => ratings?.[L]).filter((v): v is number => typeof v === 'number');
  const total = values.reduce((a, b) => a + b, 0);
  return { total, max: 80, percent: Math.round((total / 80) * 1000) / 10 };
}

function disp(value: any): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function formatMinutes(minutes: number | null | undefined): string {
  const m = Number(minutes) || 0;
  if (m <= 0) return '0m';
  const h = Math.floor(m / 60);
  const min = Math.round(m % 60);
  if (h === 0) return `${Math.round(m)}m`;
  if (min === 0) return `${h}h`;
  return `${h}h ${min}m`;
}

function dateLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function buildAppraisalFormValues(employee: any, form: any): any {
  const empInfo = employee?.employee ?? employee ?? {};
  const bestWorkItems: any[] = Array.isArray(employee?.performance?.bestWorks) ? employee.performance.bestWorks : [];
  const bestWorks = bestWorkItems.map((b: any) => b?.title).filter((t: any) => !!t).slice(0, 5);
  const base: any = {
    employee_data: {
      name: `${empInfo?.firstName ?? ''} ${empInfo?.lastName ?? ''}`.trim(),
      designation: empInfo?.designation ?? '',
      grade: '',
      qualification: empInfo?.qualification ?? '',
      joiningDate: empInfo?.joiningDate ? String(empInfo.joiningDate).slice(0, 10) : '',
    },
    works: {
      workRatings: bestWorks.length > 0
        ? bestWorks.map((title: string) => ({ work: title, ratings: emptyRatings() }))
        : [{ work: '', ratings: emptyRatings() }],
      restrictions: '',
      trainingSuggestions: '',
      nextWorkPlan: '',
      nextStrategy: '',
      teamMateOrder: [],
    },
    competencies: {
      items: COMPETENCY_LABELS.map((label) => ({ label, selfAppraisal: 0, officerComment: '' })),
      overall: null,
      overallComment: '',
    },
    proposal_report: { items: PROPOSAL_ITEM_DEFS.map((it) => ({ ...it, done: false, withinTime: null, timeLine: '' })) },
    lists: { entries: LIST_LABELS.map(() => ({ from: '', to: '' })) },
    punctuality: { status: '', bottomLineImprovement: '' },
    signatures: { employee: '', immediateSuperior: '' },
  };
  if (!form?.data) return base;

  // Merge stored sections over the defaults so older payloads missing newer
  // fields still render every input.
  const d = JSON.parse(JSON.stringify(form.data));
  const mergedWorks = { ...base.works, ...(d.works ?? {}) };
  // Migrate the pre-per-work shape (one shared A-H set) into rating rows.
  if ((!Array.isArray(d.works?.workRatings) || d.works.workRatings.length === 0) && d.works?.ratings && typeof d.works.ratings === 'object') {
    const titles: string[] = Array.isArray(d.works?.works) && d.works.works.length > 0 ? d.works.works : [''];
    mergedWorks.workRatings = titles.map((title: string) => ({ work: title, ratings: { ...emptyRatings(), ...d.works.ratings } }));
  }
  return {
    ...base,
    ...d,
    employee_data: (() => {
      // Keep the live profile (notably D.O.J.) when the saved section left it blank.
      const merged = { ...base.employee_data, ...(d.employee_data ?? {}) };
      for (const key of ['name', 'designation', 'qualification', 'joiningDate']) {
        if (!String(merged[key] ?? '').trim()) merged[key] = base.employee_data[key];
      }
      return merged;
    })(),
    works: mergedWorks,
    competencies: {
      ...base.competencies,
      ...(d.competencies ?? {}),
      items: (() => {
        // Drop the legacy duplicate "Overall Rating" item - it is now the single
        // overall field below the list.
        const stored = Array.isArray(d.competencies?.items) ? d.competencies.items.filter((c: any) => c?.label !== 'Overall Rating') : [];
        return stored.length > 0 ? stored : base.competencies.items;
      })(),
    },
    proposal_report: { ...base.proposal_report, ...(d.proposal_report ?? {}) },
    lists: { ...base.lists, ...(d.lists ?? {}) },
    punctuality: { ...base.punctuality, ...(d.punctuality ?? {}) },
    signatures: { ...base.signatures, ...(d.signatures ?? {}) },
  };
}

function normalizeRatings(r: any): any {
  const out: any = {};
  for (const L of WORK_LETTERS) {
    const v = r?.[L];
    out[L] = v === null || v === undefined || v === '' ? null : Number(v);
  }
  return out;
}

function buildAppraisalData(values: any): any {
  const data: any = {};
  if (values?.employee_data) data.employee_data = { ...values.employee_data };
  if (values?.works) {
    const workRatings = Array.isArray(values.works.workRatings) ? values.works.workRatings : [];
    const teamMateOrder = Array.isArray(values.works.teamMateOrder) ? values.works.teamMateOrder : [];
    data.works = {
      workRatings: workRatings
        .filter((w: any) => String(w?.work ?? '').trim().length > 0)
        .slice(0, 5)
        .map((w: any) => ({ work: String(w.work).trim(), ratings: normalizeRatings(w.ratings) })),
      restrictions: values.works.restrictions ?? '',
      trainingSuggestions: values.works.trainingSuggestions ?? '',
      nextWorkPlan: values.works.nextWorkPlan ?? '',
      nextStrategy: values.works.nextStrategy ?? '',
      teamMateOrder: teamMateOrder.filter(Boolean),
    };
  }
  if (values?.competencies) {
    const items = Array.isArray(values.competencies.items) ? values.competencies.items : [];
    data.competencies = {
      items: items.map((c: any) => ({ label: c?.label ?? '', selfAppraisal: Number(c?.selfAppraisal ?? 0), officerComment: c?.officerComment ?? '' })),
      overall: values.competencies.overall === null || values.competencies.overall === undefined || values.competencies.overall === '' ? null : Number(values.competencies.overall),
      overallComment: values.competencies.overallComment ?? '',
    };
  }
  if (values?.proposal_report) {
    const items = Array.isArray(values.proposal_report.items) ? values.proposal_report.items : [];
    data.proposal_report = {
      items: items.map((it: any) => ({
        key: it?.key,
        label: it?.label ?? '',
        done: !!it?.done,
        withinTime: it?.withinTime === true || it?.withinTime === 'yes' ? true : it?.withinTime === false || it?.withinTime === 'no' ? false : null,
        timeLine: it?.timeLine ?? '',
      })),
    };
  }
  if (values?.lists) data.lists = values.lists;
  if (values?.punctuality) data.punctuality = values.punctuality;
  if (values?.signatures) data.signatures = values.signatures;
  return data;
}

function StatusBadge({ status }: { status: any }) {
  const label = STATUS_LABELS[status] ?? (status ? String(status) : 'Draft');
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-medium border ${statusColor(typeof status === 'string' ? status : '')}`}>
      {label}
    </span>
  );
}

function SummaryTile({ label, value, valueClass = 'text-white' }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="bg-slate-800 rounded-xl p-3">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`text-lg font-bold mt-1 ${valueClass}`}>{value}</p>
    </div>
  );
}

// ---- Work plan vs work progress (plans module vs reports module) ----

function PlanCell({ planned }: { planned: any }) {
  const p = planned ?? {};
  const items = Array.isArray(p.items) ? p.items : [];
  if (!p.text && items.length === 0) return <span className="text-xs text-slate-600">No work plan</span>;
  return (
    <div className="space-y-1">
      {p.status ? <StatusBadge status={p.status} /> : null}
      {p.text ? <p className="text-white whitespace-pre-wrap">{p.text}</p> : null}
      {items.map((it: any, j: number) => (
        <p key={it?.pointNumber ?? j} className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
          <span className="font-mono text-slate-500">{it?.pointNumber ?? j}.</span>
          <span className="text-slate-300">{it?.text ?? ''}</span>
          {it?.priority ? <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold border ${statusColor(it.priority)}`}>{it.priority}</span> : null}
          {it?.estimatedHours != null ? <span className="text-slate-500">~{it.estimatedHours}h</span> : null}
        </p>
      ))}
    </div>
  );
}

function ProgressCell({ progress }: { progress: any }) {
  const p = progress ?? {};
  if (!p.reportId) return <span className="text-xs text-slate-600">No work progress</span>;
  const pct = typeof p.currentProgress === 'number' ? Math.max(0, Math.min(100, p.currentProgress)) : null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        {p.status ? <StatusBadge status={p.status} /> : null}
        {pct != null ? (
          <span className="flex items-center gap-2 min-w-0 flex-1">
            <span className="h-1.5 flex-1 max-w-[140px] rounded-full bg-slate-800 overflow-hidden">
              <span className="block h-full rounded-full bg-violet-500" style={{ width: `${pct}%` }} />
            </span>
            <span className="text-xs text-slate-300">{pct}%</span>
          </span>
        ) : null}
      </div>
      {p.workCompletedToday ? <p className="text-white whitespace-pre-wrap">{p.workCompletedToday}</p> : null}
      {p.pendingWork ? <p className="text-xs text-amber-300/90">Pending: {p.pendingWork}</p> : null}
      {p.blockers ? <p className="text-xs text-rose-400">Blockers: {p.blockers}</p> : null}
      {p.tomorrowPlan ? <p className="text-xs text-slate-400">Tomorrow: {p.tomorrowPlan}</p> : null}
    </div>
  );
}

function PlanVsProgressSection({ planVsProgress }: { planVsProgress: any }) {
  const rows = Array.isArray(planVsProgress) ? planVsProgress : [];
  const planDays = rows.filter((r: any) => r?.planned?.text || (r?.planned?.items ?? []).length > 0).length;
  const reportDays = rows.filter((r: any) => r?.progress?.reportId).length;
  const progressValues = rows.filter((r: any) => typeof r?.progress?.currentProgress === 'number').map((r: any) => r.progress.currentProgress as number);
  const avgProgress = progressValues.length > 0 ? Math.round(progressValues.reduce((a, b) => a + b, 0) / progressValues.length) : null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <SummaryTile label="Days with work plan" value={String(planDays)} />
        <SummaryTile label="Days with work progress" value={String(reportDays)} />
        <SummaryTile label="Average progress" value={avgProgress != null ? `${avgProgress}%` : '—'} />
      </div>

      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="sticky top-0">
            <tr className="text-left text-xs text-slate-500 border-b border-slate-800 bg-slate-900">
              <th className="px-4 py-2 font-medium w-28">Date</th>
              <th className="px-4 py-2 font-medium">Work Plan</th>
              <th className="px-4 py-2 font-medium">Work Progress</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row: any, i: number) => (
              <tr key={row?.date ?? i} className={`border-b border-slate-800/60 align-top ${isWeekend(row?.date) ? 'bg-slate-900/40' : ''}`}>
                <td className="px-4 py-2 text-slate-300 whitespace-nowrap">{dateLabel(row?.date)}</td>
                <td className="px-4 py-2 text-slate-300"><PlanCell planned={row?.planned} /></td>
                <td className="px-4 py-2 text-slate-300"><ProgressCell progress={row?.progress} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="md:hidden space-y-2">
        {rows.map((row: any, i: number) => (
          <div key={row?.date ?? i} className={`rounded-xl border border-slate-800 p-3 space-y-2 ${isWeekend(row?.date) ? 'bg-slate-900/40' : ''}`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">{dateLabel(row?.date)}</span>
              {isWeekend(row?.date) ? <span className="text-[10px] uppercase text-slate-500">Weekend</span> : null}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Work Plan</p>
              <PlanCell planned={row?.planned} />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Work Progress</p>
              <ProgressCell progress={row?.progress} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Attendance / leave ----

function AttendanceSummary({ attendance, todayWorkMinutes, showToday }: { attendance: any; todayWorkMinutes?: number | null; showToday: boolean }) {
  const a = attendance ?? {};
  const summary = a?.summary ?? {};
  return (
    <div className={`grid grid-cols-2 sm:grid-cols-4 ${showToday ? 'lg:grid-cols-7' : 'lg:grid-cols-6'} gap-4`}>
      <SummaryTile label="Total Working Time" value={formatHoursAsDuration(Number(a?.totalWorkingHours ?? 0))} />
      {showToday && <SummaryTile label="Today Worktime" value={formatMinutes(todayWorkMinutes ?? 0)} />}
      <SummaryTile label={showToday ? 'Standard Hours (through today)' : 'Standard Hours'} value={formatHoursAsDuration(Number(a?.standardHours ?? 0))} valueClass="text-slate-300" />
      <SummaryTile label="Overtime" value={formatOvertimeHours(Number(a?.totalOvertimeHours ?? 0))} valueClass="text-amber-400" />
      <SummaryTile label="Total Break" value={formatMinutes(Number(a?.totalPauseMinutes ?? 0))} />
      <SummaryTile label="Days Present" value={String(summary.present ?? 0)} />
      <SummaryTile label="Days Absent" value={String(summary.absent ?? 0)} valueClass="text-rose-400" />
    </div>
  );
}

function LeaveStatus({ leave }: { leave: any }) {
  const balances = leave?.balances ?? {};
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-b border-slate-800 bg-slate-900/50">
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Opening</th>
              <th className="px-4 py-2 font-medium">Claimed</th>
              <th className="px-4 py-2 font-medium">Closing</th>
            </tr>
          </thead>
          <tbody>
            {LEAVE_TYPES.map((t) => {
              const b = balances?.[t] ?? {};
              return (
                <tr key={t} className="border-b border-slate-800/60">
                  <td className="px-4 py-2 text-slate-300 capitalize">{t}</td>
                  <td className="px-4 py-2 text-slate-300">{disp(b?.total)}</td>
                  <td className="px-4 py-2 text-slate-300">{disp(b?.used)}</td>
                  <td className="px-4 py-2 text-slate-300">{disp(b?.remaining)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-slate-400">
        <span>Total Used: {disp(leave?.totalUsed)}</span>
        <span>Total Remaining: {disp(leave?.totalRemaining)}</span>
      </div>
    </div>
  );
}

// ---- Performance ----

function Performance({ performance }: { performance: any }) {
  const p = performance ?? {};
  const works = Array.isArray(p?.works) ? p.works : [];
  const ratedWorks = Array.isArray(p?.ratedWorks) ? p.ratedWorks : [];
  const bestWorks = Array.isArray(p?.bestWorks) ? p.bestWorks : [];
  const competencies = Array.isArray(p?.competencies) ? p.competencies : [];
  const teamMateOrder = Array.isArray(p?.teamMateOrder) ? p.teamMateOrder : [];
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-white mb-2">Work Ratings (average across works)</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {WORK_LETTERS.map((L) => {
            const w = works.find((x: any) => x?.letter === L);
            return (
              <div key={L} className="bg-slate-800/50 border border-slate-800 rounded-xl p-2 text-center" title={WORK_LABELS[L]}>
                <p className="text-sm font-bold text-white">{L}</p>
                <p className="text-[10px] text-slate-500 leading-tight">{WORK_LABELS[L]}</p>
                <p className="text-xs text-slate-300 mt-1">{disp(w?.rating)}</p>
              </div>
            );
          })}
        </div>
      </div>
      {ratedWorks.length > 0 ? (
        <div>
          <p className="text-sm font-semibold text-white mb-2">Works Rating Detail</p>
          <ul className="space-y-1">
            {ratedWorks.map((w: any, i: number) => (
              <li key={i} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-300">{disp(w?.work)}</span>
                <span className="text-xs text-slate-500 flex-shrink-0">{w?.total} / {w?.max} · {w?.percent}%</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <p className="text-sm font-semibold text-white mb-2">Best Works (from tasks)</p>
        {bestWorks.length === 0 ? <p className="text-sm text-slate-500">No best works</p> : (
          <ul className="space-y-1">
            {bestWorks.map((b: any, i: number) => (
              <li key={b?.title ?? i} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-300">{b?.title}</span>
                <span className="text-xs text-slate-500 flex gap-3 flex-shrink-0 flex-wrap">
                  <span>{disp(b?.status)}</span>
                  <span>Actual: {disp(b?.actualHours)}h</span>
                  <span>Est: {disp(b?.estimatedHours)}h</span>
                  <span>Completed: {b?.completed ? 'Yes' : 'No'}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="text-sm font-semibold text-white mb-2">Functional Competencies</p>
        {competencies.length === 0 ? <p className="text-sm text-slate-500">No competencies</p> : (
          <ul className="space-y-1">
            {competencies.map((c: any, i: number) => (
              <li key={c?.label ?? i} className="text-sm">
                <span className="text-slate-200">{c?.label}</span>
                <span className="text-slate-500"> — self: {c?.selfAppraisal != null ? `${c.selfAppraisal}%` : '—'}</span>
                {c?.officerComment ? <span className="text-slate-400 text-xs"> · Officer: {c.officerComment}</span> : null}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 space-y-1 text-sm text-slate-300">
          <p>Overall: {p?.overall != null ? String(p.overall) : '—'}</p>
          <p>Next Work Plan: {disp(p?.nextWorkPlan)}</p>
          <p>Next Strategy: {disp(p?.nextStrategy)}</p>
          <p>Restrictions: {disp(p?.restrictions)}</p>
          <p>Training Suggestions: {disp(p?.trainingSuggestions)}</p>
          <p>Team Mate Order: {teamMateOrder.length > 0 ? teamMateOrder.join(' → ') : '—'}</p>
        </div>
      </div>
    </div>
  );
}

function FormExtras({ formData }: { formData: any }) {
  const p = formData?.punctuality ?? null;
  const s = formData?.signatures ?? null;
  const proposalItems: any[] = Array.isArray(formData?.proposal_report?.items) ? formData.proposal_report.items : [];
  const listEntries: any[] = Array.isArray(formData?.lists?.entries) ? formData.lists.entries : [];
  const filledLists = listEntries
    .map((e: any, i: number) => ({ entry: e, index: i }))
    .filter(({ entry }) => String(entry?.from ?? '').trim() || String(entry?.to ?? '').trim());
  if (!p && !s && proposalItems.length === 0 && filledLists.length === 0) return null;
  return (
    <div className="space-y-4 text-sm">
      {proposalItems.length > 0 ? (
        <div>
          <h4 className="text-sm font-semibold text-white mb-2">Proposal / Report Checklist</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
            {proposalItems.map((it: any, i: number) => (
              <div key={it?.key ?? i} className="flex items-center gap-2 text-xs">
                <span className={it?.done ? 'text-emerald-400' : 'text-slate-600'}>{it?.done ? '✔' : '○'}</span>
                <span className={`flex-1 ${it?.done ? 'text-slate-300' : 'text-slate-500'}`}>{it?.label ?? ''}</span>
                {it?.withinTime === true ? <span className="text-emerald-400">Within time</span> : it?.withinTime === false ? <span className="text-rose-400">Late</span> : null}
                {it?.timeLine ? <span className="text-slate-500">· {it.timeLine}</span> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {filledLists.length > 0 ? (
        <div>
          <h4 className="text-sm font-semibold text-white mb-2">Last Month → Next Month</h4>
          <div className="space-y-1">
            {filledLists.map(({ entry, index }) => (
              <div key={index} className="grid grid-cols-1 sm:grid-cols-[150px_1fr_1fr] gap-1 sm:gap-2 text-xs">
                <span className="text-slate-400">{LIST_LABELS[index] ?? `Item ${index + 1}`}</span>
                <span className="text-slate-300">{disp(entry?.from)}</span>
                <span className="text-slate-300">{disp(entry?.to)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {p ? (
        <div className="flex gap-4 flex-wrap">
          <span className="text-slate-400">Punctuality Status:</span>
          <span className="text-slate-200">{disp(p.status)}</span>
          <span className="text-slate-400">Bottom Line Improvement:</span>
          <span className="text-slate-200">{disp(p.bottomLineImprovement)}</span>
        </div>
      ) : null}
      {s ? (
        <div className="flex gap-4 flex-wrap">
          <span className="text-slate-400">Signature (Employee):</span>
          <span className="text-slate-200">{disp(s.employee)}</span>
          <span className="text-slate-400">Signature (Immediate Superior):</span>
          <span className="text-slate-200">{disp(s.immediateSuperior)}</span>
        </div>
      ) : null}
    </div>
  );
}

interface ReviewModalProps {
  employeeName: string;
  form: any;
  onSubmit: (vars: { id: string; status: 'approved' | 'rejected'; reviewComment?: string; data: any }) => void;
  pending: boolean;
  onClose: () => void;
  error?: string;
}

function AppraisalReviewModal({ employeeName, form, onSubmit, pending, onClose, error }: ReviewModalProps) {
  const storedItems: any[] = Array.isArray(form?.data?.competencies?.items)
    ? form.data.competencies.items
    : COMPETENCY_LABELS.map((label) => ({ label, selfAppraisal: 0, officerComment: '' }));
  const [items, setItems] = useState(() => storedItems.map((c: any) => ({ label: c?.label ?? '', selfAppraisal: Number(c?.selfAppraisal ?? 0), officerComment: c?.officerComment ?? '' })));
  const [overallComment, setOverallComment] = useState(form?.data?.competencies?.overallComment ?? '');
  const [superior, setSuperior] = useState(form?.data?.signatures?.immediateSuperior ?? '');
  const [status, setStatus] = useState<'approved' | 'rejected'>('approved');
  const [comment, setComment] = useState('');

  const handleSubmit = () => {
    onSubmit({
      id: form.id,
      status,
      reviewComment: comment.trim() || undefined,
      data: {
        competencies: {
          items: items.map((c) => ({ label: c.label, selfAppraisal: c.selfAppraisal, officerComment: c.officerComment })),
          overall: form?.data?.competencies?.overall ?? null,
          overallComment,
        },
        signatures: { employee: form?.data?.signatures?.employee ?? '', immediateSuperior: superior },
      },
    });
  };

  return (
    <Modal open={true} onClose={onClose} title={`Review Appraisal — ${employeeName}`} maxWidth="max-w-2xl">
      <div className="space-y-4">
        {error ? (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3">{error}</div>
        ) : null}
        <p className="text-xs text-slate-500">As reporting officer you can add the functional-competency comments and your signature. The employee's self ratings are read-only.</p>
        <div className="max-h-[60vh] overflow-y-auto space-y-3 pr-1">
          <div className="hidden sm:grid grid-cols-[1fr_70px_1fr] gap-2 text-[11px] uppercase tracking-wide text-slate-500">
            <span>Competency</span><span>Self %</span><span>Reporting Officer's comment</span>
          </div>
          {items.map((c, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_70px_1fr] gap-2 sm:items-center">
              <span className="text-sm text-slate-200">{c.label}</span>
              <span className="text-xs text-slate-400">{c.selfAppraisal}%</span>
              <input className={inputCls} placeholder="Officer's comment" value={c.officerComment} onChange={(e) => setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, officerComment: e.target.value } : it))} />
            </div>
          ))}
          <Field label="Overall comment">
            <input className={inputCls} value={overallComment} onChange={(e) => setOverallComment(e.target.value)} />
          </Field>
          <Field label="Immediate Superior signature">
            <input className={inputCls} value={superior} onChange={(e) => setSuperior(e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-2">
            <select value={status} onChange={(e) => setStatus(e.target.value as 'approved' | 'rejected')} className={inputCls}>
              <option value="approved">Approve</option>
              <option value="rejected">Reject</option>
            </select>
            <input className={inputCls} placeholder={status === 'rejected' ? 'Rejection reason (required)' : 'Review comment'} value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2.5 text-sm font-medium transition">Cancel</button>
          <button type="button" onClick={handleSubmit} disabled={pending} className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2">
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}Save & Review
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Self-appraisal form ----

function SectionCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        {subtitle ? <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="block text-[11px] font-medium text-slate-400 mb-1 uppercase tracking-wide">{label}</label>
      {children}
      {hint ? <p className="text-[11px] text-slate-500 mt-1">{hint}</p> : null}
    </div>
  );
}

interface AppraisalFormModalProps {
  title: string;
  values: any;
  setValue: (path: any[], value: any) => void;
  onSubmit: () => void;
  submitting: boolean;
  onClose: () => void;
  error?: string;
}

function AppraisalFormModal({ title, values, setValue, onSubmit, submitting, onClose, error }: AppraisalFormModalProps) {
  const [newMate, setNewMate] = useState('');
  const workRatings: any[] = Array.isArray(values?.works?.workRatings) ? values.works.workRatings : [];
  const teamMateOrder: string[] = Array.isArray(values?.works?.teamMateOrder) ? values.works.teamMateOrder : [];
  const competencyItems: any[] = Array.isArray(values?.competencies?.items) ? values.competencies.items : [];
  const proposalItems: any[] = Array.isArray(values?.proposal_report?.items) ? values.proposal_report.items : [];
  const listEntries: any[] = Array.isArray(values?.lists?.entries) ? values.lists.entries : [];

  const addWork = () => {
    if (workRatings.length >= 5) return;
    setValue(['works', 'workRatings'], [...workRatings, { work: '', ratings: emptyRatings() }]);
  };
  const removeWork = (i: number) => setValue(['works', 'workRatings'], workRatings.filter((_: any, idx: number) => idx !== i));

  const addMate = () => {
    const name = newMate.trim();
    if (!name) return;
    setValue(['works', 'teamMateOrder'], [...teamMateOrder, name]);
    setNewMate('');
  };
  const moveMate = (i: number, dir: number) => {
    const j = i + dir;
    if (j < 0 || j >= teamMateOrder.length) return;
    const next = [...teamMateOrder];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setValue(['works', 'teamMateOrder'], next);
  };
  const removeMate = (i: number) => setValue(['works', 'teamMateOrder'], teamMateOrder.filter((_: string, idx: number) => idx !== i));

  return (
    <Modal open={true} onClose={onClose} title={title} maxWidth="max-w-3xl">
      <div className="space-y-4">
        {error ? (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3 flex items-center justify-between gap-2">
            <span>{error}</span>
          </div>
        ) : null}
        <div className="max-h-[65vh] overflow-y-auto space-y-4 pr-1">
          <SectionCard title="Employee Data" subtitle="To be submitted on the 1st day of each month.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Name">
                <input className={inputCls} value={values?.employee_data?.name ?? ''} onChange={(e) => setValue(['employee_data', 'name'], e.target.value)} />
              </Field>
              <Field label="Designation">
                <input className={inputCls} value={values?.employee_data?.designation ?? ''} onChange={(e) => setValue(['employee_data', 'designation'], e.target.value)} />
              </Field>
              <Field label="Grade w.e.f.">
                <input className={inputCls} value={values?.employee_data?.grade ?? ''} onChange={(e) => setValue(['employee_data', 'grade'], e.target.value)} />
              </Field>
              <Field label="Qualification">
                <input className={inputCls} value={values?.employee_data?.qualification ?? ''} onChange={(e) => setValue(['employee_data', 'qualification'], e.target.value)} />
              </Field>
              <Field label="D.O.J. (Date of Joining)">
                <input type="date" className={inputCls} value={values?.employee_data?.joiningDate ?? ''} onChange={(e) => setValue(['employee_data', 'joiningDate'], e.target.value)} />
              </Field>
            </div>
          </SectionCard>

          <SectionCard title="Self Appraisal — Works Rating" subtitle="List the works (best 2-5) handled during the period and rate each from 1 (low) to 10 (high) for A to H.">
            <div className="space-y-3">
              {workRatings.map((entry: any, i: number) => {
                const stats = worksStats(entry?.ratings);
                return (
                  <div key={i} className="rounded-xl border border-slate-800 p-3 space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-400 w-14 flex-shrink-0">Work {i + 1}</span>
                      <input className={inputCls} placeholder="Work name (suggested from your tasks this month)" value={entry?.work ?? ''} onChange={(e) => setValue(['works', 'workRatings', i, 'work'], e.target.value)} />
                      <button type="button" onClick={() => removeWork(i)} className="text-slate-500 hover:text-rose-400 p-1 flex-shrink-0" title="Remove work"><Trash2 className="h-4 w-4" /></button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                      {WORK_LETTERS.map((L) => (
                        <div key={L} title={WORK_LABELS[L]}>
                          <label className="block text-[10px] text-slate-500 truncate">{L}. {WORK_LABELS[L]}</label>
                          <input type="number" step={1} min={1} max={10} placeholder="—" value={entry?.ratings?.[L] ?? ''} onChange={(e) => setValue(['works', 'workRatings', i, 'ratings', L], e.target.value === '' ? null : Math.max(1, Math.min(10, Math.round(Number(e.target.value)))))} className={smallNumCls} />
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400">Total: <span className="text-white font-semibold">{stats.total}</span> / {stats.max} · <span className="text-white font-semibold">{stats.percent}%</span></p>
                  </div>
                );
              })}
              <button type="button" onClick={addWork} disabled={workRatings.length >= 5} className="flex items-center gap-1.5 text-xs font-medium text-violet-400 hover:text-violet-300 disabled:opacity-40 disabled:cursor-not-allowed"><Plus className="h-3.5 w-3.5" />Add work ({workRatings.length}/5)</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Factors restricting performance">
                <textarea rows={2} className={inputCls} value={values?.works?.restrictions ?? ''} onChange={(e) => setValue(['works', 'restrictions'], e.target.value)} />
              </Field>
              <Field label="Training / guidance / input suggestions">
                <textarea rows={2} className={inputCls} value={values?.works?.trainingSuggestions ?? ''} onChange={(e) => setValue(['works', 'trainingSuggestions'], e.target.value)} />
              </Field>
              <Field label="Your work plan for the next month">
                <textarea rows={2} className={inputCls} value={values?.works?.nextWorkPlan ?? ''} onChange={(e) => setValue(['works', 'nextWorkPlan'], e.target.value)} />
              </Field>
              <Field label="Strategy for the next two months (business growth)">
                <textarea rows={2} className={inputCls} value={values?.works?.nextStrategy ?? ''} onChange={(e) => setValue(['works', 'nextStrategy'], e.target.value)} />
              </Field>
            </div>
          </SectionCard>

          <SectionCard title="Functional Competencies" subtitle="Self-appraisal percentage per competency; the Reporting Officer adds the comments.">
            <div className="hidden sm:grid grid-cols-[1fr_90px_1fr] gap-2 text-[11px] uppercase tracking-wide text-slate-500">
              <span>Competency</span><span>Self %</span><span>Reporting Officer's comment</span>
            </div>
            {(competencyItems).map((c: any, i: number) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_90px_1fr] gap-2 sm:items-center">
                <span className="text-sm text-slate-200">{c?.label}</span>
                <input type="number" min={0} max={100} className={smallNumCls} value={c?.selfAppraisal ?? ''} onChange={(e) => setValue(['competencies', 'items', i, 'selfAppraisal'], e.target.value === '' ? 0 : Number(e.target.value))} />
                <span className="text-sm text-slate-400 italic py-2">{c?.officerComment || 'Added by the Reporting Officer'}</span>
              </div>
            ))}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_90px_1fr] gap-2 sm:items-center">
              <span className="text-sm text-slate-200">Overall Rating</span>
              <input type="number" min={0} max={100} className={smallNumCls} value={values?.competencies?.overall ?? ''} onChange={(e) => setValue(['competencies', 'overall'], e.target.value === '' ? null : Number(e.target.value))} />
              <span className="text-sm text-slate-400 italic py-2">{values?.competencies?.overallComment || 'Added by the Reporting Officer'}</span>
            </div>
          </SectionCard>

          <SectionCard title="Proposal / Report Checklist" subtitle="Mark what was done and whether it was within the time line.">
            {proposalItems.map((it: any, i: number) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[auto_1fr_120px_140px] gap-2 sm:items-center">
                <input type="checkbox" checked={!!it?.done} onChange={(e) => setValue(['proposal_report', 'items', i, 'done'], e.target.checked)} className="h-4 w-4 accent-violet-600" />
                <span className="text-sm text-slate-300">{it?.label ?? ''}</span>
                <select value={it?.withinTime === true ? 'yes' : it?.withinTime === false ? 'no' : ''} onChange={(e) => setValue(['proposal_report', 'items', i, 'withinTime'], e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-white">
                  <option value="">Within time?</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
                <input className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-white" placeholder="Time line" value={it?.timeLine ?? ''} onChange={(e) => setValue(['proposal_report', 'items', i, 'timeLine'], e.target.value)} />
              </div>
            ))}
          </SectionCard>

          <SectionCard title="Last Month → Next Month" subtitle="Left column: what happened in the last month. Right column: what you will do in the next month.">
            <div className="hidden sm:grid grid-cols-[150px_1fr_1fr] gap-2 text-[11px] uppercase tracking-wide text-slate-500">
              <span /><span>In last month</span><span>For the next month</span>
            </div>
            {listEntries.map((e: any, i: number) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[150px_1fr_1fr] gap-2 sm:items-center">
                <span className="text-xs text-slate-400">{LIST_LABELS[i] ?? `Item ${i + 1}`}</span>
                <input className={inputCls} value={e?.from ?? ''} onChange={(ev) => setValue(['lists', 'entries', i, 'from'], ev.target.value)} />
                <input className={inputCls} value={e?.to ?? ''} onChange={(ev) => setValue(['lists', 'entries', i, 'to'], ev.target.value)} />
              </div>
            ))}
          </SectionCard>

          <SectionCard title="Punctuality & Team">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Status of punctuality">
                <select value={values?.punctuality?.status ?? ''} onChange={(e) => setValue(['punctuality', 'status'], e.target.value)} className={inputCls}>
                  <option value="">Select…</option>
                  <option value="on_time">On time</option>
                  <option value="late">Late</option>
                  <option value="absent">Absent</option>
                </select>
              </Field>
              <Field label="How the bottom line's performance can be improved">
                <input className={inputCls} value={values?.punctuality?.bottomLineImprovement ?? ''} onChange={(e) => setValue(['punctuality', 'bottomLineImprovement'], e.target.value)} />
              </Field>
            </div>
            <Field label="Team mates in order of performance" hint="Position 1 is the best performer.">
              <div className="flex gap-2">
                <input className={inputCls} placeholder="Team mate name" value={newMate} onChange={(e) => setNewMate(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMate(); } }} />
                <button type="button" onClick={addMate} className="rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 text-xs font-medium">Add</button>
              </div>
            </Field>
            {teamMateOrder.length > 0 ? (
              <ol className="space-y-1">
                {teamMateOrder.map((m, i) => (
                  <li key={`${m}-${i}`} className="flex items-center gap-2 text-sm text-slate-300">
                    <span className="w-5 text-slate-500">{i + 1}.</span>
                    <span className="flex-1">{m}</span>
                    <button type="button" disabled={i === 0} onClick={() => moveMate(i, -1)} className="text-slate-500 hover:text-white disabled:opacity-30 p-1"><ArrowUp className="h-3.5 w-3.5" /></button>
                    <button type="button" disabled={i === teamMateOrder.length - 1} onClick={() => moveMate(i, 1)} className="text-slate-500 hover:text-white disabled:opacity-30 p-1"><ArrowDown className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => removeMate(i)} className="text-slate-500 hover:text-rose-400 p-1"><X className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ol>
            ) : null}
          </SectionCard>

          <SectionCard title="Signatures" subtitle="You sign as the employee; the Immediate Superior signature is added by the Reporting Officer during review.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Employee">
                <input className={inputCls} value={values?.signatures?.employee ?? ''} onChange={(e) => setValue(['signatures', 'employee'], e.target.value)} />
              </Field>
              <Field label="Immediate Superior">
                <span className={`${inputCls} block text-slate-400 italic`}>{values?.signatures?.immediateSuperior || 'Added by the Reporting Officer'}</span>
              </Field>
            </div>
          </SectionCard>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button type="button" onClick={onClose} className="rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2.5 text-sm font-medium transition">Cancel</button>
          <button type="button" onClick={onSubmit} disabled={submitting} className="rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}Save Appraisal
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface AppraisalFormTarget {
  employee: any;
  form: any | null;
}

export default function AppraisalsPage() {
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const isDirectorOrHr = user?.accessLevel === 'director' || user?.accessLevel === 'hr';
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [selectedEmployee, setSelectedEmployee] = useState('');
  const [formTarget, setFormTarget] = useState<AppraisalFormTarget | null>(null);
  const [formValues, setFormValues] = useState<any>(null);
  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [error, setError] = useState('');

  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;

  // Employees can only see themselves; admins/HR pick an employee first and see
  // nothing until one is selected.
  const effectiveEmployee = isDirectorOrHr ? selectedEmployee : (user?.id ?? '');

  const { data: usersData } = useQuery({
    queryKey: ['usersList', 'all'],
    queryFn: async () => {
      // Walk every page so the dropdown is not capped at the first 100 users.
      const users: any[] = [];
      for (let page = 1; ; page++) {
        const res = await api.get('/users', { params: { limit: 100, page } });
        const batch = Array.isArray(res.data?.users) ? res.data.users : [];
        users.push(...batch);
        const total = Number(res.data?.total ?? users.length);
        if (batch.length === 0 || users.length >= total) break;
      }
      return { users };
    },
    retry: false,
    enabled: isDirectorOrHr && !loading && !!user,
  });
  const employeeOptions: any[] = Array.isArray(usersData?.users) ? usersData.users : [];

  const { data: summary, isLoading, isError } = useQuery({
    queryKey: ['appraisals', year, month, effectiveEmployee],
    queryFn: async () => (await api.get('/appraisals/summary', { params: { year, month, userId: effectiveEmployee } })).data,
    enabled: !loading && !!user && !!effectiveEmployee,
  });

  const employees: any[] = Array.isArray((summary as any)?.employees) ? (summary as any).employees : [];

  const saveAppraisal = useMutation({
    mutationFn: async (vars: { form: any | null; values: any; userId?: string }) => {
      if (vars.form) {
        return (await api.patch(`/appraisals/${vars.form.id}`, { data: vars.values })).data;
      }
      return (await api.post('/appraisals', { year, month, userId: vars.userId, data: vars.values })).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appraisals'] });
      setFormTarget(null);
      setFormValues(null);
    },
    onError: (e) => setError(getApiError(e, 'Failed to save appraisal')),
  });

  const submitAppraisal = useMutation({
    mutationFn: async (id: string) => (await api.post(`/appraisals/${id}/submit`)).data,
    onSettled: () => qc.invalidateQueries({ queryKey: ['appraisals'] }),
    onError: (e) => setError(getApiError(e, 'Submit failed')),
  });

  const reviewAppraisal = useMutation({
    mutationFn: async (vars: { id: string; status: 'approved' | 'rejected'; reviewComment?: string; data: any }) => {
      await api.patch(`/appraisals/${vars.id}`, { data: vars.data });
      return (await api.post(`/appraisals/${vars.id}/review`, { status: vars.status, reviewComment: vars.reviewComment })).data;
    },
    onSuccess: () => { setReviewTarget(null); qc.invalidateQueries({ queryKey: ['appraisals'] }); },
    onError: (e) => setError(getApiError(e, 'Review failed')),
  });

  const openFormFor = (employee: any, form: any | null = null) => {
    setError('');
    setFormTarget({ employee, form });
    setFormValues(buildAppraisalFormValues(employee, form));
  };

  const handleNewAppraisal = () => {
    if (!effectiveEmployee) return;
    const emp = employees.find((e: any) => (e?.userId ?? e?.employee?.id) === effectiveEmployee) ?? employees[0] ?? null;
    if (emp) {
      openFormFor(emp, emp.form ?? null);
      return;
    }
    // Summary not loaded yet: build the target from the dropdown option so the
    // form is always filed against the selected employee, never the viewer.
    const option = employeeOptions.find((u: any) => u.id === effectiveEmployee);
    if (option) {
      openFormFor({
        userId: option.id,
        employee: {
          id: option.id,
          firstName: option.firstName,
          lastName: option.lastName,
          designation: option.designation ?? '',
          qualification: option.qualification ?? '',
          joiningDate: option.joiningDate ?? null,
        },
        performance: {},
      });
      return;
    }
    if (user && effectiveEmployee === user.id) {
      openFormFor({
        employee: { id: user.id, firstName: user.firstName, lastName: user.lastName, designation: user.designation ?? '', qualification: (user as any).qualification ?? '', joiningDate: (user as any).joiningDate ?? null },
        performance: {},
      });
    }
  };

  const handleFormSubmit = () => {
    if (!formTarget || !formValues) return;
    const target = formTarget.employee;
    const targetUserId = target?.userId ?? target?.employee?.id ?? target?.id;
    saveAppraisal.mutate({ form: formTarget.form, values: buildAppraisalData(formValues), userId: targetUserId });
  };

  const setFormValue = (path: any[], value: any) => {
    setFormValues((prev: any) => setFormValueAt(prev, path, value));
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 animate-fade-in">
        <AppraisalWipBanner />
        {isError && (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3">
            Failed to load appraisals. Refresh to try again.
          </div>
        )}
        {error && (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3 flex items-center justify-between">
            <span>{error}</span>
            <button onClick={() => setError('')} className="text-rose-400 hover:text-rose-300 text-xs">Dismiss</button>
          </div>
        )}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Appraisal</h1>
            <p className="text-sm text-slate-500">Self Appraisal - to be submitted on the 1st day of each month</p>
          </div>
          <button onClick={handleNewAppraisal} disabled={!effectiveEmployee} className="flex items-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50"><Plus className="h-4 w-4" />New Appraisal</button>
        </div>
        <div className="flex gap-3 flex-wrap">
          {isDirectorOrHr && (
            <div>
              <label className="block text-sm text-slate-400 mb-1">Employee</label>
              <select value={selectedEmployee} onChange={(e) => setSelectedEmployee(e.target.value)} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white min-w-[200px]">
                <option value="">Select an employee</option>
                {employeeOptions.map((emp: any) => <option key={emp.id} value={emp.id}>{emp.firstName} {emp.lastName}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="block text-sm text-slate-400 mb-1">Year</label>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white">
              {Array.from(new Set([...Array.from({ length: 5 }, (_, i) => now.getFullYear() - 2 + i), year])).sort().map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-1">Month</label>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        </div>
        {!effectiveEmployee ? (
          <p className="text-center text-slate-500 py-8">Select an employee to view the appraisal</p>
        ) : isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
        ) : (
          <div className="space-y-4">
            {employees.map((emp: any) => {
              const empInfo = emp?.employee ?? {};
              const form = emp?.form ?? null;
              const formData = form?.data ?? null;
              const grade = formData?.employee_data?.grade || '—';
              const name = `${empInfo?.firstName ?? ''} ${empInfo?.lastName ?? ''}`.trim() || 'Unnamed';
              return (
                <div key={emp?.userId ?? emp?.id ?? name} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <h3 className="text-base font-semibold text-white">{name}</h3>
                        {form ? <StatusBadge status={form.status} /> : null}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-400 flex-wrap">
                        <span>{empInfo?.designation || '—'}</span>
                        <span>Grade: {grade}</span>
                        <span>D.O.J.: {formData?.employee_data?.joiningDate || empInfo?.joiningDate || '—'}</span>
                        {form?.reviewComment ? <span className="text-rose-400">Review: {form.reviewComment}</span> : null}
                      </div>
                    </div>
                    <div className="flex gap-2 flex-shrink-0 flex-wrap">
                      {!form || form.status === 'draft' || form.status === 'rejected' ? (
                        <button onClick={() => openFormFor(emp, form)} className="rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 text-xs font-medium transition">{form ? 'Edit Appraisal' : 'New Appraisal'}</button>
                      ) : null}
                      {form?.status === 'draft' || form?.status === 'rejected' ? (
                        <button onClick={() => submitAppraisal.mutate(form.id)} disabled={submitAppraisal.isPending} className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 flex items-center gap-1">{submitAppraisal.isPending && <Loader2 className="h-3 w-3 animate-spin" />}Submit</button>
                      ) : null}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
                      <h4 className="text-sm font-semibold text-white">Work Plan vs Progress</h4>
                      <div className="flex gap-3 text-xs">
                        <Link to="/plans" className="text-violet-400 hover:text-violet-300">Work Plans →</Link>
                        <Link to="/reports" className="text-violet-400 hover:text-violet-300">Work Progress →</Link>
                      </div>
                    </div>
                    <PlanVsProgressSection planVsProgress={emp?.planVsProgress} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Attendance Summary</h4>
                    <AttendanceSummary attendance={emp?.attendance} todayWorkMinutes={emp?.todayWorkMinutes} showToday={isCurrentMonth} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Leave Status</h4>
                    <LeaveStatus leave={emp?.leave} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Performance</h4>
                    <Performance performance={emp?.performance} />
                  </div>
                  {formData ? <FormExtras formData={formData} /> : null}
                  {isDirectorOrHr && form?.status === 'submitted' ? (
                    form.userId === user?.id ? (
                      <p className="text-xs text-slate-500 italic">Awaiting another reviewer.</p>
                    ) : (
                      <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-3 flex items-center justify-between gap-3 flex-wrap">
                        <p className="text-sm font-semibold text-white">Ready for your review</p>
                        <button onClick={() => { setError(''); setReviewTarget(emp); }} className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-medium transition">Review Appraisal</button>
                      </div>
                    )
                  ) : null}
                </div>
              );
            })}
            {employees.length === 0 && <p className="text-center text-slate-500 py-8">No appraisals for this period</p>}
          </div>
        )}
        {formTarget && (
          <AppraisalFormModal
            title={`Self Appraisal${formTarget?.employee?.employee ? ` — ${formTarget.employee.employee.firstName ?? ''} ${formTarget.employee.employee.lastName ?? ''}`.trim() : ''} · ${month}/${year}`}
            values={formValues}
            setValue={setFormValue}
            onSubmit={handleFormSubmit}
            submitting={saveAppraisal.isPending}
            onClose={() => { setFormTarget(null); setFormValues(null); setError(''); }}
            error={error}
          />
        )}
        {reviewTarget ? (
          <AppraisalReviewModal
            employeeName={`${reviewTarget?.employee?.firstName ?? ''} ${reviewTarget?.employee?.lastName ?? ''}`.trim()}
            form={reviewTarget?.form}
            onSubmit={(vars) => reviewAppraisal.mutate(vars)}
            pending={reviewAppraisal.isPending}
            onClose={() => { setReviewTarget(null); setError(''); }}
            error={error}
          />
        ) : null}
      </div>
    </DashboardLayout>
  );
}
