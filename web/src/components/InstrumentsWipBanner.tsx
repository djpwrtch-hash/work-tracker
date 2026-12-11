import { AlertTriangle } from 'lucide-react';

/**
 * Shown while the Instruments section is still being built.
 * Remove this component's usages once the feature is finished.
 */
export default function InstrumentsWipBanner() {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-300"
    >
      <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
      <div className="text-sm">
        <p className="font-semibold text-amber-200">Instruments — Under Progress</p>
        <p className="mt-0.5 text-amber-300/90">
          This section is still being completed. Please do not use it until this banner is removed.
          It will be available once it is finished.
        </p>
      </div>
    </div>
  );
}
