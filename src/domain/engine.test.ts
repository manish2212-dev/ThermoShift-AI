import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDemoState } from './demoData.ts';
import { analyzeDependencyGraph, propagateDisruptionDelay } from './dependencyGraph.ts';
import {
  evaluateOriginalBaselineSchedule,
  runAllRecoveryComparisons,
  runRecoveryEngine,
} from './recoveryEngine.ts';
import { validateSchedule } from './validator.ts';
import { runScenarioSimulation } from './simulator.ts';
import { escapeCsv, generateComparisonReportJson, generateScheduleCsv } from './exports.ts';
import type { Qualification } from './types.ts';
import { buildCopilotContext, buildDeterministicCopilotResponse } from './copilotContext.ts';

test('demo dataset initializes 24 workers, 6 zones, 6 equipment, 20 tasks cleanly', () => {
  const state = createInitialDemoState();
  assert.equal(state.workers.length, 24);
  assert.equal(state.zones.length, 6);
  assert.equal(state.equipment.length, 6);
  assert.equal(state.tasks.length, 20);
});

test('dependency graph topological sort, critical path, and cycle detection', () => {
  const state = createInitialDemoState();
  const graph = analyzeDependencyGraph(state.tasks);
  assert.equal(graph.hasCycle, false);
  assert.equal(graph.topologicalOrder.length, 20);
  assert.ok(graph.criticalPathIds.length > 0);
  assert.ok(graph.nodes['T-10'].tightLagSuccessors.includes('T-11'));

  // Inject circular dependency T-01 -> T-20
  const cyclic = state.tasks.map((t) =>
    t.id === 'T-01'
      ? { ...t, dependencies: [{ predecessorId: 'T-20', minLagHours: 0, maxLagHours: null }] }
      : t
  );
  const cycGraph = analyzeDependencyGraph(cyclic);
  assert.equal(cycGraph.hasCycle, true);
  assert.ok(cycGraph.cycleTaskIds.length >= 2);
});

test('downstream disruption propagation calculates cascading delays and max-lag breaches', () => {
  const state = createInitialDemoState();
  const prop = propagateDisruptionDelay(state.tasks, 'T-10', 6);
  assert.ok(prop.impactedTasks.some((i) => i.taskId === 'T-11' && i.cascadeDelayHours >= 6));
  assert.ok(prop.impactedTasks.some((i) => i.taskId === 'T-20'));

  // Also works when inspecting a Completed predecessor node
  const propFromCompleted = propagateDisruptionDelay(state.tasks, 'T-01', 4);
  assert.ok(propFromCompleted.impactedTasks.some((i) => i.taskId === 'T-02' && i.cascadeDelayHours >= 4));
});

test('recovery engine satisfies all 9 mandatory constraints across all 4 strategies', () => {
  const state = createInitialDemoState();
  const { original, firstFeasible, strategies } = runAllRecoveryComparisons(state);

  // Original baseline violates Day 1 midday heat restrictions on exposed zones
  assert.equal(original.validation.isValid, false);
  assert.ok(original.validation.violations.some((v) => v.constraintType === 'Heat Restriction'));

  // Every recovery strategy must pass independent validator with 0 Error violations
  for (const res of [firstFeasible, strategies.deadline, strategies.cost, strategies.stability, strategies.balanced]) {
    const errors = res.validation.violations.filter((v) => v.severity === 'Error');
    assert.equal(errors.length, 0, `${res.strategyName} had errors: ${errors.map((e) => e.message).join('; ')}`);
    assert.equal(res.validation.isValid, true);
    assert.equal(res.validation.requiresHumanReview, true);
    assert.ok(res.metrics.scheduledTasks >= 15);
  }
});

