import { runAllRecoveryComparisons } from './recoveryEngine';
import {
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
  SimulationConfig,
} from './types';

export interface SimulationOutcome {
  config: SimulationConfig;
  simulatedState: ProjectState;
  baseline: ReturnType<typeof runAllRecoveryComparisons>;
  simulated: ReturnType<typeof runAllRecoveryComparisons>;
  impactSummary: {
    baselineScheduled: number;
    simulatedScheduled: number;
    newlyDeferredTaskIds: string[];
    additionalDelayHours: number;
    costDelta: number;
  };
}

export function cloneProjectState(state: ProjectState): ProjectState {
  return JSON.parse(JSON.stringify(state)) as ProjectState;
}

export function applySimulationConfig(
  baseState: ProjectState,
  config: SimulationConfig
): ProjectState {
  const sim = cloneProjectState(baseState);

  // 1. Heat severity shifts
  if (config.heatSeverityShift !== 'none') {
    const exposedZones = sim.zones.filter((z) => z.exposureLevel !== 'Sheltered');
    for (const z of exposedZones) {
      if (config.heatSeverityShift === 'elevated-afternoon') {
        sim.observations.push({
          id: `SIM-HEAT-${z.id}-D1`,
          zoneId: z.id,
          startSlot: 11,
          endSlot: 18,
          source: 'Outdoor Weather Forecast',
          thermalIndexC: 34.5,
          humidityPct: 60,
          restrictionTier: 'Elevated',
          notes: 'Simulated extended afternoon Elevated heat wave.',
        });
        sim.observations.push({
          id: `SIM-HEAT-${z.id}-D2`,
          zoneId: z.id,
          startSlot: 35,
          endSlot: 42,
          source: 'Outdoor Weather Forecast',
          thermalIndexC: 34.8,
          humidityPct: 61,
          restrictionTier: 'Elevated',
          notes: 'Simulated Day 2 afternoon Elevated heat wave.',
        });
      } else if (config.heatSeverityShift === 'severe-all-day') {
        sim.observations.push({
          id: `SIM-HEAT-${z.id}-ALL1`,
          zoneId: z.id,
          startSlot: 9,
          endSlot: 19,
          source: 'On-Site Measurement',
          thermalIndexC: 37.9,
          humidityPct: 64,
          restrictionTier: 'Severe',
          notes: 'Simulated prolonged Severe heat advisory.',
        });
        sim.observations.push({
          id: `SIM-HEAT-${z.id}-ALL2`,
          zoneId: z.id,
          startSlot: 33,
          endSlot: 43,
          source: 'On-Site Measurement',
          thermalIndexC: 38.1,
          humidityPct: 64,
          restrictionTier: 'Severe',
          notes: 'Simulated Day 2 prolonged Severe heat advisory.',
        });
      } else if (config.heatSeverityShift === 'afternoon-halt') {
        sim.observations.push({
          id: `SIM-HALT-${z.id}-D1`,
          zoneId: z.id,
          startSlot: 12,
          endSlot: 18,
          source: 'On-Site Measurement',
          thermalIndexC: 40.5,
          humidityPct: 66,
          restrictionTier: 'Suspended',
          notes: 'Simulated emergency afternoon outdoor work suspension.',
        });
        sim.observations.push({
          id: `SIM-HALT-${z.id}-D2`,
          zoneId: z.id,
          startSlot: 36,
          endSlot: 42,
          source: 'On-Site Measurement',
          thermalIndexC: 40.2,
          humidityPct: 65,
          restrictionTier: 'Suspended',
          notes: 'Simulated Day 2 afternoon emergency suspension.',
        });
      }
    }
  }

  // 2. Equipment breakdown
  for (const eqId of config.breakdownEquipmentIds) {
    const eq = sim.equipment.find((e) => e.id === eqId);
    if (eq) {
      for (let s = config.breakdownStartSlot; s < config.breakdownEndSlot; s++) {
        if (!eq.unavailableSlots.includes(s)) {
          eq.unavailableSlots.push(s);
        }
      }
      if (config.breakdownEndSlot - config.breakdownStartSlot >= 36) {
        eq.operationalStatus = 'Breakdown';
      }
    }
  }

  // 3. Workforce shortage
  if (config.unavailableWorkerCount > 0) {
    const candidates = sim.workers.filter(
      (w) => config.unavailableCrew === 'All' || w.crew === config.unavailableCrew
    );
    const affected = candidates.slice(0, config.unavailableWorkerCount);
    for (const w of affected) {
      w.availableSlots = [];
    }
  }

  // 4. Critical activity delay
  if (config.delayedTaskId && config.delayedTaskExtraHours > 0) {
    const target = sim.tasks.find((t) => t.id === config.delayedTaskId);
    if (target && target.status !== 'Completed') {
      target.earliestStartSlot = Math.min(
        sim.totalSlots - target.durationHours,
        target.earliestStartSlot + config.delayedTaskExtraHours
      );
    }
  }

  // 5. Increased production demand
  if (config.extraDemandTask) {
    sim.tasks.push({
      id: 'T-SIM-21',
      code: 'ACT-21',
      name: 'Emergency Shoulder Milling & Haul Surge',
      zoneId: config.extraDemandZoneId || 'Z-1',
      priority: 'High',
      durationHours: 2,
      requiredCrewSize: 3,
      requiredQualifications: ['Heavy Equipment', 'Traffic & Haul'],
      requiredEquipmentTypes: ['Haul Truck'],
      workload: 'Moderate',
      dependencies: [{ predecessorId: 'T-03', minLagHours: 0, maxLagHours: null }],
      earliestStartSlot: 11,
      deadlineSlot: 40,
      interruptible: true,
      status: 'Scheduled',
      baselineStartSlot: 11,
      baselineWorkerIds: ['W-19', 'W-20', 'W-05'],
      baselineEquipmentIds: ['EQ-4'],
      completionPct: 0,
    });
  }

  return sim;
}

export function runScenarioSimulation(
  baseState: ProjectState,
  config: SimulationConfig,
  focusStrategy: RecoveryStrategyId = 'balanced'
): SimulationOutcome {
  const simulatedState = applySimulationConfig(baseState, config);
  const baseline = runAllRecoveryComparisons(baseState);
  const simulated = runAllRecoveryComparisons(simulatedState);

  const baseResult: ScheduleResult = baseline.strategies[focusStrategy];
  const simResult: ScheduleResult = simulated.strategies[focusStrategy];

  const baseDeferredSet = new Set(baseResult.deferred.map((d) => d.taskId));
  const newlyDeferredTaskIds = simResult.deferred
    .map((d) => d.taskId)
    .filter((id) => !baseDeferredSet.has(id));

  return {
    config,
    simulatedState,
    baseline,
    simulated,
    impactSummary: {
      baselineScheduled: baseResult.metrics.scheduledTasks + baseResult.metrics.completedTasks,
      simulatedScheduled: simResult.metrics.scheduledTasks + simResult.metrics.completedTasks,
      newlyDeferredTaskIds,
      additionalDelayHours:
        simResult.metrics.criticalPathDelayHours - baseResult.metrics.criticalPathDelayHours,
      costDelta: simResult.metrics.estimatedTotalCost - baseResult.metrics.estimatedTotalCost,
    },
  };
}
