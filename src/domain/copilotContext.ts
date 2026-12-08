import { formatSlotShort } from './timeUtils.ts';
import type {
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
} from './types.ts';

export interface CopilotContextPayload {
  projectName: string;
  projectCode: string;
  activeStrategyId: RecoveryStrategyId;
  activeStrategy: ScheduleResult;
  comparisons: Array<{
    variantId: string;
    strategyName: string;
    scheduledTasks: number;
    deferredTasks: number;
    criticalPathDelayHours: number;
    totalDelayHours: number;
    estimatedTotalCost: number;
    laborUtilizationPct: number;
    equipmentUtilizationPct: number;
    crewReassignments: number;
    executionTimeMs: number;
    isValid: boolean;
    statusLabel: string;
  }>;
  criticalPathTaskCodes: string[];
  activeRestrictionsSummary: string[];
  deferredDetails: Array<{
    taskCode: string;
    taskName: string;
    category: string;
    reasons: string[];
  }>;
  rescheduledDetails: Array<{
    taskCode: string;
    taskName: string;
    baselineStart: string;
    newStart: string;
    newEnd: string;
    delayHours: number;
    crewChanges: number;
  }>;
  validationSummary: {
    isValid: boolean;
    statusLabel: string;
    missingDataDetected: boolean;
    violationsCount: number;
    sampleViolations: string[];
  };
}

export function buildCopilotContext(
  state: ProjectState,
  activeStrategyId: RecoveryStrategyId,
  results: {
    original: ScheduleResult;
    firstFeasible: ScheduleResult;
    strategies: Record<RecoveryStrategyId, ScheduleResult>;
  },
  criticalPathIds: string[]
): CopilotContextPayload {
  const activeStrategy = results.strategies[activeStrategyId];
  const taskMap = new Map(state.tasks.map((t) => [t.id, t]));
  const zoneMap = new Map(state.zones.map((z) => [z.id, z]));

  const allResults = [
    results.original,
    results.firstFeasible,
    results.strategies.deadline,
    results.strategies.cost,
    results.strategies.stability,
    results.strategies.balanced,
  ];

  const comparisons = allResults.map((r) => ({
    variantId: r.variantId,
    strategyName: r.strategyName,
    scheduledTasks: r.metrics.scheduledTasks,
    deferredTasks: r.metrics.deferredTasks,
    criticalPathDelayHours: r.metrics.criticalPathDelayHours,
    totalDelayHours: r.metrics.totalDelayHours,
    estimatedTotalCost: r.metrics.estimatedTotalCost,
    laborUtilizationPct: r.metrics.laborUtilizationPct,
    equipmentUtilizationPct: r.metrics.equipmentUtilizationPct,
    crewReassignments: r.metrics.crewReassignments,
    executionTimeMs: r.metrics.executionTimeMs,
    isValid: r.validation.isValid,
    statusLabel: r.validation.statusLabel,
  }));

  const criticalPathTaskCodes = criticalPathIds.map(
    (id) => taskMap.get(id)?.code ?? id
  );

  const activeRestrictionsSummary = state.observations
    .filter((o) => o.restrictionTier !== 'Standard' || o.source === 'Missing')
    .map((o) => {
      const zCode = zoneMap.get(o.zoneId)?.code ?? o.zoneId;
      return `${zCode} (${formatSlotShort(o.startSlot)}–${formatSlotShort(o.endSlot)}): ${o.restrictionTier} [${o.source}]`;
    });

  const deferredDetails = activeStrategy.deferred.map((d) => {
    const t = taskMap.get(d.taskId);
    return {
      taskCode: t?.code ?? d.taskId,
      taskName: t?.name ?? d.taskId,
      category: d.category,
      reasons: d.reasons,
    };
  });

  const rescheduledDetails = activeStrategy.assignments
    .filter((a) => {
      const t = taskMap.get(a.taskId);
      return t && t.status !== 'Completed' && (a.delayVsBaselineHours !== 0 || a.crewChangesCount > 0);
    })
    .slice(0, 10)
    .map((a) => {
      const t = taskMap.get(a.taskId)!;
      return {
        taskCode: t.code,
        taskName: t.name,
        baselineStart: formatSlotShort(t.baselineStartSlot),
        newStart: formatSlotShort(a.startSlot),
        newEnd: formatSlotShort(a.endSlot),
        delayHours: a.delayVsBaselineHours,
        crewChanges: a.crewChangesCount,
      };
    });

  return {
    projectName: state.projectName,
    projectCode: state.projectCode,
    activeStrategyId,
    activeStrategy,
    comparisons,
    criticalPathTaskCodes,
    activeRestrictionsSummary,
    deferredDetails,
    rescheduledDetails,
    validationSummary: {
      isValid: activeStrategy.validation.isValid,
      statusLabel: activeStrategy.validation.statusLabel,
      missingDataDetected: activeStrategy.validation.missingDataDetected,
      violationsCount: activeStrategy.validation.violations.length,
      sampleViolations: activeStrategy.validation.violations
        .slice(0, 5)
        .map((v) => `[${v.severity}] ${v.message}`),
    },
  };
}

