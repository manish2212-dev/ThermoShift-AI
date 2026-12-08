import React, { useState } from 'react';
import { CheckSquare, Download, Printer } from 'lucide-react';
import {
  generateComparisonReportJson,
  generateScheduleCsv,
  PROTOTYPE_LIMITATIONS,
} from '../domain/exports';
import { formatSlotShort } from '../domain/timeUtils';
import {
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
  SupervisorDecision,
} from '../domain/types';

interface ReportsViewProps {
  projectState: ProjectState;
  activeStrategyId: RecoveryStrategyId;
  engineOutput: {
    original: ScheduleResult;
    firstFeasible: ScheduleResult;
    strategies: Record<RecoveryStrategyId, ScheduleResult>;
  };
  decisions: SupervisorDecision[];
  onRecordDecision: (
    payload: Omit<SupervisorDecision, 'id' | 'timestamp'>
  ) => Promise<SupervisorDecision>;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  projectState,
  activeStrategyId,
  engineOutput,
  decisions,
  onRecordDecision,
}) => {
  const [selectedStrategy, setSelectedStrategy] = useState<RecoveryStrategyId>(activeStrategyId);
  const [supervisorName, setSupervisorName] = useState('M. Chen — Senior Site Superintendent');
  const [decisionStatus, setDecisionStatus] = useState<SupervisorDecision['decisionStatus']>(
    'Approved for Field Execution'
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activeResult = engineOutput.strategies[selectedStrategy];
  const allResults = [
    engineOutput.original,
    engineOutput.firstFeasible,
    engineOutput.strategies.deadline,
    engineOutput.strategies.cost,
    engineOutput.strategies.stability,
    engineOutput.strategies.balanced,
  ];

  const handleExportCsv = () => {
    const csv = generateScheduleCsv(projectState, activeResult);
    downloadFile(
      `${projectState.projectCode.toLowerCase()}-${activeResult.variantId}-schedule.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    const json = generateComparisonReportJson(projectState, allResults, decisions);
    downloadFile(
      `${projectState.projectCode.toLowerCase()}-recovery-report.json`,
      json,
      'application/json'
    );
  };

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitFeedback(null);
    setSubmitError(null);
    if (!supervisorName.trim()) {
      setSubmitError('Supervisor name is required to record a planning decision.');
      return;
    }

    try {
      setSubmitting(true);
      await onRecordDecision({
        strategyId: activeResult.variantId,
        strategyName: activeResult.strategyName,
        decisionStatus,
        supervisorName: supervisorName.trim(),
        notes: notes.trim(),
        scenarioName: 'Live Worksite Operational Plan',
        projectedDelayHours: activeResult.metrics.criticalPathDelayHours,
        estimatedCost: activeResult.metrics.estimatedTotalCost,
        scheduledCount:
          activeResult.metrics.scheduledTasks + activeResult.metrics.completedTasks,
        deferredCount: activeResult.metrics.deferredTasks,
      });
      setNotes('');
      setSubmitFeedback(`Recorded decision for ${activeResult.strategyName}.`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Export Toolbar */}
      <div className="no-print flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Operational Reports &amp; Supervisor Decision Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Export validated schedules, comparison matrices, and decision audit trails.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Schedule CSV
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Comparison JSON
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-cyan-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-cyan-600"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Briefing Report
          </button>
        </div>
      </div>

      {/* Decision Sign-off Form + Decision History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleRecord}
          className="no-print space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <CheckSquare className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Record Supervisor Planning Decision
            </h3>
          </div>

          {submitError && (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
              {submitError}
            </div>
          )}
          {submitFeedback && (
            <div className="rounded border border-teal-300 bg-teal-50 px-3 py-2 text-teal-900 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-200">
              {submitFeedback}
            </div>
          )}

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">Candidate Recovery Plan</span>
            <select
              value={selectedStrategy}
              onChange={(e) => setSelectedStrategy(e.target.value as RecoveryStrategyId)}
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="deadline">Deadline Recovery</option>
              <option value="cost">Cost-Efficient Recovery</option>
              <option value="stability">Workforce Stability</option>
              <option value="balanced">Balanced Recovery</option>
            </select>
          </label>

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">Decision Status</span>
            <select
              value={decisionStatus}
              onChange={(e) =>
                setDecisionStatus(e.target.value as SupervisorDecision['decisionStatus'])
              }
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="Approved for Field Execution">Approved for Field Execution</option>
              <option value="Approved with Field Conditions">Approved with Field Conditions</option>
              <option value="Deferred / Escalated">Deferred / Escalated</option>
              <option value="Rejected">Rejected</option>
            </select>
          </label>

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">Supervisor Name &amp; Title</span>
            <input
              type="text"
              value={supervisorName}
              onChange={(e) => setSupervisorName(e.target.value)}
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Field Verification &amp; Review Notes
            </span>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document on-site thermal verification, cooling station readiness, or haul coordination notes..."
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Note: Automated constraint checks do not certify occupational safety. Supervisor approval confirms on-site policy verification.
          </p>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-700 dark:hover:bg-cyan-600"
          >
            {submitting ? 'Recording Decision...' : 'Record Supervisor Decision'}
          </button>
        </form>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <h3 className="border-b border-slate-200 pb-3 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
            Recorded Planning Decisions ({decisions.length})
          </h3>
          {decisions.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No supervisor decisions recorded yet. Review a candidate recovery plan and record your sign-off.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {decisions.map((d) => (
                <div key={d.id} className="py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {d.strategyName} ·{' '}
                      <span
                        className={
                          d.decisionStatus.startsWith('Approved')
                            ? 'text-teal-700 dark:text-teal-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        {d.decisionStatus}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {new Date(d.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-600 dark:text-slate-400">
                    Supervisor: {d.supervisorName} · Scheduled {d.scheduledCount} · Deferred{' '}
                    {d.deferredCount} · +{d.projectedDelayHours}h CP delay · $
                    {d.estimatedCost.toLocaleString()}
                  </div>
                  {d.notes && (
                    <p className="mt-1 text-slate-700 dark:text-slate-300">{d.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Printable Executive Schedule Summary */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="print-only mb-4 border-b border-slate-300 pb-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            ThermoShift AI — Operational Recovery Packet
          </div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {projectState.projectCode}: {projectState.projectName}
          </div>
          <div className="mt-0.5 text-xs text-slate-600">
            Generated: {new Date().toLocaleString()} · Strategy: {activeResult.strategyName}
          </div>
        </div>

        <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Printable Executive Schedule — {projectState.projectName} ({activeResult.strategyName})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {activeResult.validation.statusLabel} · {activeResult.validation.governanceNotice}
          </p>
        </div>

        {/* Calculated Results & Input Assumptions */}
        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="print-avoid-break rounded border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Task Completion</div>
            <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {activeResult.metrics.completedTasks + activeResult.metrics.scheduledTasks}/{activeResult.metrics.totalTasks}{' '}
              <span className="font-normal text-slate-500">({activeResult.metrics.deferredTasks} deferred)</span>
            </div>
          </div>
          <div className="print-avoid-break rounded border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Projected Completion</div>
            <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {formatSlotShort(activeResult.metrics.projectedCompletionSlot)} (+{activeResult.metrics.criticalPathDelayHours}h CP)
            </div>
          </div>
          <div className="print-avoid-break rounded border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Est. Cost &amp; Utilization</div>
            <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
              ${activeResult.metrics.estimatedTotalCost.toLocaleString()} · {activeResult.metrics.laborUtilizationPct}%/{activeResult.metrics.equipmentUtilizationPct}%
            </div>
          </div>
          <div className="print-avoid-break rounded border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Engine Execution</div>
            <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
              {activeResult.metrics.executionTimeMs} ms ({activeResult.searchStepsUsed} steps)
            </div>
          </div>
        </div>

        <div className="print-avoid-break mt-3 rounded border border-slate-200 bg-slate-50/50 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
          <strong className="text-slate-800 dark:text-slate-200">Input Assumptions:</strong>{' '}
          {projectState.horizonDays}-day horizon ({projectState.totalSlots} slots) · Work window{' '}
          {String(projectState.policy.allowedWorkWindowStartHour).padStart(2, '0')}:00–
          {String(projectState.policy.allowedWorkWindowEndHour).padStart(2, '0')}:00 · Off-peak multiplier{' '}
          {projectState.policy.offPeakCostMultiplier}x · {projectState.workers.length} workers,{' '}
          {projectState.equipment.length} equipment units, {projectState.zones.length} zones · Policy:{' '}
          {projectState.policy.policyName}
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="px-2 py-2 font-medium">Activity</th>
                <th className="px-2 py-2 font-medium">Window</th>
                <th className="px-2 py-2 text-right font-medium">Work / Rest</th>
                <th className="px-2 py-2 text-right font-medium">Shift</th>
                <th className="pl-2 py-2 text-right font-medium">Est. Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeResult.assignments.map((a) => {
                const t = projectState.tasks.find((x) => x.id === a.taskId);
                if (!t) return null;
                return (
                  <tr key={a.taskId}>
                    <td className="py-1.5 pr-3 font-mono font-medium">{t.code}</td>
                    <td className="px-2 py-1.5">{t.name}</td>
                    <td className="px-2 py-1.5 font-mono tabular-nums">
                      {formatSlotShort(a.startSlot)} – {formatSlotShort(a.endSlot)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                      {a.activeSlots.length}h / {a.restSlots.length}h
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                      {a.delayVsBaselineHours >= 0
                        ? `+${a.delayVsBaselineHours}h`
                        : `${a.delayVsBaselineHours}h`}
                    </td>
                    <td className="pl-2 py-1.5 text-right font-mono tabular-nums">
                      ${a.estimatedCost.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {activeResult.deferred.length > 0 && (
          <div className="print-avoid-break mt-4 rounded border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-900/50 dark:bg-amber-950/30">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Deferred Activities ({activeResult.deferred.length})
            </div>
            <ul className="mt-1 space-y-1 text-[11px] text-amber-800 dark:text-amber-300">
              {activeResult.deferred.map((d) => {
                const t = projectState.tasks.find((x) => x.id === d.taskId);
                return (
                  <li key={d.taskId}>
                    <strong>{t?.code ?? d.taskId}</strong> ({d.category}): {d.reasons.join(' ')}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="print-avoid-break mt-4 rounded border border-slate-200 bg-slate-50/70 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
          <div className="font-semibold text-slate-800 dark:text-slate-200">
            Prototype &amp; Operational Scope Limitations
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {PROTOTYPE_LIMITATIONS.map((lim) => (
              <li key={lim}>{lim}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
};
