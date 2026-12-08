import React, { useMemo, useState } from 'react';
import { FlaskConical, Play, RotateCcw } from 'lucide-react';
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
import { runScenarioSimulation } from '../domain/simulator';
import { ProjectState, RecoveryStrategyId, SimulationConfig } from '../domain/types';

interface ScenarioSimulatorViewProps {
  projectState: ProjectState;
  activeStrategyId: RecoveryStrategyId;
}

const DEFAULT_SIM_CONFIG: SimulationConfig = {
  name: 'Extended Afternoon Heat Wave',
  heatSeverityShift: 'elevated-afternoon',
  breakdownEquipmentIds: [],
  breakdownStartSlot: 10,
  breakdownEndSlot: 34,
  unavailableWorkerCount: 0,
  unavailableCrew: 'All',
  delayedTaskId: null,
  delayedTaskExtraHours: 0,
  extraDemandTask: false,
  extraDemandZoneId: 'Z-1',
};

export const ScenarioSimulatorView: React.FC<ScenarioSimulatorViewProps> = ({
  projectState,
  activeStrategyId,
}) => {
  const [config, setConfig] = useState<SimulationConfig>(DEFAULT_SIM_CONFIG);
  const [committedConfig, setCommittedConfig] = useState<SimulationConfig>(DEFAULT_SIM_CONFIG);
  const [focusStrategy, setFocusStrategy] = useState<RecoveryStrategyId>(activeStrategyId);

  const outcome = useMemo(
    () => runScenarioSimulation(projectState, committedConfig, focusStrategy),
    [projectState, committedConfig, focusStrategy]
  );

  const applyPreset = (preset: 'heat' | 'paver' | 'shortage' | 'compound') => {
    let next: SimulationConfig;
    if (preset === 'heat') {
      next = {
        ...DEFAULT_SIM_CONFIG,
        name: 'Severe Afternoon Heat Suspension (All Exposed Zones)',
        heatSeverityShift: 'afternoon-halt',
      };
    } else if (preset === 'paver') {
      next = {
        ...DEFAULT_SIM_CONFIG,
        name: 'Asphalt Paver Breakdown (Day 1–Day 2)',
        heatSeverityShift: 'none',
        breakdownEquipmentIds: ['EQ-1'],
        breakdownStartSlot: 8,
        breakdownEndSlot: 46,
      };
    } else if (preset === 'shortage') {
      next = {
        ...DEFAULT_SIM_CONFIG,
        name: 'Paving & Compaction Crew Shortage (-3 Workers)',
        heatSeverityShift: 'none',
        unavailableWorkerCount: 3,
        unavailableCrew: 'Paving & Compaction',
      };
    } else {
      next = {
        name: 'Compound Crisis: Heat Halt + Crane Breakdown + Surge Task',
        heatSeverityShift: 'afternoon-halt',
        breakdownEquipmentIds: ['EQ-6'],
        breakdownStartSlot: 10,
        breakdownEndSlot: 44,
        unavailableWorkerCount: 2,
        unavailableCrew: 'Earthworks & Drainage',
        delayedTaskId: 'T-03',
        delayedTaskExtraHours: 2,
        extraDemandTask: true,
        extraDemandZoneId: 'Z-1',
      };
    }
    setConfig(next);
    setCommittedConfig(next);
  };

  const baseRes = outcome.baseline.strategies[focusStrategy];
  const simRes = outcome.simulated.strategies[focusStrategy];

  const comparisonChart = (['deadline', 'cost', 'stability', 'balanced'] as RecoveryStrategyId[]).map(
    (sid) => ({
      strategy:
        sid === 'deadline'
          ? 'Deadline'
          : sid === 'cost'
          ? 'Cost'
          : sid === 'stability'
          ? 'Stability'
          : 'Balanced',
      baselineScheduled:
        outcome.baseline.strategies[sid].metrics.scheduledTasks +
        outcome.baseline.strategies[sid].metrics.completedTasks,
      simulatedScheduled:
        outcome.simulated.strategies[sid].metrics.scheduledTasks +
        outcome.simulated.strategies[sid].metrics.completedTasks,
      baselineDelay: outcome.baseline.strategies[sid].metrics.criticalPathDelayHours,
      simulatedDelay: outcome.simulated.strategies[sid].metrics.criticalPathDelayHours,
    })
  );

  const taskMap = new Map(outcome.simulatedState.tasks.map((t) => [t.id, t]));

  return (
    <div className="space-y-6">
      {/* Isolation Banner & Presets */}
      <div className="rounded-lg border border-cyan-200 bg-cyan-50/70 p-4 dark:border-cyan-900/50 dark:bg-cyan-950/30">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-2.5 text-xs text-cyan-950 dark:text-cyan-100">
            <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-cyan-700 dark:text-cyan-400" />
            <div>
              <div className="font-semibold">
                Isolated Scenario Sandbox — Live Worksite Dataset Unmodified
              </div>
              <p className="mt-0.5 opacity-85">
                Simulations clone the active worksite state and rerun the deterministic recovery engine and independent validator.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyPreset('heat')}
              className="rounded border border-cyan-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-cyan-50 dark:border-cyan-800 dark:bg-slate-900 dark:text-slate-100"
            >
              Heat Halt
            </button>
            <button
              type="button"
              onClick={() => applyPreset('paver')}
              className="rounded border border-cyan-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-cyan-50 dark:border-cyan-800 dark:bg-slate-900 dark:text-slate-100"
            >
              Paver Breakdown
            </button>
            <button
              type="button"
              onClick={() => applyPreset('shortage')}
              className="rounded border border-cyan-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-cyan-50 dark:border-cyan-800 dark:bg-slate-900 dark:text-slate-100"
            >
              Crew Shortage
            </button>
            <button
              type="button"
              onClick={() => applyPreset('compound')}
              className="rounded border border-cyan-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-cyan-50 dark:border-cyan-800 dark:bg-slate-900 dark:text-slate-100"
            >
              Compound Crisis
            </button>
          </div>
        </div>
      </div>

      {/* Configurator + Results Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Panel */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setCommittedConfig({ ...config });
          }}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Disruption Parameters
            </h2>
            <button
              type="button"
              onClick={() => {
                setConfig(DEFAULT_SIM_CONFIG);
                setCommittedConfig(DEFAULT_SIM_CONFIG);
              }}
              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          </div>

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">Scenario Name</span>
            <input
              type="text"
              value={config.name}
              onChange={(e) => setConfig({ ...config, name: e.target.value })}
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="block">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Thermal Restriction Escalation
            </span>
            <select
              value={config.heatSeverityShift}
              onChange={(e) =>
                setConfig({
                  ...config,
                  heatSeverityShift: e.target.value as SimulationConfig['heatSeverityShift'],
                })
              }
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="none">No Additional Heat Escalation</option>
              <option value="elevated-afternoon">Extended Afternoon Elevated (11:00–18:00)</option>
              <option value="severe-all-day">Prolonged Severe Heat Advisory (09:00–19:00)</option>
              <option value="afternoon-halt">Emergency Afternoon Work Halt (12:00–18:00)</option>
            </select>
          </label>

          <div>
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Equipment Breakdowns
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {projectState.equipment.map((eq) => {
                const checked = config.breakdownEquipmentIds.includes(eq.id);
                return (
                  <label key={eq.id} className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...config.breakdownEquipmentIds, eq.id]
                          : config.breakdownEquipmentIds.filter((x) => x !== eq.id);
                        setConfig({ ...config, breakdownEquipmentIds: next });
                      }}
                    />
                    {eq.code} ({eq.type})
                  </label>
                );
              })}
            </div>
            {config.breakdownEquipmentIds.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Outage Start Slot (0–47)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={47}
                    value={config.breakdownStartSlot}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        breakdownStartSlot: Math.max(0, Math.min(47, Number(e.target.value) || 0)),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Outage End Slot (1–48)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={config.breakdownEndSlot}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        breakdownEndSlot: Math.max(1, Math.min(48, Number(e.target.value) || 1)),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Workforce Shortage (Count)
              </span>
              <input
                type="number"
                min={0}
                max={12}
                value={config.unavailableWorkerCount}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    unavailableWorkerCount: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700 dark:text-slate-300">Affected Crew</span>
              <select
                value={config.unavailableCrew}
                onChange={(e) => setConfig({ ...config, unavailableCrew: e.target.value })}
                className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="All">All Crews</option>
                {Array.from(new Set(projectState.workers.map((w) => w.crew))).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Delayed Activity
              </span>
              <select
                value={config.delayedTaskId ?? ''}
                onChange={(e) =>
                  setConfig({ ...config, delayedTaskId: e.target.value || null })
                }
                className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">None</option>
                {projectState.tasks
                  .filter((t) => t.status !== 'Completed')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {t.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Delay Duration (h)
              </span>
              <input
                type="number"
                min={0}
                max={16}
                value={config.delayedTaskExtraHours}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    delayedTaskExtraHours: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={config.extraDemandTask}
              onChange={(e) => setConfig({ ...config, extraDemandTask: e.target.checked })}
            />
            Inject Surge Activity (+1 Emergency Shoulder Milling &amp; Haul Task)
          </label>

          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-cyan-600"
          >
            <Play className="h-3.5 w-3.5" />
            Run Scenario Simulation
          </button>
        </form>

        {/* Simulation Outcomes */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Simulated Impact: {outcome.config.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Side-by-side comparison vs. current live schedule ({baseRes.strategyName}).
                </p>
              </div>
              <select
                aria-label="Comparison strategy"
                value={focusStrategy}
                onChange={(e) => setFocusStrategy(e.target.value as RecoveryStrategyId)}
                className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="balanced">Balanced Recovery</option>
                <option value="deadline">Deadline Recovery</option>
                <option value="cost">Cost-Efficient Recovery</option>
                <option value="stability">Workforce Stability</option>
              </select>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Tasks Completed/Sched</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                  {outcome.impactSummary.simulatedScheduled}/{simRes.metrics.totalTasks}
                </div>
                <div className="text-[11px] text-slate-500">
                  Base: {outcome.impactSummary.baselineScheduled}/{baseRes.metrics.totalTasks}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">CP Delay Delta</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  {outcome.impactSummary.additionalDelayHours >= 0
                    ? `+${outcome.impactSummary.additionalDelayHours}h`
                    : `${outcome.impactSummary.additionalDelayHours}h`}
                </div>
                <div className="text-[11px] text-slate-500">
                  Simulated: +{simRes.metrics.criticalPathDelayHours}h
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Cost Delta</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                  {outcome.impactSummary.costDelta >= 0
                    ? `+$${outcome.impactSummary.costDelta.toLocaleString()}`
                    : `-$${Math.abs(outcome.impactSummary.costDelta).toLocaleString()}`}
                </div>
                <div className="text-[11px] text-slate-500">
                  Total: ${simRes.metrics.estimatedTotalCost.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Newly Deferred</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-red-600 dark:text-red-400">
                  {outcome.impactSummary.newlyDeferredTaskIds.length}
                </div>
                <div className="text-[11px] text-slate-500">
                  Total deferred: {simRes.metrics.deferredTasks}
                </div>
              </div>
            </div>

            <div className="mt-5 h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={comparisonChart} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="strategy" tick={{ fontSize: 10, fill: '#64748b' }} />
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
                  <Bar
                    dataKey="baselineScheduled"
                    name="Baseline Scheduled"
                    fill="#94a3b8"
                    radius={[2, 2, 0, 0]}
                  />
                  <Bar
                    dataKey="simulatedScheduled"
                    name="Simulated Scheduled"
                    fill="#0891b2"
                    radius={[2, 2, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Simulated Deferred Activities &amp; Constraint Diagnostics
            </h3>
            {simRes.deferred.length === 0 ? (
              <p className="mt-2 text-xs text-teal-700 dark:text-teal-400">
                All activities remain schedulable under this simulated disruption while preserving mandatory worker protections.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {simRes.deferred.map((d) => {
                  const t = taskMap.get(d.taskId);
                  return (
                    <div key={d.taskId} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          <span className="font-mono text-cyan-700 dark:text-cyan-400">
                            {t?.code ?? d.taskId}
                          </span>{' '}
                          · {t?.name}
                        </span>
                        <span className="font-medium text-red-600 dark:text-red-400">
                          {d.category}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">
                        {d.reasons.join(' ')}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
