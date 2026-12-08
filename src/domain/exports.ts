import { formatSlotShort } from './timeUtils.ts';
import type {
  ProjectState,
  ScheduleResult,
  SupervisorDecision,
} from './types.ts';

const NUMERIC_LITERAL_RE = /^-?\d+(?:\.\d+)?$/;
const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

export const PROTOTYPE_LIMITATIONS = [
  'Bounded heuristic scheduler prioritizes valid constraint satisfaction within bounded search steps and does not claim mathematical global optimality.',
  'Validation checks configured operational rules only and does not constitute certified occupational heat-safety compliance.',
  'Default project HWY-I95-S4 and policy thresholds represent synthetic demonstration data until replaced by site-verified engineering parameters.',
  'Unauthenticated visitor workspaces persist per browser session in server memory; durable multi-instance cloud retention requires an external managed database.',
];

export function escapeCsv(value: string | number | boolean): string {
  const str = String(value);
  const safe =
    typeof value === 'number' || NUMERIC_LITERAL_RE.test(str)
      ? str
      : FORMULA_TRIGGER_RE.test(str)
      ? `'${str}`
      : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateScheduleCsv(
  state: ProjectState,
  result: ScheduleResult
): string {
  const headers = [
    'Task Code',
    'Task Name',
    'Zone',
    'Status',
    'Priority',
    'Workload',
    'Critical Path',
    'Scheduled Start',
    'Scheduled End',
    'Active Hours',
    'Rest Hours',
    'Delay vs Baseline (h)',
    'Assigned Crew',
    'Assigned Equipment',
    'Estimated Cost ($)',
    'Deferral Reason',
  ];

  const rows: string[][] = [headers];
  const zoneMap = new Map(state.zones.map((z) => [z.id, z]));
  const workerMap = new Map(state.workers.map((w) => [w.id, w]));
  const equipMap = new Map(state.equipment.map((e) => [e.id, e]));
  const assignMap = new Map(result.assignments.map((a) => [a.taskId, a]));
  const deferMap = new Map(result.deferred.map((d) => [d.taskId, d]));

  for (const task of state.tasks) {
    const a = assignMap.get(task.id);
    const d = deferMap.get(task.id);
    const zoneName = zoneMap.get(task.zoneId)?.code ?? task.zoneId;

    if (a) {
      const crewStr = a.assignedWorkerIds
        .map((id) => workerMap.get(id)?.code ?? id)
        .join('; ');
      const eqStr = a.assignedEquipmentIds
        .map((id) => equipMap.get(id)?.code ?? id)
        .join('; ');
      rows.push([
        task.code,
        task.name,
        zoneName,
        task.status === 'Completed' ? 'Completed' : 'Scheduled',
        task.priority,
        task.workload,
        a.isCriticalPath ? 'Yes' : 'No',
        formatSlotShort(a.startSlot),
        formatSlotShort(a.endSlot),
        String(a.activeSlots.length),
        String(a.restSlots.length),
        String(a.delayVsBaselineHours),
        crewStr,
        eqStr || 'None',
        String(a.estimatedCost),
        '',
      ]);
    } else if (d) {
      rows.push([
        task.code,
        task.name,
        zoneName,
        'Deferred',
        task.priority,
        task.workload,
        'N/A',
        'Deferred',
        'Deferred',
        '0',
        '0',
        'N/A',
        '',
        '',
        '0',
        `${d.category}: ${d.reasons.join(' ')}`,
      ]);
    }
  }

  // Calculated results, input assumptions, validation status & limitations footer
  rows.push([]);
  rows.push(['Report Section', 'Metric / Parameter', 'Value']);
  rows.push(['Calculated Results', 'Project', `${state.projectCode} — ${state.projectName}`]);
  rows.push(['Calculated Results', 'Strategy', result.strategyName]);
  rows.push([
    'Calculated Results',
    'Task Completion',
    `${result.metrics.completedTasks + result.metrics.scheduledTasks}/${result.metrics.totalTasks} (${result.metrics.deferredTasks} deferred)`,
  ]);
  rows.push([
    'Calculated Results',
    'Projected Completion / CP Delay',
    `${formatSlotShort(result.metrics.projectedCompletionSlot)} (+${result.metrics.criticalPathDelayHours}h)`,
  ]);
  rows.push([
    'Calculated Results',
    'Estimated Operational Cost',
    `$${result.metrics.estimatedTotalCost} (baseline $${result.metrics.baselineEstimatedCost})`,
  ]);
  rows.push([
    'Calculated Results',
    'Resource Utilization',
    `Labor ${result.metrics.laborUtilizationPct}% | Equipment ${result.metrics.equipmentUtilizationPct}%`,
  ]);
  rows.push(['Calculated Results', 'Engine Execution Time (ms)', String(result.metrics.executionTimeMs)]);
  rows.push(['Validation Status', 'Status Label', result.validation.statusLabel]);
  rows.push(['Validation Status', 'Error Violations', String(result.metrics.constraintViolationsCount)]);
  rows.push([
    'Input Assumptions',
    'Allowed Work Window',
    `${String(state.policy.allowedWorkWindowStartHour).padStart(2, '0')}:00 - ${String(state.policy.allowedWorkWindowEndHour).padStart(2, '0')}:00`,
  ]);
  rows.push([
    'Input Assumptions',
    'Off-Peak Cost Multiplier',
    `${state.policy.offPeakCostMultiplier}x`,
  ]);
  rows.push([
    'Input Assumptions',
    'Operational Policy Basis',
    `${state.policy.policyName} (Synthetic Demo: ${state.policy.isSyntheticDemoPolicy ? 'Yes' : 'No'})`,
  ]);
  for (const lim of PROTOTYPE_LIMITATIONS) {
    rows.push(['Prototype Limitation', 'Notice', lim]);
  }

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
}

export function generateComparisonReportJson(
  state: ProjectState,
  results: ScheduleResult[],
  decisions: SupervisorDecision[]
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      project: {
        code: state.projectCode,
        name: state.projectName,
        isSyntheticDemoPolicy: state.policy.isSyntheticDemoPolicy,
        governanceNotice:
          'Constraint validation only — requires qualified human supervisor approval; not an occupational safety certification.',
      },
      inputAssumptions: {
        horizonDays: state.horizonDays,
        totalSlots: state.totalSlots,
        allowedWorkWindow: `${String(state.policy.allowedWorkWindowStartHour).padStart(2, '0')}:00-${String(state.policy.allowedWorkWindowEndHour).padStart(2, '0')}:00`,
        offPeakCostMultiplier: state.policy.offPeakCostMultiplier,
        policyName: state.policy.policyName,
        resourceCounts: {
          zones: state.zones.length,
          workers: state.workers.length,
          equipment: state.equipment.length,
          tasks: state.tasks.length,
          observations: state.observations.length,
        },
        activeDisruptionObservations: state.observations.filter(
          (o) => o.restrictionTier !== 'Standard' || o.source === 'Missing'
        ).length,
      },
      prototypeLimitations: PROTOTYPE_LIMITATIONS,
      strategies: results.map((r) => ({
        variantId: r.variantId,
        strategyName: r.strategyName,
        metrics: r.metrics,
        searchStepsUsed: r.searchStepsUsed,
        searchBudgetExhausted: r.searchBudgetExhausted,
        validation: {
          isValid: r.validation.isValid,
          requiresHumanReview: r.validation.requiresHumanReview,
          statusLabel: r.validation.statusLabel,
          missingDataDetected: r.validation.missingDataDetected,
          violationsCount: r.validation.violations.length,
          violations: r.validation.violations,
        },
        deferred: r.deferred,
        assignments: r.assignments,
      })),
      supervisorDecisions: decisions,
    },
    null,
    2
  );
}