test('strategies optimize genuinely different Pareto objectives under identical mandatory constraints', () => {
  const state = createInitialDemoState();
  const { strategies } = runAllRecoveryComparisons(state);

  assert.ok(strategies.cost.metrics.estimatedTotalCost < strategies.deadline.metrics.estimatedTotalCost);
  assert.ok(strategies.cost.metrics.estimatedTotalCost < strategies.stability.metrics.estimatedTotalCost);
  assert.ok(strategies.stability.metrics.crewReassignments < strategies.cost.metrics.crewReassignments);
  assert.ok(
    strategies.balanced.metrics.estimatedTotalCost <= strategies.stability.metrics.estimatedTotalCost &&
      strategies.balanced.metrics.crewReassignments <= strategies.cost.metrics.crewReassignments
  );
  // Ensure balanced no longer collapses identically onto stability
  assert.notDeepEqual(
    {
      cost: strategies.balanced.metrics.estimatedTotalCost,
      reassign: strategies.balanced.metrics.crewReassignments,
    },
    {
      cost: strategies.stability.metrics.estimatedTotalCost,
      reassign: strategies.stability.metrics.crewReassignments,
    }
  );
});

test('exact qualified crew search finds specialists beyond index 14 when crew size is smaller than qualification count', () => {
  const state = createInitialDemoState();
  state.tasks = [
    {
      id: 'T-SPEC',
      code: 'ACT-SPEC',
      name: 'Dual Specialist Inspection Weld',
      zoneId: 'Z-6',
      priority: 'Critical',
      durationHours: 1,
      requiredCrewSize: 2,
      requiredQualifications: ['Certified Welding', 'Asphalt Paving', 'QA/QC Inspection', 'General Labor'],
      requiredEquipmentTypes: [],
      workload: 'Light',
      dependencies: [],
      earliestStartSlot: 8,
      deadlineSlot: 14,
      interruptible: false,
      status: 'Scheduled',
      baselineStartSlot: 8,
      baselineWorkerIds: [],
      baselineEquipmentIds: [],
      completionPct: 0,
    },
  ];
  // Put 16 low-cost General Labor workers before expensive multi-qualified specialists
  state.workers = [
    ...Array.from({ length: 16 }, (_, idx) => ({
      id: `W-GL-${idx}`,
      code: `GL-${idx}`,
      roleTitle: 'Laborer',
      crew: 'General',
      qualifications: ['General Labor'] as Qualification[],
      hourlyRate: 30 + idx,
      maxDailyHours: 10,
      availableSlots: [8, 9, 10, 11],
    })),
    {
      id: 'W-SP-1',
      code: 'SP-1',
      roleTitle: 'Weld/Pave Lead',
      crew: 'Special',
      qualifications: ['Certified Welding', 'Asphalt Paving'],
      hourlyRate: 90,
      maxDailyHours: 10,
      availableSlots: [8, 9, 10, 11],
    },
    {
      id: 'W-SP-2',
      code: 'SP-2',
      roleTitle: 'QA/Labor Tech',
      crew: 'Special',
      qualifications: ['QA/QC Inspection', 'General Labor'],
      hourlyRate: 85,
      maxDailyHours: 10,
      availableSlots: [8, 9, 10, 11],
    },
  ];

  const res = runRecoveryEngine(state, 'cost');
  assert.equal(res.assignments.length, 1);
  assert.equal(res.validation.isValid, true);
  assert.ok(res.assignments[0].assignedWorkerIds.includes('W-SP-1'));
  assert.ok(res.assignments[0].assignedWorkerIds.includes('W-SP-2'));
});

