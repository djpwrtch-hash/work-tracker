import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '@/lib/api';
import { statusColor } from '@/lib/utils';
import { useState } from 'react';
import { Plus, Loader2 } from 'lucide-react';
import Modal from '@/components/Modal';

const WORK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const LEAVE_TYPES = ['casual', 'sick', 'proposal'] as const;
const LEAVE_BUCKETS = ['opening', 'claimed', 'closing'] as const;
const ATT_KEYS = ['present', 'absent', 'late', 'on_break', 'work_end', 'leave', 'half_day', 'remote', 'holiday'] as const;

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
  'Overall Rating',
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

function disp(value: any): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function setFormValueAt(prev: any, path: any[], value: any): any {
  const next = prev ? JSON.parse(JSON.stringify(prev)) : {};
  let cur: any = next;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (cur[key] === null || typeof cur[key] !== 'object' || Array.isArray(cur[key])) cur[key] = {};
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
  return next;
}

function buildAppraisalFormValues(employee: any, form: any): any {
  if (form?.data) {
    return JSON.parse(JSON.stringify(form.data));
  }
  const empInfo = employee?.employee ?? employee ?? {};
  return {
    employee_data: {
      name: `${empInfo?.firstName ?? ''} ${empInfo?.lastName ?? ''}`.trim(),
      designation: empInfo?.designation ?? '',
      grade: '',
      qualification: empInfo?.qualification ?? '',
    },
    works: {
      ratings: Object.fromEntries(WORK_LETTERS.map((L) => [L, null])),
      works: ((employee?.performance?.bestWorks ?? []) as any[]).map((b: any) => b?.title).filter((t: any) => !!t).slice(0, 5),
      restrictions: '',
      trainingSuggestions: '',
      nextWorkPlan: '',
      nextStrategy: '',
    },
    competencies: {
      items: COMPETENCY_LABELS.map((label) => ({ label, selfAppraisal: 0, officerComment: '' })),
      overall: null,
      overallComment: '',
    },
    leave_status: {
      opening: { casual: 0, sick: 0, proposal: 0 },
      claimed: { casual: 0, sick: 0, proposal: 0 },
      closing: { casual: 0, sick: 0, proposal: 0 },
    },
    proposal_report: { items: PROPOSAL_ITEM_DEFS.map((it) => ({ ...it, done: false, withinTime: null })) },
    lists: { entries: LIST_LABELS.map(() => ({ from: '', to: '' })) },
    punctuality: { status: '', bottomLineImprovement: '' },
    signatures: { employee: '', immediateSuperior: '' },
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

function normalizeLeaveStatus(ls: any): any {
  const out: any = {};
  for (const b of LEAVE_BUCKETS) {
    out[b] = {};
    for (const t of LEAVE_TYPES) {
      const v = ls?.[b]?.[t];
      out[b][t] = v === null || v === undefined || v === '' ? 0 : Number(v);
    }
  }
  return out;
}

function buildAppraisalData(values: any): any {
  const data: any = {};
  if (values?.employee_data) data.employee_data = values.employee_data;
  if (values?.works) data.works = { ...values.works, works: (values.works.works ?? []).slice(0, 5), ratings: normalizeRatings(values.works.ratings) };
  if (values?.competencies) {
    data.competencies = {
      items: (values.competencies.items ?? []).map((c: any) => ({ label: c?.label ?? '', selfAppraisal: Number(c?.selfAppraisal ?? 0), officerComment: c?.officerComment ?? '' })),
      overall: values.competencies.overall === null || values.competencies.overall === undefined || values.competencies.overall === '' ? null : Number(values.competencies.overall),
      overallComment: values.competencies.overallComment ?? '',
    };
  }
  if (values?.leave_status) data.leave_status = normalizeLeaveStatus(values.leave_status);
  if (values?.proposal_report) {
    data.proposal_report = {
      items: (values.proposal_report.items ?? []).map((it: any) => ({
        key: it?.key,
        label: it?.label ?? '',
        done: !!it?.done,
        withinTime: it?.withinTime === true || it?.withinTime === 'yes' ? true : it?.withinTime === false || it?.withinTime === 'no' ? false : null,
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

function PlanProgressCell({ progress }: { progress: any }) {
  const p = progress ?? {};
  const parts: string[] = [];
  if (p.actualHours != null) parts.push(`Actual: ${disp(p.actualHours)}h`);
  if (p.overtimeHours != null) parts.push(`Overtime: ${disp(p.overtimeHours)}h`);
  if (p.extraWorkHours != null) parts.push(`Extra work: ${disp(p.extraWorkHours)}h`);
  if (p.checkIns != null) parts.push(`Check-ins: ${disp(p.checkIns)}`);
  if (p.checkOuts != null) parts.push(`Check-outs: ${disp(p.checkOuts)}`);
  if (p.pauseMinutes != null) parts.push(`Pause: ${disp(p.pauseMinutes)} min`);
  if (parts.length === 0) return <span className="text-slate-500">—</span>;
  return <span className="text-slate-400">{parts.join(' · ')}</span>;
}

function PlanVsProgressTable({ planVsProgress }: { planVsProgress: any }) {
  const rows = Array.isArray(planVsProgress) ? planVsProgress : [];
  if (rows.length === 0) return <p className="text-sm text-slate-500">No work plan vs progress data</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500 border-b border-slate-800 bg-slate-900/50">
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 font-medium">Work Plan</th>
            <th className="px-4 py-2 font-medium">Work Progress</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row: any, i: number) => {
            const planned = row?.planned ?? {};
            const items = Array.isArray(planned?.items) ? planned.items : [];
            return (
              <tr key={row?.date ?? i} className="border-b border-slate-800/60">
                <td className="px-4 py-2 text-slate-300 whitespace-nowrap">{row?.date}</td>
                <td className="px-4 py-2 text-slate-300">
                  {planned?.text ? <p className="text-white">{planned.text}</p> : null}
                  {items.map((it: any, j: number) => (
                    <p key={it?.pointNumber ?? j} className="text-xs text-slate-400">
                      {`${it?.pointNumber ?? j}. ${it?.text ?? ''}`}
                      {it?.estimatedHours != null ? ` (~${it.estimatedHours}h)` : ''}
                    </p>
                  ))}
                </td>
                <td className="px-4 py-2 text-slate-300"><PlanProgressCell progress={row?.progress} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AttendanceSummary({ attendance }: { attendance: any }) {
  const a = attendance ?? {};
  const summary = a?.summary ?? {};
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {ATT_KEYS.map((k) => (
          <div key={k} className="bg-slate-800/50 border border-slate-800 rounded-xl p-2 text-center">
            <p className="text-[10px] text-slate-500 uppercase">{k.replace(/_/g, ' ')}</p>
            <p className="text-sm font-semibold text-white">{disp(summary[k] ?? 0)}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-slate-400">
        <span>Total Working Hours: {disp(a?.totalWorkingHours)}</span>
        <span>Total Overtime Hours: {disp(a?.totalOvertimeHours)}</span>
        <span>Regular Hours: {disp(a?.regularHours)}</span>
        <span>Total Pause Minutes: {disp(a?.totalPauseMinutes)}</span>
        <span>Total Extra Work Hours: {disp(a?.totalExtraWorkHours)}</span>
      </div>
    </div>
  );
}

function LeaveStatus({ leave, formData }: { leave: any; formData: any }) {
  const l = leave ?? {};
  const ls = formData?.leave_status ?? null;
  return (
    <div className="space-y-3">
      {ls ? (
        <div>
          <p className="text-sm font-semibold text-white mb-2">Leave Status</p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-800 bg-slate-900/50">
                  <th className="px-4 py-2 font-medium">Type</th>
                  {LEAVE_BUCKETS.map((b) => (
                    <th key={b} className="px-4 py-2 font-medium capitalize">{b[0].toUpperCase() + b.slice(1)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {LEAVE_TYPES.map((t) => (
                  <tr key={t} className="border-b border-slate-800/60">
                    <td className="px-4 py-2 text-slate-300 capitalize">{t}</td>
                    {LEAVE_BUCKETS.map((b) => (
                      <td key={b} className="px-4 py-2 text-slate-300">{disp(ls?.[b]?.[t])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-b border-slate-800 bg-slate-900/50">
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Total</th>
              <th className="px-4 py-2 font-medium">Used</th>
              <th className="px-4 py-2 font-medium">Remaining</th>
            </tr>
          </thead>
          <tbody>
            {LEAVE_TYPES.map((t) => {
              const b = l?.balances?.[t] ?? {};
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
        <span>Total Used: {disp(l?.totalUsed)}</span>
        <span>Total Remaining: {disp(l?.totalRemaining)}</span>
      </div>
    </div>
  );
}

function Performance({ performance }: { performance: any }) {
  const p = performance ?? {};
  const works = Array.isArray(p?.works) ? p.works : [];
  const bestWorks = Array.isArray(p?.bestWorks) ? p.bestWorks : [];
  const competencies = Array.isArray(p?.competencies) ? p.competencies : [];
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-white mb-2">Work Ratings</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {WORK_LETTERS.map((L) => {
            const w = works.find((x: any) => x?.letter === L);
            return (
              <div key={L} className="bg-slate-800/50 border border-slate-800 rounded-xl p-2 text-center">
                <p className="text-sm font-bold text-white">{L}</p>
                <p className="text-[10px] text-slate-500">{WORK_LABELS[L]}</p>
                <p className="text-xs text-slate-300 mt-1">{disp(w?.rating)}</p>
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <p className="text-sm font-semibold text-white mb-2">Best Works</p>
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
                {c?.officerComment ? <span className="text-slate-400 text-xs"> {c.officerComment}</span> : null}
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
        </div>
      </div>
    </div>
  );
}

function FormExtras({ formData }: { formData: any }) {
  const p = formData?.punctuality ?? null;
  const s = formData?.signatures ?? null;
  if (!p && !s) return null;
  return (
    <div className="space-y-2 text-sm">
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

function AppraisalReviewControls({ form, onReview, pending }: { form: any; onReview: (vars: { id: string; status: 'approved' | 'rejected'; reviewComment?: string }) => void; pending: boolean }) {
  const [status, setStatus] = useState<'approved' | 'rejected'>('approved');
  const [comment, setComment] = useState('');
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <select value={status} onChange={(e) => setStatus(e.target.value as 'approved' | 'rejected')} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white">
        <option value="approved">Approve</option>
        <option value="rejected">Reject</option>
      </select>
      <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Review comment" className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white" />
      <button onClick={() => onReview({ id: form.id, status, reviewComment: comment.trim() || undefined })} disabled={pending} className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-medium transition disabled:opacity-50">Review</button>
    </div>
  );
}

interface AppraisalFormModalProps {
  values: any;
  setValue: (path: any[], value: any) => void;
  onSubmit: () => void;
  submitting: boolean;
  onClose: () => void;
}

function AppraisalFormModal({ values, setValue, onSubmit, submitting, onClose }: AppraisalFormModalProps) {
  return (
    <Modal open={true} onClose={onClose} title="New Appraisal" maxWidth="max-w-2xl">
      <div className="space-y-5">
        <div>
          <label className="block text-sm text-slate-300 mb-1">Employee Data</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-300 mb-1">Name</label>
              <input value={values?.employee_data?.name ?? ''} onChange={(e) => setValue(['employee_data', 'name'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
            </div>
            <div>
              <label className="block text-sm text-slate-300 mb-1">Designation</label>
              <input value={values?.employee_data?.designation ?? ''} onChange={(e) => setValue(['employee_data', 'designation'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
            </div>
            <div>
              <label className="block text-sm text-slate-300 mb-1">Grade</label>
              <input value={values?.employee_data?.grade ?? ''} onChange={(e) => setValue(['employee_data', 'grade'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
            </div>
            <div>
              <label className="block text-sm text-slate-300 mb-1">Qualification</label>
              <input value={values?.employee_data?.qualification ?? ''} onChange={(e) => setValue(['employee_data', 'qualification'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
            </div>
          </div>
        </div>
        <div>
          <label className="block text-sm text-slate-300 mb-1">Works (one per line)</label>
          <textarea rows={4} value={Array.isArray(values?.works?.works) ? values.works.works.join('\n') : ''} onChange={(e) => setValue(['works', 'works'], e.target.value.split(/\r?\n/).map((s: string) => s.trim()).filter((s: string) => s !== ''))} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white font-mono" />
          <div className="grid grid-cols-4 gap-2 mt-2">
            {WORK_LETTERS.map((L) => (
              <div key={L} className="flex items-center gap-2">
                <span className="text-sm text-slate-300 w-8">{L}</span>
                <input type="number" min={1} max={10} placeholder="—" value={values?.works?.ratings?.[L] ?? ''} onChange={(e) => setValue(['works', 'ratings', L], e.target.value === '' ? null : Number(e.target.value))} className="w-16 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm text-slate-300 mb-1">Restrictions</label>
            <input value={values?.works?.restrictions ?? ''} onChange={(e) => setValue(['works', 'restrictions'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Training Suggestions</label>
            <input value={values?.works?.trainingSuggestions ?? ''} onChange={(e) => setValue(['works', 'trainingSuggestions'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Next Work Plan</label>
            <input value={values?.works?.nextWorkPlan ?? ''} onChange={(e) => setValue(['works', 'nextWorkPlan'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Next Strategy</label>
            <input value={values?.works?.nextStrategy ?? ''} onChange={(e) => setValue(['works', 'nextStrategy'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
        </div>
        <div>
          <label className="block text-sm text-slate-300 mb-1">Functional Competencies</label>
          <div className="space-y-2">
            {(values?.competencies?.items ?? []).map((c: any, i: number) => (
              <div key={i} className="flex items-center gap-2">
                <input value={c?.label ?? ''} onChange={(e) => setValue(['competencies', 'items', i, 'label'], e.target.value)} className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
                <input type="number" min={0} max={100} value={c?.selfAppraisal ?? ''} onChange={(e) => setValue(['competencies', 'items', i, 'selfAppraisal'], e.target.value === '' ? null : Number(e.target.value))} className="w-20 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white" />
                <input value={c?.officerComment ?? ''} onChange={(e) => setValue(['competencies', 'items', i, 'officerComment'], e.target.value)} className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-sm text-slate-300">Overall:</span>
            <input type="number" min={0} max={100} value={values?.competencies?.overall ?? ''} onChange={(e) => setValue(['competencies', 'overall'], e.target.value === '' ? null : Number(e.target.value))} className="w-20 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white" />
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Overall Comment</label>
            <textarea rows={2} value={values?.competencies?.overallComment ?? ''} onChange={(e) => setValue(['competencies', 'overallComment'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
        </div>
        {LEAVE_BUCKETS.map((bucket) => (
          <div key={bucket}>
            <p className="block text-sm text-slate-300 mb-1">{bucket.charAt(0).toUpperCase() + bucket.slice(1)}</p>
            <div className="grid grid-cols-3 gap-2">
              {LEAVE_TYPES.map((t) => (
                <div key={t}>
                  <label className="block text-xs text-slate-500 mb-1">{t}</label>
                  <input type="number" value={values?.leave_status?.[bucket]?.[t] ?? ''} onChange={(e) => setValue(['leave_status', bucket, t], e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-white" />
                </div>
              ))}
            </div>
          </div>
        ))}
        {(values?.proposal_report?.items ?? []).map((it: any, i: number) => (
          <div key={i} className="flex items-center gap-2">
            <input type="checkbox" checked={!!it?.done} onChange={(e) => setValue(['proposal_report', 'items', i, 'done'], e.target.checked)} className="h-4 w-4 accent-violet-600" />
            <span className="text-sm text-slate-300 flex-1">{it?.label ?? ''}</span>
            <select value={it?.withinTime === true ? 'yes' : it?.withinTime === false ? 'no' : ''} onChange={(e) => setValue(['proposal_report', 'items', i, 'withinTime'], e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-white">
              <option value="">—</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
        ))}
        {(values?.lists?.entries ?? []).map((e: any, i: number) => (
          <div key={i} className="flex items-center gap-2">
            <span className="text-xs text-slate-500 w-40 flex-shrink-0">{LIST_LABELS[i] ?? `Item ${i + 1}`}</span>
            <input value={e?.from ?? ''} onChange={(ev) => setValue(['lists', 'entries', i, 'from'], ev.target.value)} placeholder="Last month" className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
            <span className="text-slate-500 text-sm">to</span>
            <input value={e?.to ?? ''} onChange={(ev) => setValue(['lists', 'entries', i, 'to'], ev.target.value)} placeholder="Next month" className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
        ))}
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-300">Punctuality:</span>
          <select value={values?.punctuality?.status ?? ''} onChange={(e) => setValue(['punctuality', 'status'], e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-white">
            <option value="">—</option>
            <option value="on_time">On time</option>
            <option value="late">Late</option>
            <option value="absent">Absent</option>
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-300 mb-1">Bottom Line Improvement</label>
          <input value={values?.punctuality?.bottomLineImprovement ?? ''} onChange={(e) => setValue(['punctuality', 'bottomLineImprovement'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm text-slate-300 mb-1">Signature (Employee)</label>
            <input value={values?.signatures?.employee ?? ''} onChange={(e) => setValue(['signatures', 'employee'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
          <div>
            <label className="block text-sm text-slate-300 mb-1">Signature (Immediate Superior)</label>
            <input value={values?.signatures?.immediateSuperior ?? ''} onChange={(e) => setValue(['signatures', 'immediateSuperior'], e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" />
          </div>
        </div>
        <button onClick={onSubmit} disabled={submitting} className="w-full rounded-xl bg-violet-600 hover:bg-violet-700 text-white py-2.5 text-sm font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2">
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}Save Appraisal
        </button>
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
  const [formTarget, setFormTarget] = useState<AppraisalFormTarget | null>(null);
  const [formValues, setFormValues] = useState<any>(null);
  const [error, setError] = useState('');

  const { data: summary, isLoading, isError } = useQuery({
    queryKey: ['appraisals', year, month],
    queryFn: async () => (await api.get('/appraisals/summary', { params: { year, month } })).data,
    enabled: !loading && !!user,
  });

  const employees: any[] = (summary as any)?.employees ?? [];

  const saveAppraisal = useMutation({
    mutationFn: async (vars: { form: any | null; values: any }) => {
      if (vars.form) {
        return (await api.patch(`/appraisals/${vars.form.id}`, { data: vars.values })).data;
      }
      return (await api.post('/appraisals', { year, month, data: vars.values })).data;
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
    mutationFn: async (vars: { id: string; status: 'approved' | 'rejected'; reviewComment?: string }) =>
      (await api.post(`/appraisals/${vars.id}/review`, { status: vars.status, reviewComment: vars.reviewComment })).data,
    onSettled: () => qc.invalidateQueries({ queryKey: ['appraisals'] }),
    onError: (e) => setError(getApiError(e, 'Review failed')),
  });

  const openFormFor = (employee: any, form: any | null = null) => {
    setFormTarget({ employee, form });
    setFormValues(buildAppraisalFormValues(employee, form));
  };

  const handleNewAppraisal = () => {
    if (user) {
      const emp = employees.find((e: any) => e?.userId === user.id);
      if (emp) {
        openFormFor(emp, emp.form ?? null);
        return;
      }
      openFormFor({
        employee: { id: user.id, firstName: user.firstName, lastName: user.lastName, designation: user.designation ?? '', qualification: (user as any).qualification ?? '' },
        performance: {},
      });
      return;
    }
    if (employees.length > 0) openFormFor(employees[0], employees[0].form ?? null);
  };

  const handleFormSubmit = () => {
    if (!formTarget || !formValues) return;
    saveAppraisal.mutate({ form: formTarget.form, values: buildAppraisalData(formValues) });
  };

  const setFormValue = (path: any[], value: any) => {
    setFormValues((prev: any) => setFormValueAt(prev, path, value));
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 animate-fade-in">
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
          <button onClick={handleNewAppraisal} className="flex items-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 text-sm font-semibold transition"><Plus className="h-4 w-4" />New Appraisal</button>
        </div>
        <div className="flex gap-3 flex-wrap">
          <div>
            <label className="block text-sm text-slate-400 mb-1">Year</label>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white">
              {[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-1">Month</label>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        </div>
        {isLoading ? (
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
                        <StatusBadge status={form?.status ?? 'draft'} />
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-400 flex-wrap">
                        <span>{empInfo?.designation || '—'}</span>
                        <span>Grade: {grade}</span>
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
                    <h4 className="text-sm font-semibold text-white mb-2">Work Plan vs Progress</h4>
                    <PlanVsProgressTable planVsProgress={emp?.planVsProgress} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Attendance Summary</h4>
                    <AttendanceSummary attendance={emp?.attendance} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Leave Status</h4>
                    <LeaveStatus leave={emp?.leave} formData={formData} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white mb-2">Performance</h4>
                    <Performance performance={emp?.performance} />
                  </div>
                  {formData ? <FormExtras formData={formData} /> : null}
                  {isDirectorOrHr && form?.status === 'submitted' ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-800/40 p-3">
                      <p className="text-sm font-semibold text-white mb-2">Review Appraisal</p>
                      <AppraisalReviewControls form={form} onReview={(vars) => reviewAppraisal.mutate(vars)} pending={reviewAppraisal.isPending} />
                    </div>
                  ) : null}
                </div>
              );
            })}
            {employees.length === 0 && <p className="text-center text-slate-500 py-8">No appraisals for this period</p>}
          </div>
        )}
        {formTarget && (
          <AppraisalFormModal
            values={formValues}
            setValue={setFormValue}
            onSubmit={handleFormSubmit}
            submitting={saveAppraisal.isPending}
            onClose={() => { setFormTarget(null); setFormValues(null); }}
          />
        )}
      </div>
    </DashboardLayout>
  );
}
