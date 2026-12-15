import { Clock } from 'lucide-react';

/**
 * Shown while the Appraisal section is being rolled out: on the Appraisal page
 * for HR/admin, and on the Dashboard for employees who cannot see it yet.
 * Remove this component's usages once the section is published to everyone.
 */
export default function AppraisalWipBanner() {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-300"
    >
      <Clock className="h-5 w-5 shrink-0 mt-0.5" />
      <div className="text-sm">
        <p className="font-semibold text-amber-200">Appraisal — Coming Soon</p>
        <p className="mt-0.5 text-amber-300/90">
          The appraisal section is under progress and will be published to all employees soon.
        </p>
      </div>
    </div>
  );
}
