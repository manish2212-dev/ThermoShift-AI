import React, { useMemo, useState } from 'react';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getZoneSlotEnvironment } from '../domain/recoveryEngine';
import { formatSlotShort, slotToDayIndex, slotToHourOfDay } from '../domain/timeUtils';
import {
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
  ScheduleVariantId,
} from '../domain/types';

interface RecoveryAnalyticsViewProps {
  projectState: ProjectState;
  activeStrategyId: RecoveryStrategyId;
  onSelectStrategy: (id: RecoveryStrategyId) => void;
  engineOutput: {
    original: ScheduleResult;
    firstFeasible: ScheduleResult;
    strategies: Record<RecoveryStrategyId, ScheduleResult>;
  };
}

export const RecoveryAnalyticsView: React.FC<RecoveryAnalyticsViewProps> = ({
  projectState,
  activeStrategyId,
  onSelectStrategy,
  engineOutput,
}) => {
  const [inspectVariant, setInspectVariant] = useState<ScheduleVariantId>(activeStrategyId);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const currentResult: ScheduleResult = useMemo(() => {
    if (inspectVariant === 'original') return engineOutput.original;
    if (inspectVariant === 'first-feasible') return engineOutput.firstFeasible;
    return engineOutput.strategies[inspectVariant];
  }, [inspectVariant, engineOutput]);

  const windowStart = projectState.policy.allowedWorkWindowStartHour;
  const windowEnd = projectState.policy.allowedWorkWindowEndHour;

  const ganttSlots = useMemo(() => {
    const out: number[] = [];
    for (let s = 0; s < projectState.totalSlots; s++) {
      const h = slotToHourOfDay(s);
      if (h >= windowStart && h < windowEnd) out.push(s);
    }
    return out;
  }, [projectState.totalSlots, windowStart, windowEnd]);

  const assignMap = useMemo(
    () => new Map(currentResult.assignments.map((a) => [a.taskId, a])),
    [currentResult]
  );
  const deferMap = useMemo(
    () => new Map(currentResult.deferred.map((d) => [d.taskId, d])),
    [currentResult]
  );
  const workerMap = useMemo(
    () => new Map(projectState.workers.map((w) => [w.id, w])),
    [projectState.workers]
  );
  const equipMap = useMemo(
    () => new Map(projectState.equipment.map((e) => [e.id, e])),
    [projectState.equipment]
  );
  const zoneMap = useMemo(
    () => new Map(projectState.zones.map((z) => [z.id, z])),
    [projectState.zones]
  );

  // Workforce hourly timeline (active workers vs available capacity across 2-day slots)
  const workforceTimeline = useMemo(() => {
    return ganttSlots.map((slot) => {
      let busyWorkers = 0;
      for (const a of currentResult.assignments) {
        if (a.activeSlots.includes(slot)) {
          busyWorkers += a.assignedWorkerIds.length;
        }
      }
      const availWorkers = projectState.workers.filter((w) =>
        w.availableSlots.includes(slot)
      ).length;
      return {
        slotLabel: `D${slotToDayIndex(slot) + 1} ${String(slotToHourOfDay(slot)).padStart(2, '0')}h`,
        assigned: busyWorkers,
        available: availWorkers,
      };
    });
  }, [ganttSlots, currentResult, projectState.workers]);

  // Equipment utilization by unit
  const equipmentChartData = useMemo(() => {
    return projectState.equipment.map((eq) => {
      let hours = 0;
      for (const a of currentResult.assignments) {
        if (a.assignedEquipmentIds.includes(eq.id)) {
          hours += a.activeSlots.length;
        }
      }
      return {
        code: eq.code,
        hours,
        cost: hours * eq.hourlyCost,
      };
    });
  }, [projectState.equipment, currentResult]);

  // Strategy comparison bar chart data
  const comparisonChartData = useMemo(() => {
    const list = [
      engineOutput.original,
      engineOutput.firstFeasible,
      engineOutput.strategies.deadline,
      engineOutput.strategies.cost,
      engineOutput.strategies.stability,
      engineOutput.strategies.balanced,
    ];
    return list.map((r) => ({
      name:
        r.variantId === 'original'
          ? 'Original'
          : r.variantId === 'first-feasible'
          ? 'First-Feasible'
          : r.variantId === 'deadline'
          ? 'Deadline'
          : r.variantId === 'cost'
          ? 'Cost'
          : r.variantId === 'stability'
          ? 'Stability'
          : 'Balanced',
      costK: Math.round(r.metrics.estimatedTotalCost / 100) / 10,
      cpDelay: r.metrics.criticalPathDelayHours,
      reassigned: r.metrics.crewReassignments,
    }));
  }, [engineOutput]);

  const selectedTask = selectedTaskId
    ? projectState.tasks.find((t) => t.id === selectedTaskId) ?? null
    : null;
  const selectedAssignment = selectedTaskId ? assignMap.get(selectedTaskId) ?? null : null;
  const selectedDeferred = selectedTaskId ? deferMap.get(selectedTaskId) ?? null : null;

  return (
    <div className="space-y-6">
      {/* Variant Selector Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {currentResult.strategyName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {currentResult.strategyDescription}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              ['deadline', 'Deadline'],
              ['cost', 'Cost-Efficient'],
              ['stability', 'Stability'],
              ['balanced', 'Balanced'],
              ['first-feasible', 'First-Feasible'],
              ['original', 'Original'],
            ] as [ScheduleVariantId, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setInspectVariant(id);
                if (id === 'deadline' || id === 'cost' || id === 'stability' || id === 'balanced') {
                  onSelectStrategy(id);
                }
              }}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                inspectVariant === id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive 2-Day Gantt Chart */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Two-Day Operational Gantt Schedule ({String(windowStart).padStart(2, '0')}:00 –{' '}
              {String(windowEnd).padStart(2, '0')}:00 Window)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any row to inspect assigned crew, equipment, rest pauses, and constraint validation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-teal-600" /> Completed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-cyan-600" /> Scheduled (Critical)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-slate-600" /> Scheduled
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-300 dark:bg-amber-700" /> Mandatory Rest / Restricted Zone
            </span>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="sticky left-0 z-10 w-[200px] min-w-[200px] bg-white py-2 pr-2 text-left font-medium dark:bg-slate-900">
                  Activity
                </th>
                {ganttSlots.map((slot) => (
                  <th
                    key={slot}
                    className={`min-w-[20px] border-l border-slate-100 py-1.5 text-center font-mono text-[10px] font-normal tabular-nums dark:border-slate-800 ${
                      slotToHourOfDay(slot) === windowStart
                        ? 'border-l-2 border-l-slate-300 font-semibold text-slate-700 dark:border-l-slate-700 dark:text-slate-200'
                        : ''
                    }`}
                    title={formatSlotShort(slot)}
                  >
                    {slotToHourOfDay(slot) === windowStart
                      ? `D${slotToDayIndex(slot) + 1}`
                      : String(slotToHourOfDay(slot)).padStart(2, '0')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {projectState.tasks.map((task) => {
                const a = assignMap.get(task.id);
                const d = deferMap.get(task.id);
                const isSelected = selectedTaskId === task.id;
                return (
                  <tr
                    key={task.id}
                    onClick={() => setSelectedTaskId(task.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-cyan-50/70 dark:bg-cyan-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="sticky left-0 z-10 bg-inherit py-1.5 pr-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                          <span className="font-mono text-cyan-700 dark:text-cyan-400">
                            {task.code}
                          </span>{' '}
                          {task.name}
                        </span>
                        {d && (
                          <span className="shrink-0 font-mono text-[10px] font-semibold text-red-600 dark:text-red-400">
                            DEFERRED
                          </span>
                        )}
                      </div>
                    </td>
                    {ganttSlots.map((slot) => {
                      const isActive = a?.activeSlots.includes(slot) ?? false;
                      const isRest = a?.restSlots.includes(slot) ?? false;
                      const env = getZoneSlotEnvironment(projectState, task.zoneId, slot);
                      const heatBlocked =
                        env.tier === 'Suspended' ||
                        (env.tier === 'Severe' && task.workload === 'Heavy');

                      let cellClass = '';
                      if (isActive) {
                        cellClass =
                          task.status === 'Completed'
                            ? 'bg-teal-600 text-white'
                            : a?.isCriticalPath
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-700 text-white dark:bg-slate-500';
                      } else if (isRest) {
                        cellClass = 'bg-amber-300/80 dark:bg-amber-700/70';
                      } else if (heatBlocked) {
                        cellClass = 'bg-red-100/70 dark:bg-red-950/35';
                      } else if (env.tier === 'Elevated' || env.tier === 'Severe') {
                        cellClass = 'bg-amber-50/70 dark:bg-amber-950/20';
                      }

                      return (
                        <td
                          key={slot}
                          className={`border-l border-slate-100 p-0.5 text-center dark:border-slate-800 ${
                            slotToHourOfDay(slot) === windowStart
                              ? 'border-l-2 border-l-slate-300 dark:border-l-slate-700'
                              : ''
                          }`}
                        >
                          <div
                            className={`h-5 w-full rounded-[2px] ${cellClass}`}
                            title={`${task.code} @ ${formatSlotShort(slot)} (${env.tier})`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Selected Task Inspector */}
        {selectedTask && (
          <div className="mt-4 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {selectedTask.code} · {selectedTask.name} ({zoneMap.get(selectedTask.zoneId)?.name})
              </div>
              <button
                type="button"
                onClick={() => setSelectedTaskId(null)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                Clear selection
              </button>
            </div>
            {selectedAssignment ? (
              <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Scheduled Window: </span>
                  <span className="font-mono font-medium tabular-nums">
                    {formatSlotShort(selectedAssignment.startSlot)} –{' '}
                    {formatSlotShort(selectedAssignment.endSlot)}
                  </span>{' '}
                  ({selectedAssignment.activeSlots.length}h work, {selectedAssignment.restSlots.length}h rest)
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Assigned Crew: </span>
                  {selectedAssignment.assignedWorkerIds
                    .map((id) => workerMap.get(id)?.code ?? id)
                    .join(', ')}
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Equipment &amp; Cost: </span>
                  {selectedAssignment.assignedEquipmentIds
                    .map((id) => equipMap.get(id)?.code ?? id)
                    .join(', ') || 'None'}{' '}
                  · <span className="font-mono tabular-nums">${selectedAssignment.estimatedCost}</span>
                </div>
              </div>
            ) : selectedDeferred ? (
              <div className="mt-2 text-amber-800 dark:text-amber-300">
                <strong>{selectedDeferred.category}:</strong> {selectedDeferred.reasons.join(' ')}
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Workforce Timeline, Equipment Allocation & Strategy Comparison Charts */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Workforce Timeline (Assigned vs. Available)
          </h3>
          <div className="mt-4 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={workforceTimeline} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis dataKey="slotLabel" tick={{ fontSize: 9, fill: '#64748b' }} interval={5} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: 11,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="assigned" name="Assigned Crew" fill="#0891b2" radius={[2, 2, 0, 0]} />
                <Bar
                  dataKey="available"
                  name="Available Pool"
                  fill="#94a3b8"
                  fillOpacity={0.35}
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Equipment Hours by Unit
          </h3>
          <div className="mt-4 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={equipmentChartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis dataKey="code" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: 11,
                  }}
                />
                <Bar dataKey="hours" name="Active Hours" fill="#0d9488" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Baseline vs. Strategies (Cost $k &amp; Reassignments)
          </h3>
          <div className="mt-4 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonChartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis dataKey="name" tick={{ fontSize: 9, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: 11,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="costK" name="Cost ($k)" fill="#0891b2" radius={[2, 2, 0, 0]} />
                <Bar
                  dataKey="reassigned"
                  name="Crew Reassign."
                  fill="#d97706"
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Independent Validator Audit Report */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {currentResult.validation.isValid ? (
              <CheckCircle2 className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            ) : (
              <XCircle className="h-5 w-5 text-red-600 dark:text-red-400" />
            )}
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Independent Schedule Validator Audit — {currentResult.validation.statusLabel}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {currentResult.validation.governanceNotice}
              </p>
            </div>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Search steps: {currentResult.searchStepsUsed}
            {currentResult.searchBudgetExhausted ? ' (bounded cap reached)' : ''}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Verified Mandatory Constraints
            </h4>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              {currentResult.validation.checkedConstraints.map((c) => (
                <li key={c} className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-8">
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Violations &amp; Governance Warnings ({currentResult.validation.violations.length})
            </h4>
            {currentResult.validation.violations.length === 0 ? (
              <p className="mt-2 text-xs text-teal-700 dark:text-teal-400">
                Zero constraint errors or telemetry warnings detected for this schedule.
              </p>
            ) : (
              <div className="mt-2 max-h-52 space-y-2 overflow-y-auto pr-1">
                {currentResult.validation.violations.map((v, idx) => (
                  <div
                    key={`${v.constraintType}-${idx}`}
                    className={`flex items-start gap-2 rounded border p-2.5 text-xs ${
                      v.severity === 'Error'
                        ? 'border-red-200 bg-red-50/70 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
                        : 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                    }`}
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      <span className="font-semibold">
                        [{v.severity}] {v.constraintType}:
                      </span>{' '}
                      {v.message}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