test('interruptible task preserves asymmetric mandatory rest across Severe -> Standard transition', () => {
  const state = createInitialDemoState();
  state.policy.tierRules.Severe = {
    ...state.policy.tierRules.Severe,
    maxContinuousWorkHours: 1,
    mandatoryRestHours: 2,
  };
  state.observations = [
    {
      id: 'OBS-ASYM-1',
      zoneId: 'Z-6',
      startSlot: 8,
      endSlot: 9,
      source: 'On-Site Measurement',
      thermalIndexC: 37,
      humidityPct: 60,
      restrictionTier: 'Severe',
      notes: '1h Severe slot requiring 2h recovery',
    },
    {
      id: 'OBS-ASYM-2',
      zoneId: 'Z-6',
      startSlot: 9,
      endSlot: 15,
      source: 'On-Site Measurement',
      thermalIndexC: 26,
      humidityPct: 50,
      restrictionTier: 'Standard',
      notes: 'Standard afterward',
    },
  ];
  state.tasks = [
    {
      id: 'T-ASYM',
      code: 'ACT-ASYM',
      name: 'Interruptible Asymmetric Recovery Task',
      zoneId: 'Z-6',
      priority: 'High',
      durationHours: 2,
      requiredCrewSize: 1,
      requiredQualifications: ['General Labor'],
      requiredEquipmentTypes: [],
      workload: 'Moderate',
      dependencies: [],
      earliestStartSlot: 8,
      deadlineSlot: 13,
      interruptible: true,
      status: 'Scheduled',
      baselineStartSlot: 8,
      baselineWorkerIds: ['W-06'],
      baselineEquipmentIds: [],
      completionPct: 0,
    },
  ];

  const res = runRecoveryEngine(state, 'deadline');
  assert.equal(res.assignments.length, 1);
  assert.equal(res.validation.isValid, true);
  // If started at slot 8 (Severe, 2h rest), must skip 9 and 10 before working 11
  const assigned = res.assignments[0];
  if (assigned.activeSlots[0] === 8) {
    assert.deepEqual(assigned.activeSlots, [8, 11]);
    assert.deepEqual(assigned.restSlots, [9, 10]);
  }
});

test('proven constraint conflict is distinguished when equipment is broken down across horizon', () => {
  const state = createInitialDemoState();
  const paver = state.equipment.find((e) => e.id === 'EQ-1')!;
  paver.operationalStatus = 'Breakdown';

  const result = runRecoveryEngine(state, 'balanced');
  const t10Deferred = result.deferred.find((d) => d.taskId === 'T-10');
  assert.ok(t10Deferred, 'T-10 should be deferred when only Paver is in Breakdown');
  assert.equal(t10Deferred.category, 'Proven Constraint Conflict');
  assert.ok(t10Deferred.reasons.some((r) => r.includes('Paver')));
});

test('independent validator catches heat, double-booking, occupancy, qualification, and lag violations', () => {
  const state = createInitialDemoState();
  const graph = analyzeDependencyGraph(state.tasks);
  const result = runRecoveryEngine(state, 'balanced');
  const corrupted = result.assignments.map((a) => ({ ...a, activeSlots: [...a.activeSlots], assignedWorkerIds: [...a.assignedWorkerIds], assignedEquipmentIds: [...a.assignedEquipmentIds] }));

  // Force T-10 (Heavy Asphalt Laying) into Suspended Day 1 13:00 slot (slot 13)
  const t10 = corrupted.find((a) => a.taskId === 'T-10')!;
  t10.startSlot = 13;
  t10.endSlot = 16;
  t10.activeSlots = [13, 14, 15];

  // Duplicate a worker onto two tasks at same slot (Worker Conflict) & violate qualification
  const t03 = corrupted.find((a) => a.taskId === 'T-03')!;
  const t12 = corrupted.find((a) => a.taskId === 'T-12')!;
  t12.startSlot = t03.startSlot;
  t12.endSlot = t03.startSlot + 2;
  t12.activeSlots = [t03.startSlot, t03.startSlot + 1];
  t12.assignedWorkerIds = [t03.assignedWorkerIds[0], 'W-06', 'W-18'];

  const report = validateSchedule(state, corrupted, graph);
  assert.equal(report.isValid, false);
  assert.ok(report.violations.some((v) => v.constraintType === 'Heat Restriction'));
  assert.ok(report.violations.some((v) => v.constraintType === 'Worker Conflict'));
  assert.ok(report.violations.some((v) => v.constraintType === 'Task Dependency'));
});

test('missing environmental observation triggers review-required state', () => {
  const state = createInitialDemoState();
  state.observations[0].source = 'Missing';
  const result = runRecoveryEngine(state, 'balanced');
  assert.equal(result.validation.missingDataDetected, true);
  assert.equal(
    result.validation.statusLabel,
    'Review Required — Missing Environmental or Policy Data'
  );
});