export function buildDeterministicCopilotResponse(
  prompt: string,
  mode: 'qa' | 'briefing',
  ctx: CopilotContextPayload
): string {
  const m = ctx.activeStrategy.metrics;
  const q = prompt.toLowerCase();

  if (mode === 'briefing') {
    const lines: string[] = [
      `SUPERVISOR OPERATIONAL BRIEFING — ${ctx.projectName} (${ctx.projectCode})`,
      `Selected Recovery Plan: ${ctx.activeStrategy.strategyName}`,
      `Validation Status: ${ctx.validationSummary.statusLabel}`,
      '',
      '1. Schedule & Resource Summary',
      `- Completed Work: ${m.completedTasks} task(s) | Recovered & Scheduled: ${m.scheduledTasks} task(s) | Deferred: ${m.deferredTasks} task(s).`,
      `- Projected Completion: ${formatSlotShort(m.projectedCompletionSlot)} (Critical-Path Delay: +${m.criticalPathDelayHours}h vs. original baseline ${formatSlotShort(m.baselineCompletionSlot)}).`,
      `- Estimated Cost: $${m.estimatedTotalCost.toLocaleString()} (Baseline: $${m.baselineEstimatedCost.toLocaleString()}) | Labor Utilization: ${m.laborUtilizationPct}% | Equipment Utilization: ${m.equipmentUtilizationPct}%.`,
      '',
      '2. Active Restrictions & Critical Chain',
      `- Critical-Path Activities: ${ctx.criticalPathTaskCodes.join(', ') || 'None'}`,
      ...ctx.activeRestrictionsSummary.slice(0, 5).map((r) => `- ${r}`),
      '',
      '3. Deferred & Rescheduled Impacts',
    ];

    if (ctx.deferredDetails.length === 0) {
      lines.push('- No activities were deferred under this plan.');
    } else {
      for (const d of ctx.deferredDetails) {
        lines.push(`- DEFERRED ${d.taskCode} (${d.taskName}) [${d.category}]: ${d.reasons.join(' ')}`);
      }
    }

    for (const r of ctx.rescheduledDetails.slice(0, 5)) {
      lines.push(
        `- SHIFTED ${r.taskCode} (${r.taskName}): ${r.baselineStart} -> ${r.newStart} (${r.delayHours >= 0 ? `+${r.delayHours}` : r.delayHours}h, ${r.crewChanges} crew change(s)).`
      );
    }

    lines.push(
      '',
      '4. Governance & Non-Binding Next Steps',
      '- Mandatory worker heat restrictions and recovery periods remain enforced and cannot be relaxed.',
      '- Constraint validation checks configured project parameters only and is not an occupational safety certification. Qualified supervisor verification of on-site measurements is required prior to shift execution.'
    );
    return lines.join('\n');
  }

  if (q.includes('defer') || q.includes('why') || q.includes('block') || q.includes('miss')) {
    if (ctx.deferredDetails.length === 0) {
      return `Under ${ctx.activeStrategy.strategyName}, zero activities were deferred. ${ctx.rescheduledDetails.length} active task(s) were shifted out of restricted thermal windows (total delay ${m.totalDelayHours}h, critical-path delay +${m.criticalPathDelayHours}h). Supervisor review is required before execution.`;
    }
    const details = ctx.deferredDetails
      .map((d) => `• ${d.taskCode} (${d.taskName}) — ${d.category}: ${d.reasons.join(' ')}`)
      .join('\n');
    return `Under ${ctx.activeStrategy.strategyName}, ${ctx.deferredDetails.length} task(s) could not be scheduled without violating mandatory constraints:\n${details}\n\nMandatory heat restrictions and recovery periods were strictly preserved.`;
  }

  if (q.includes('compar') || q.includes('strateg') || q.includes('cost') || q.includes('trade')) {
    const rows = ctx.comparisons
      .filter((c) => c.variantId !== 'original')
      .map(
        (c) =>
          `• ${c.strategyName}: ${c.scheduledTasks} scheduled, ${c.deferredTasks} deferred, +${c.criticalPathDelayHours}h CP delay, $${c.estimatedTotalCost.toLocaleString()} cost, ${c.crewReassignments} crew reassignments.`
      )
      .join('\n');
    return `Strategy Comparison (calculated under identical mandatory constraints):\n${rows}\n\nNote: If multiple strategies show identical numbers, the current constraints leave the same Pareto outcome across those objectives. Final selection requires supervisor approval.`;
  }

  return `${ctx.activeStrategy.strategyName} schedules ${m.scheduledTasks} active tasks (${m.completedTasks} already completed, ${m.deferredTasks} deferred) with +${m.criticalPathDelayHours}h critical-path delay and $${m.estimatedTotalCost.toLocaleString()} estimated cost. Validation status: ${ctx.validationSummary.statusLabel}. ${
    ctx.deferredDetails.length > 0
      ? `Deferred: ${ctx.deferredDetails.map((d) => `${d.taskCode} (${d.category})`).join(', ')}.`
      : 'All active tasks fit within configured heat and resource constraints.'
  } Human supervisor verification is required before release.`;
}
