import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  DollarSign,
  HardHat,
  ShieldAlert,
  ThermometerSun,
  Truck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatSlotShort } from '../domain/timeUtils';
import {
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
} from '../domain/types';
import { DependencyGraphAnalysis } from '../domain/dependencyGraph';

interface CommandCenterViewProps {
  projectState: ProjectState;
  activeStrategyId: RecoveryStrategyId;
  onSelectStrategy: (id: RecoveryStrategyId) => void;
  engineOutput: {
    graph: DependencyGraphAnalysis;
    original: ScheduleResult;
    firstFeasible: ScheduleResult;
    strategies: Record<RecoveryStrategyId, ScheduleResult>;
  };
  onNavigate: (tab: 'analytics' | 'worksite' | 'dependencies' | 'simulator' | 'copilot' | 'reports') => void;
}

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  projectState,
  activeStrategyId,
  onSelectStrategy,
  engineOutput,
  onNavigate,
}) => {
  const active = engineOutput.strategies[activeStrategyId];
  const m = active.metrics;

  const availableWorkers = projectState.workers.filter((w) => w.availableSlots.length > 0).length;
  const availableEquip = projectState.equipment.filter(
    (e) => e.operationalStatus === 'Available'
  ).length;
  const restrictedObs = projectState.observations.filter(
    (o) => o.restrictionTier !== 'Standard'
  );
  const restrictedZonesCount = new Set(restrictedObs.map((o) => o.zoneId)).size;

  const strategyList: ScheduleResult[] = [
    engineOutput.original,
    engineOutput.firstFeasible,
    engineOutput.strategies.deadline,
    engineOutput.strategies.cost,
    engineOutput.strategies.stability,
    engineOutput.strategies.balanced,
  ];

  // Hourly thermal & activity load profile for Recharts
  const startHr = projectState.policy.allowedWorkWindowStartHour;
  const endHr = projectState.policy.allowedWorkWindowEndHour;
  const hourlyAnalytics = Array.from({ length: Math.max(1, endHr - startHr) }, (_, idx) => {
    const slot = startHr + idx;
    const hourLabel = `${String(slot).padStart(2, '0')}:00`;
    const activeTasksCount = active.assignments.filter((a) =>
      a.activeSlots.includes(slot)
    ).length;
    const obsAtSlot = projectState.observations.filter(
      (o) => slot >= o.startSlot && slot < o.endSlot && o.thermalIndexC !== null
    );
    const peakTemp =
      obsAtSlot.length > 0
        ? Math.max(...obsAtSlot.map((o) => o.thermalIndexC ?? 25))
        : 26;
    return {
      hour: hourLabel,
      activeTasks: activeTasksCount,
      peakThermalC: peakTemp,
    };
  });

  const taskMap = new Map(projectState.tasks.map((t) => [t.id, t]));
  const zoneMap = new Map(projectState.zones.map((z) => [z.id, z]));

  const validationTone = !active.validation.isValid
    ? 'border-red-300 bg-red-50/80 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
    : active.validation.missingDataDetected
    ? 'border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
    : 'border-teal-300 bg-teal-50/70 text-teal-950 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-100';

  return (
    <div className="space-y-6">
      {/* Governance & Validation Status Banner */}
      <section className={`rounded-lg border p-4 ${validationTone}`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3">
            {active.validation.isValid && !active.validation.missingDataDetected ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
            ) : (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold">
                <span>{active.validation.statusLabel}</span>
                <span className="text-xs font-normal opacity-80">
                  {projectState.policy.isSyntheticDemoPolicy
                    ? 'Synthetic Demo Operational Policy'
                    : 'Configured Operational Policy'}
                </span>
              </div>
              <p className="mt-1 text-xs opacity-90">{active.validation.governanceNotice}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="whitespace-nowrap rounded-md border border-current/25 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-900 transition-colors hover:bg-white dark:bg-slate-900/80 dark:text-slate-100 dark:hover:bg-slate-900"
            >
              Inspect Schedule &amp; Validator
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="whitespace-nowrap rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-cyan-600 dark:hover:bg-cyan-500"
            >
              Supervisor Sign-Off
            </button>
          </div>
        </div>
      </section>

      {/* Primary Operational KPI Grid */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Schedule Recovery Status</span>
            <Clock className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {m.completedTasks + m.scheduledTasks}/{m.totalTasks}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {m.completedTasks} completed · {m.deferredTasks} deferred
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            Completion: <span className="font-mono tabular-nums">{formatSlotShort(m.projectedCompletionSlot)}</span>{' '}
            (+<span className="font-mono tabular-nums">{m.criticalPathDelayHours}h</span> critical delay)
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Workforce &amp; Equipment</span>
            <HardHat className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {availableWorkers}/{projectState.workers.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">crew</span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {availableEquip}/{projectState.equipment.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">units</span>
          </div>
          <div className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            Utilization: <span className="font-mono tabular-nums">{m.laborUtilizationPct}%</span> labor ·{' '}
            <span className="font-mono tabular-nums">{m.equipmentUtilizationPct}%</span> equip
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Estimated Operational Cost</span>
            <DollarSign className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              ${m.estimatedTotalCost.toLocaleString()}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              vs ${m.baselineEstimatedCost.toLocaleString()} base
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            Crew reassignments: <span className="font-mono tabular-nums">{m.crewReassignments}</span> · Total shift:{' '}
            <span className="font-mono tabular-nums">{m.totalDelayHours}h</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Thermal &amp; Zone Advisories</span>
            <ThermometerSun className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {restrictedZonesCount}/{projectState.zones.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              zones with heat restrictions
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            Original baseline violations:{' '}
            <span className="font-mono font-medium tabular-nums text-red-600 dark:text-red-400">
              {engineOutput.original.validation.violations.filter((v) => v.severity === 'Error').length}
            </span>{' '}
            → Recovered:{' '}
            <span className="font-mono font-medium tabular-nums text-teal-600 dark:text-teal-400">
              {m.constraintViolationsCount}
            </span>
          </div>
        </div>
      </section>

      {/* Main Split: Strategy Comparison Matrix + Day 1 Thermal Load Chart */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Recovery Plan Comparison
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Calculated under identical mandatory heat, crew, equipment, and dependency constraints.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 hover:underline dark:text-cyan-400"
            >
              Simulate Disruption <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">Plan / Strategy</th>
                  <th className="px-2 py-2 text-right font-medium">Sched.</th>
                  <th className="px-2 py-2 text-right font-medium">Def.</th>
                  <th className="px-2 py-2 text-right font-medium">CP Delay</th>
                  <th className="px-2 py-2 text-right font-medium">Cost</th>
                  <th className="px-2 py-2 text-right font-medium">Reassign.</th>
                  <th className="pl-2 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {strategyList.map((s) => {
                  const isStrategy =
                    s.variantId === 'deadline' ||
                    s.variantId === 'cost' ||
                    s.variantId === 'stability' ||
                    s.variantId === 'balanced';
                  const isSelected = s.variantId === activeStrategyId;
                  return (
                    <tr
                      key={s.variantId}
                      className={
                        isSelected
                          ? 'bg-cyan-50/70 dark:bg-cyan-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="py-2.5 pr-3">
                        {isStrategy ? (
                          <button
                            type="button"
                            onClick={() => onSelectStrategy(s.variantId as RecoveryStrategyId)}
                            className={`text-left font-medium transition-colors ${
                              isSelected
                                ? 'text-cyan-700 dark:text-cyan-300'
                                : 'text-slate-900 hover:text-cyan-700 dark:text-slate-100 dark:hover:text-cyan-300'
                            }`}
                          >
                            {s.strategyName}
                            {isSelected && (
                              <span className="ml-2 text-[11px] font-normal text-cyan-700 dark:text-cyan-400">
                                · Active
                              </span>
                            )}
                          </button>
                        ) : (
                          <span className="font-medium text-slate-600 dark:text-slate-400">
                            {s.strategyName}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        {s.metrics.completedTasks + s.metrics.scheduledTasks}/{s.metrics.totalTasks}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        {s.metrics.deferredTasks}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        +{s.metrics.criticalPathDelayHours}h
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        ${s.metrics.estimatedTotalCost.toLocaleString()}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        {s.metrics.crewReassignments}
                      </td>
                      <td className="pl-2 py-2.5 text-right">
                        {s.validation.isValid ? (
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            Valid (0 err)
                          </span>
                        ) : (
                          <span className="font-medium text-red-600 dark:text-red-400">
                            Invalid ({s.metrics.constraintViolationsCount})
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Day 1 Thermal Load vs. Active Tasks
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Recovered shifts avoid 12:00–17:00 peak thermal restrictions in exposed zones.
              </p>
            </div>
          </div>

          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyAnalytics} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis
                  dataKey="hour"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  interval={2}
                />
                <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={[20, 42]}
                  tick={{ fontSize: 10, fill: '#d97706' }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: 12,
                  }}
                />
                <Bar
                  yAxisId="left"
                  dataKey="activeTasks"
                  name="Active Tasks"
                  fill="#0891b2"
                  radius={[3, 3, 0, 0]}
                />
                <Bar
                  yAxisId="right"
                  dataKey="peakThermalC"
                  name="Peak Index (°C)"
                  fill="#d97706"
                  fillOpacity={0.45}
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Bottom Split: Critical Path & Active Restrictions + Deferred / Shifted Decisions */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Active Disruptions &amp; Critical Chain
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('dependencies')}
              className="text-xs font-medium text-cyan-700 hover:underline dark:text-cyan-400"
            >
              Open Dependency Graph
            </button>
          </div>

          <div className="mt-4 space-y-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-medium text-slate-900 dark:text-slate-100">Critical Path:</span>{' '}
              {engineOutput.graph.criticalPathIds
                .map((id) => taskMap.get(id)?.code ?? id)
                .join(' → ')}
            </div>

            <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {restrictedObs.slice(0, 6).map((obs) => {
                const z = zoneMap.get(obs.zoneId);
                return (
                  <div key={obs.id} className="flex items-start justify-between gap-4 py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {z?.code ?? obs.zoneId} · {z?.name}
                      </div>
                      <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                        {formatSlotShort(obs.startSlot)} – {formatSlotShort(obs.endSlot)} ·{' '}
                        {obs.source} · {obs.thermalIndexC !== null ? `${obs.thermalIndexC}°C` : 'No reading'}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 font-medium ${
                        obs.restrictionTier === 'Suspended'
                          ? 'text-red-600 dark:text-red-400'
                          : obs.restrictionTier === 'Severe'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-cyan-700 dark:text-cyan-400'
                      }`}
                    >
                      {obs.restrictionTier}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Deferred &amp; Rescheduled Operations ({active.strategyName})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('copilot')}
              className="shrink-0 whitespace-nowrap text-xs font-medium text-cyan-700 hover:underline dark:text-cyan-400"
            >
              Ask AI Copilot
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {active.deferred.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Deferred Activities ({active.deferred.length})</span>
                </div>
                <div className="mt-2 space-y-2">
                  {active.deferred.map((d) => {
                    const t = taskMap.get(d.taskId);
                    return (
                      <div key={d.taskId} className="text-xs text-amber-900/90 dark:text-amber-100/90">
                        <span className="font-mono font-semibold">{t?.code ?? d.taskId}</span>{' '}
                        {t?.name} · <span className="font-medium">{d.category}</span>
                        <p className="mt-0.5 text-[11px] opacity-85">{d.reasons.join(' ')}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {active.assignments
                .filter((a) => {
                  const t = taskMap.get(a.taskId);
                  return t && t.status !== 'Completed' && a.delayVsBaselineHours !== 0;
                })
                .slice(0, 5)
                .map((a) => {
                  const t = taskMap.get(a.taskId)!;
                  return (
                    <div key={a.taskId} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                          <span className="font-mono">{t.code}</span> · {t.name}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          Baseline {formatSlotShort(t.baselineStartSlot)} → Recovered{' '}
                          {formatSlotShort(a.startSlot)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div
                          className={
                            a.delayVsBaselineHours > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-teal-700 dark:text-teal-400'
                          }
                        >
                          {a.delayVsBaselineHours > 0
                            ? `+${a.delayVsBaselineHours}h`
                            : `${a.delayVsBaselineHours}h`}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {a.crewChangesCount} crew chg
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>

            {projectState.equipment.some((e) => e.operationalStatus !== 'Available') && (
              <div className="flex items-center gap-2 border-t border-slate-200 pt-3 text-xs text-red-700 dark:border-slate-800 dark:text-red-400">
                <Truck className="h-4 w-4 shrink-0" />
                <span>
                  Equipment offline:{' '}
                  {projectState.equipment
                    .filter((e) => e.operationalStatus !== 'Available')
                    .map((e) => `${e.code} (${e.operationalStatus})`)
                    .join(', ')}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