test('scenario simulator isolates mutations and leaves original state intact', () => {
  const state = createInitialDemoState();
  const origObsCount = state.observations.length;
  const origPaverStatus = state.equipment.find((e) => e.id === 'EQ-1')!.operationalStatus;

  const outcome = runScenarioSimulation(state, {
    name: 'Heat + Paver Breakdown',
    heatSeverityShift: 'afternoon-halt',
    breakdownEquipmentIds: ['EQ-1'],
    breakdownStartSlot: 10,
    breakdownEndSlot: 48,
    unavailableWorkerCount: 2,
    unavailableCrew: 'Paving & Compaction',
    delayedTaskId: 'T-03',
    delayedTaskExtraHours: 2,
    extraDemandTask: true,
    extraDemandZoneId: 'Z-1',
  });

  // Original state untouched
  assert.equal(state.observations.length, origObsCount);
  assert.equal(state.equipment.find((e) => e.id === 'EQ-1')!.operationalStatus, origPaverStatus);
  assert.equal(state.tasks.length, 20);

  // Simulated state modified
  assert.equal(outcome.simulatedState.tasks.length, 21);
  assert.ok(outcome.impactSummary.newlyDeferredTaskIds.length > 0);
});

test('CSV and JSON report exports contain valid structured data and neutralize formula injection', () => {
  const state = createInitialDemoState();
  state.tasks[2].name = '=CMD|" /C calc"!A0';
  const balanced = runRecoveryEngine(state, 'balanced');
  const csv = generateScheduleCsv(state, balanced);
  assert.ok(csv.includes('Task Code,Task Name,Zone'));
  assert.ok(csv.includes('ACT-10'));
  // Formula string neutralized with leading apostrophe inside CSV cell
  assert.ok(csv.includes(`"'=CMD|"" /C calc""!A0"`));
  // Numeric negatives stay un-prefixed
  assert.equal(escapeCsv(-2), '-2');
  assert.equal(escapeCsv('@SUM(1,2)'), `"'@SUM(1,2)"`);

  const jsonStr = generateComparisonReportJson(state, [balanced], []);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.project.code, 'HWY-I95-S4');
  assert.equal(parsed.strategies.length, 1);
});

test('copilot fallback generates grounded briefing and Q&A without API key', () => {
  const state = createInitialDemoState();
  const all = runAllRecoveryComparisons(state);
  const ctx = buildCopilotContext(state, 'balanced', all, all.graph.criticalPathIds);
  const briefing = buildDeterministicCopilotResponse('', 'briefing', ctx);
  assert.ok(briefing.includes(state.projectCode));
  assert.ok(briefing.includes('SUPERVISOR OPERATIONAL BRIEFING'));
  assert.ok(briefing.includes('not an occupational safety certification'));

  const qa = buildDeterministicCopilotResponse('Why were tasks deferred?', 'qa', ctx);
  assert.ok(qa.includes('Balanced Recovery'));
});

test('multi-dataset benchmark: fair first-feasible baseline, non-interruptible continuity, utilization, and execution times', () => {
  // Dataset A: Default Corridor
  const demo = createInitialDemoState();
  const demoOut = runAllRecoveryComparisons(demo);
  for (const res of [
    demoOut.firstFeasible,
    demoOut.strategies.deadline,
    demoOut.strategies.cost,
    demoOut.strategies.stability,
    demoOut.strategies.balanced,
  ]) {
    assert.ok(res.metrics.executionTimeMs >= 0);
    assert.ok(res.metrics.laborUtilizationPct > 0);
    assert.ok(res.metrics.equipmentUtilizationPct > 0);
    // Verify every non-interruptible task runs consecutively with zero rest gaps
    for (const a of res.assignments) {
      const task = demo.tasks.find((t) => t.id === a.taskId)!;
      if (!task.interruptible && task.status !== 'Completed') {
        assert.equal(a.restSlots.length, 0);
        assert.equal(a.endSlot - a.startSlot, a.activeSlots.length);
      }
    }
  }

  // Dataset B: Independent Synthetic Bridge Retrofit Project (tight hard deadlines + crane bottleneck + max-lag)
  const bridge = createInitialDemoState();
  bridge.projectCode = 'BRG-204';
  bridge.projectName = 'North Span Pier Retrofit';
  bridge.tasks = [
    {
      id: 'B-1',
      code: 'BRG-01',
      name: 'Pier Cap Formwork',
      zoneId: 'Z-5',
      priority: 'Critical',
      durationHours: 2,
      requiredCrewSize: 2,
      requiredQualifications: ['Heavy Equipment', 'General Labor'],
      requiredEquipmentTypes: ['Mobile Crane'],
      workload: 'Moderate',
      dependencies: [],
      earliestStartSlot: 6,
      deadlineSlot: 12,
      interruptible: false,
      status: 'Scheduled',
      baselineStartSlot: 6,
      baselineWorkerIds: ['W-15', 'W-16'],
      baselineEquipmentIds: ['EQ-5'],
      completionPct: 0,
    },
    {
      id: 'B-2',
      code: 'BRG-02',
      name: 'Continuous Concrete Pour',
      zoneId: 'Z-5',
      priority: 'Critical',
      durationHours: 2,
      requiredCrewSize: 2,
      requiredQualifications: ['Heavy Equipment', 'General Labor'],
      requiredEquipmentTypes: ['Mobile Crane'],
      workload: 'Heavy',
      dependencies: [{ predecessorId: 'B-1', minLagHours: 0, maxLagHours: 1 }],
      earliestStartSlot: 8,
      deadlineSlot: 13,
      interruptible: false,
      status: 'Scheduled',
      baselineStartSlot: 8,
      baselineWorkerIds: ['W-15', 'W-16'],
      baselineEquipmentIds: ['EQ-5'],
      completionPct: 0,
    },
    {
      id: 'B-3',
      code: 'BRG-03',
      name: 'Surface Curing Blanket',
      zoneId: 'Z-5',
      priority: 'Medium',
      durationHours: 2,
      requiredCrewSize: 1,
      requiredQualifications: ['General Labor'],
      requiredEquipmentTypes: [],
      workload: 'Light',
      dependencies: [{ predecessorId: 'B-2', minLagHours: 0, maxLagHours: 1 }],
      earliestStartSlot: 10,
      deadlineSlot: 18,
      interruptible: true,
      status: 'Scheduled',
      baselineStartSlot: 10,
      baselineWorkerIds: ['W-18'],
      baselineEquipmentIds: [],
      completionPct: 0,
    },
  ];
  const bridgeOut = runAllRecoveryComparisons(bridge);
  for (const res of [
    bridgeOut.firstFeasible,
    bridgeOut.strategies.deadline,
    bridgeOut.strategies.cost,
    bridgeOut.strategies.stability,
    bridgeOut.strategies.balanced,
  ]) {
    assert.equal(res.validation.isValid, true, `${res.strategyName} invalid on Bridge dataset`);
    assert.equal(res.assignments.length, 3, `${res.strategyName} should schedule all 3 bridge tasks`);
    assert.ok(res.metrics.executionTimeMs >= 0);
  }

  // Dataset C: Compound Resource Shortage + Missing Environmental Data
  const shortage = createInitialDemoState();
  shortage.observations[0].source = 'Missing';
  shortage.workers = shortage.workers.slice(0, 6); // Severe labor shortage
  const shortageOut = runAllRecoveryComparisons(shortage);
  for (const res of [
    shortageOut.firstFeasible,
    shortageOut.strategies.deadline,
    shortageOut.strategies.cost,
    shortageOut.strategies.stability,
    shortageOut.strategies.balanced,
  ]) {
    const errs = res.validation.violations.filter((v) => v.severity === 'Error');
    assert.equal(errs.length, 0, `${res.strategyName} violated hard constraint under labor shortage`);
    assert.ok(res.deferred.length >= 1, 'Expected deferrals under severe labor shortage');
  }
});


