import { analyzeDependencyGraph, type DependencyGraphAnalysis } from './dependencyGraph.ts';
import { resolveZoneSlotPolicy, type ZoneSlotEnvironment } from './policyUtils.ts';
import { formatSlotShort, isOffPeakSlot, isSlotInWorkWindow, slotToDayIndex } from './timeUtils.ts';
import type {
  ConstructionTask,
  DeferredTaskRecord,
  EquipmentUnit,
  ProjectState,
  Qualification,
  RecoveryStrategyId,
  ScheduleMetrics,
  ScheduleResult,
  ScheduleVariantId,
  ScheduledTaskAssignment,
  Worker,
} from './types.ts';
import { validateSchedule } from './validator.ts';

export type { ZoneSlotEnvironment };
export const getZoneSlotEnvironment = resolveZoneSlotPolicy;

const PRIORITY_WEIGHT: Record<ConstructionTask['priority'], number> = {
  Critical: 400,
  High: 250,
  Medium: 120,
  Low: 50,
};

export function canWorkerWorkSlotWithRecovery(
  state: ProjectState,
  worker: Worker,
  workerBusyZoneBySlot: Map<number, string>,
  candidateSlots: number[],
  candidateZoneId: string
): boolean {
  // Check availability and no conflict
  for (const s of candidateSlots) {
    if (!worker.availableSlots.includes(s)) return false;
    if (workerBusyZoneBySlot.has(s)) return false;
  }

  // Check daily hour limit
  const dayCounts = new Map<number, number>();
  for (const [s] of workerBusyZoneBySlot.entries()) {
    const d = slotToDayIndex(s);
    dayCounts.set(d, (dayCounts.get(d) ?? 0) + 1);
  }
  for (const s of candidateSlots) {
    const d = slotToDayIndex(s);
    dayCounts.set(d, (dayCounts.get(d) ?? 0) + 1);
  }
  for (const count of dayCounts.values()) {
    if (count > worker.maxDailyHours) return false;
  }

  // Check mandatory continuous work / recovery cadence across combined busy timeline
  const combined = new Map<number, string>(workerBusyZoneBySlot);
  for (const s of candidateSlots) {
    combined.set(s, candidateZoneId);
  }

  const sortedSlots = Array.from(combined.keys()).sort((a, b) => a - b);
  let i = 0;
  while (i < sortedSlots.length) {
    let j = i;
    let minMaxContinuous = Infinity;
    let requiredRest = 1;

    while (j < sortedSlots.length) {
      const slot = sortedSlots[j];
      const zId = combined.get(slot)!;
      const env = getZoneSlotEnvironment(state, zId, slot);
      minMaxContinuous = Math.min(minMaxContinuous, env.rule.maxContinuousWorkHours);
      requiredRest = Math.max(requiredRest, env.rule.mandatoryRestHours);

      const streakLen = j - i + 1;
      if (streakLen > minMaxContinuous) {
        return false;
      }

      // Check if next slot is consecutive (slot + 1)
      if (j + 1 < sortedSlots.length && sortedSlots[j + 1] === slot + 1) {
        j++;
      } else {
        // Streak ended at slot `slot`; if streak hit maxContinuous, verify mandatoryRest gap before next work slot
        if (streakLen === minMaxContinuous && j + 1 < sortedSlots.length) {
          const gap = sortedSlots[j + 1] - slot - 1;
          if (gap < requiredRest) {
            return false;
          }
        }
        break;
      }
    }
    i = j + 1;
  }

  return true;
}

function selectQualifiedCrew(
  state: ProjectState,
  task: ConstructionTask,
  activeSlots: number[],
  workerSchedules: Map<string, Map<number, string>>,
  strategyId: ScheduleVariantId
): Worker[] | null {
  const eligible = state.workers.filter((w) => {
    const busyMap = workerSchedules.get(w.id) ?? new Map<number, string>();
    return canWorkerWorkSlotWithRecovery(state, w, busyMap, activeSlots, task.zoneId);
  });

  if (eligible.length < task.requiredCrewSize) return null;

  // Score workers according to strategy
  const scored = eligible.map((w) => {
    const isBaseline = task.baselineWorkerIds.includes(w.id);
    const qualOverlap = task.requiredQualifications.filter((q) =>
      w.qualifications.includes(q)
    ).length;

    let score = 0;
    if (strategyId === 'cost') {
      // Lower hourly rate preferred; minor preference for exact qualification fit so specialists aren't wasted
      score = w.hourlyRate * 10 - qualOverlap * 5;
    } else if (strategyId === 'stability') {
      // Strongly prefer workers from baseline assignment
      score = (isBaseline ? -1000 : 0) + w.hourlyRate * 0.5 - qualOverlap * 5;
    } else if (strategyId === 'deadline') {
      // Prefer workers with higher remaining availability and qualification match
      score = -qualOverlap * 20 - w.availableSlots.length * 0.5 + (isBaseline ? -20 : 0);
    } else if (strategyId === 'balanced') {
      score = w.hourlyRate * 8 + (isBaseline ? -60 : 0) - qualOverlap * 15;
    } else {
      // first-feasible / original: simple code order
      score = w.code.localeCompare('');
    }
    return { worker: w, score, isBaseline };
  });

  scored.sort((a, b) => a.score - b.score || a.worker.id.localeCompare(b.worker.id));

  // Set cover for required qualifications, then fill remaining crew slots
  const selected: Worker[] = [];
  const usedIds = new Set<string>();
  const remainingQuals = new Set<Qualification>(task.requiredQualifications);

  for (const reqQual of task.requiredQualifications) {
    if (!remainingQuals.has(reqQual)) continue;
    const match = scored.find(
      (item) => !usedIds.has(item.worker.id) && item.worker.qualifications.includes(reqQual)
    );
    if (!match) return null; // Missing qualification coverage
    selected.push(match.worker);
    usedIds.add(match.worker.id);
    for (const q of match.worker.qualifications) {
      remainingQuals.delete(q);
    }
  }

  if (selected.length > task.requiredCrewSize) {
    // Attempt exact subset search if greedy covered more slots than crew size
    const subset = findExactQualifiedSubset(
      scored.map((s) => s.worker),
      task.requiredQualifications,
      task.requiredCrewSize
    );
    return subset;
  }

  for (const item of scored) {
    if (selected.length >= task.requiredCrewSize) break;
    if (!usedIds.has(item.worker.id)) {
      selected.push(item.worker);
      usedIds.add(item.worker.id);
    }
  }

  if (selected.length !== task.requiredCrewSize) return null;
  return selected;
}

function findExactQualifiedSubset(
  workersOrdered: Worker[],
  requiredQuals: Qualification[],
  targetSize: number
): Worker[] | null {
  // Retain up to targetSize top-ranked workers per distinct required-qualification bitmask
  // so specialists further down a cost-sorted list are never truncated before exact search.
  const perMaskCount = new Map<number, number>();
  const pool: Worker[] = [];
  for (const w of workersOrdered) {
    let mask = 0;
    for (let qIdx = 0; qIdx < requiredQuals.length; qIdx++) {
      if (w.qualifications.includes(requiredQuals[qIdx])) {
        mask |= 1 << qIdx;
      }
    }
    const count = perMaskCount.get(mask) ?? 0;
    if (count < targetSize) {
      perMaskCount.set(mask, count + 1);
      pool.push(w);
    }
  }
  const chosen: Worker[] = [];

  function backtrack(idx: number): boolean {
    if (chosen.length === targetSize) {
      const covered = new Set<Qualification>();
      for (const w of chosen) {
        for (const q of w.qualifications) covered.add(q);
      }
      return requiredQuals.every((q) => covered.has(q));
    }
    if (idx >= pool.length || chosen.length + (pool.length - idx) < targetSize) {
      return false;
    }
    chosen.push(pool[idx]);
    if (backtrack(idx + 1)) return true;
    chosen.pop();
    return backtrack(idx + 1);
  }

  return backtrack(0) ? chosen : null;
}

function selectEquipment(
  state: ProjectState,
  task: ConstructionTask,
  activeSlots: number[],
  equipmentBusySlots: Map<string, Set<number>>,
  strategyId: ScheduleVariantId
): EquipmentUnit[] | null {
  const selected: EquipmentUnit[] = [];
  const usedIds = new Set<string>();

  for (const reqType of task.requiredEquipmentTypes) {
    const candidates = state.equipment.filter((eq) => {
      if (usedIds.has(eq.id)) return false;
      if (eq.type !== reqType) return false;
      if (eq.operationalStatus !== 'Available') return false;
      for (const s of activeSlots) {
        if (eq.unavailableSlots.includes(s)) return false;
        if (equipmentBusySlots.get(eq.id)?.has(s)) return false;
      }
      return true;
    });

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      if (strategyId === 'stability') {
        const aBase = task.baselineEquipmentIds.includes(a.id) ? 0 : 1;
        const bBase = task.baselineEquipmentIds.includes(b.id) ? 0 : 1;
        if (aBase !== bBase) return aBase - bBase;
      }
      return a.hourlyCost - b.hourlyCost || a.id.localeCompare(b.id);
    });

    selected.push(candidates[0]);
    usedIds.add(candidates[0].id);
  }

  return selected;
}

function buildActiveSlotsFromStart(
  state: ProjectState,
  task: ConstructionTask,
  startSlot: number,
  zoneOccupancy: Map<string, Map<number, number>>
): { activeSlots: number[]; restSlots: number[] } | null {
  if (startSlot < task.earliestStartSlot || startSlot >= state.totalSlots) {
    return null;
  }

  const startEnv = getZoneSlotEnvironment(state, task.zoneId, startSlot);
  if (
    !startEnv.inWorkWindow ||
    !startEnv.rule.allowedWorkloads.includes(task.workload) ||
    (zoneOccupancy.get(task.zoneId)?.get(startSlot) ?? 0) + task.requiredCrewSize >
      startEnv.effectiveMaxOccupancy
  ) {
    return null;
  }

  if (!task.interruptible) {
    const endSlot = startSlot + task.durationHours;
    if (endSlot > task.deadlineSlot || endSlot > state.totalSlots) return null;

    let minMaxContinuous = Infinity;
    const activeSlots: number[] = [];

    for (let s = startSlot; s < endSlot; s++) {
      const env = getZoneSlotEnvironment(state, task.zoneId, s);
      if (!env.inWorkWindow) return null;
      if (!env.rule.allowedWorkloads.includes(task.workload)) return null;
      const occ = zoneOccupancy.get(task.zoneId)?.get(s) ?? 0;
      if (occ + task.requiredCrewSize > env.effectiveMaxOccupancy) return null;
      minMaxContinuous = Math.min(minMaxContinuous, env.rule.maxContinuousWorkHours);
      activeSlots.push(s);
    }

    // Non-interruptible task must complete continuously within continuous work allowance
    if (task.durationHours > minMaxContinuous) {
      return null;
    }

    return { activeSlots, restSlots: [] };
  }

  // Interruptible task: collect durationHours eligible slots, honoring mandatory rest breaks
  const activeSlots: number[] = [];
  const restSlots: number[] = [];
  let cursor = startSlot;
  let continuousStreak = 0;
  let minStreakMaxContinuous = Infinity;
  let streakRequiredRest = 1;
  let pendingRestUntilSlot = -1;

  while (activeSlots.length < task.durationHours && cursor < task.deadlineSlot && cursor < state.totalSlots) {
    if (cursor < pendingRestUntilSlot) {
      restSlots.push(cursor);
      cursor++;
      continue;
    }

    const env = getZoneSlotEnvironment(state, task.zoneId, cursor);
    const occ = zoneOccupancy.get(task.zoneId)?.get(cursor) ?? 0;
    const slotOk =
      env.inWorkWindow &&
      env.rule.allowedWorkloads.includes(task.workload) &&
      occ + task.requiredCrewSize <= env.effectiveMaxOccupancy;

    if (!slotOk) {
      if (activeSlots.length === 0) return null;
      if (continuousStreak > 0 && continuousStreak === minStreakMaxContinuous) {
        pendingRestUntilSlot = Math.max(pendingRestUntilSlot, cursor + streakRequiredRest);
      }
      restSlots.push(cursor);
      continuousStreak = 0;
      minStreakMaxContinuous = Infinity;
      streakRequiredRest = 1;
      cursor++;
      continue;
    }

    const nextMaxContinuous = Math.min(minStreakMaxContinuous, env.rule.maxContinuousWorkHours);
    if (continuousStreak + 1 > nextMaxContinuous) {
      if (activeSlots.length === 0) return null;
      const restLen = Math.max(1, streakRequiredRest);
      pendingRestUntilSlot = cursor + restLen;
      restSlots.push(cursor);
      continuousStreak = 0;
      minStreakMaxContinuous = Infinity;
      streakRequiredRest = 1;
      cursor++;
      continue;
    }

    activeSlots.push(cursor);
    continuousStreak++;
    minStreakMaxContinuous = nextMaxContinuous;
    streakRequiredRest = Math.max(streakRequiredRest, env.rule.mandatoryRestHours);
    cursor++;
  }

  if (activeSlots.length < task.durationHours) return null;
  return { activeSlots, restSlots };
}

function computeAssignmentCost(
  activeSlots: number[],
  workers: Worker[],
  equipment: EquipmentUnit[],
  offPeakMultiplier: number
): number {
  let total = 0;
  const hourlyWorkerSum = workers.reduce((sum, w) => sum + w.hourlyRate, 0);
  const hourlyEquipSum = equipment.reduce((sum, e) => sum + e.hourlyCost, 0);

  for (const s of activeSlots) {
    const mult = isOffPeakSlot(s) ? offPeakMultiplier : 1.0;
    total += (hourlyWorkerSum + hourlyEquipSum) * mult;
  }
  return Math.round(total);
}

interface CandidatePlacement {
  startSlot: number;
  endSlot: number;
  activeSlots: number[];
  restSlots: number[];
  workers: Worker[];
  equipment: EquipmentUnit[];
  cost: number;
  score: number;
}

function findBestPlacementForTask(
  state: ProjectState,
  task: ConstructionTask,
  graph: DependencyGraphAnalysis,
  assignmentsMap: Map<string, ScheduledTaskAssignment>,
  workerSchedules: Map<string, Map<number, string>>,
  equipmentBusySlots: Map<string, Set<number>>,
  zoneOccupancy: Map<string, Map<number, number>>,
  strategyId: ScheduleVariantId
): CandidatePlacement | null {
  // Check dependency window
  let minStart = task.earliestStartSlot;
  let maxStart = task.deadlineSlot - task.durationHours;

  for (const dep of task.dependencies) {
    const predAssign = assignmentsMap.get(dep.predecessorId);
    if (!predAssign) return null; // Predecessor was deferred
    minStart = Math.max(minStart, predAssign.endSlot + dep.minLagHours);
    if (dep.maxLagHours !== null) {
      maxStart = Math.min(maxStart, predAssign.endSlot + dep.maxLagHours);
    }
  }

  if (minStart > maxStart) return null;

  const candidates: CandidatePlacement[] = [];
  const isCritical = graph.nodes[task.id]?.isCritical ?? false;

  for (let s = minStart; s <= maxStart; s++) {
    const span = buildActiveSlotsFromStart(state, task, s, zoneOccupancy);
    if (!span) continue;

    const eq = selectEquipment(state, task, span.activeSlots, equipmentBusySlots, strategyId);
    if (!eq) continue;

    const workers = selectQualifiedCrew(state, task, span.activeSlots, workerSchedules, strategyId);
    if (!workers) continue;

    const endSlot = span.activeSlots[span.activeSlots.length - 1] + 1;

    // Recursive lookahead for tightly coupled max-lag successor chains (including resource availability)
    const hasFeasibleTightLagChain = (
      predId: string,
      predEnd: number,
      depth: number
    ): boolean => {
      if (depth > 4) return true;
      for (const succTask of state.tasks) {
        const tightDep = succTask.dependencies.find(
          (d) => d.predecessorId === predId && d.maxLagHours !== null
        );
        if (!tightDep || succTask.status === 'Completed') continue;
        const succMin = Math.max(succTask.earliestStartSlot, predEnd + tightDep.minLagHours);
        const succMax = Math.min(
          succTask.deadlineSlot - succTask.durationHours,
          predEnd + (tightDep.maxLagHours ?? 0)
        );
        let foundSuccWindow = false;
        for (let ss = succMin; ss <= succMax; ss++) {
          const succSpan = buildActiveSlotsFromStart(state, succTask, ss, zoneOccupancy);
          if (!succSpan) continue;
          const succEq = selectEquipment(state, succTask, succSpan.activeSlots, equipmentBusySlots, strategyId);
          if (!succEq) continue;
          const succCrew = selectQualifiedCrew(state, succTask, succSpan.activeSlots, workerSchedules, strategyId);
          if (!succCrew) continue;
          const succEnd = succSpan.activeSlots[succSpan.activeSlots.length - 1] + 1;
          if (hasFeasibleTightLagChain(succTask.id, succEnd, depth + 1)) {
            foundSuccWindow = true;
            break;
          }
        }
        if (!foundSuccWindow) return false;
      }
      return true;
    };

    if (!hasFeasibleTightLagChain(task.id, endSlot, 0)) continue;

    const cost = computeAssignmentCost(
      span.activeSlots,
      workers,
      eq,
      state.policy.offPeakCostMultiplier
    );

    const crewChanges = workers.filter((w) => !task.baselineWorkerIds.includes(w.id)).length;
    const eqChanges = eq.filter((e) => !task.baselineEquipmentIds.includes(e.id)).length;
    const slotShift = Math.abs(s - task.baselineStartSlot);
    const delayHours = Math.max(0, s - task.baselineStartSlot);

    let score = 0;
    if (strategyId === 'first-feasible') {
      score = s; // Take earliest feasible slot
    } else if (strategyId === 'deadline') {
      score = endSlot * 100 + delayHours * (isCritical ? 60 : 20) + cost * 0.005;
    } else if (strategyId === 'cost') {
      score = cost + endSlot * 5 + (endSlot > task.baselineStartSlot + task.durationHours ? 40 : 0);
    } else if (strategyId === 'stability') {
      score = (crewChanges + eqChanges) * 500 + slotShift * 60 + endSlot * 2;
    } else {
      // balanced
      score =
        delayHours * (isCritical ? 85 : 45) +
        cost * 0.08 +
        (crewChanges + eqChanges) * 140 +
        endSlot * 12;
    }

    candidates.push({
      startSlot: s,
      endSlot,
      activeSlots: span.activeSlots,
      restSlots: span.restSlots,
      workers,
      equipment: eq,
      cost,
      score,
    });

    if (strategyId === 'first-feasible') {
      break; // First-feasible baseline stops at first valid placement
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.score - b.score || a.startSlot - b.startSlot);
  return candidates[0];
}

function commitPlacement(
  task: ConstructionTask,
  placement: CandidatePlacement,
  isCriticalPath: boolean,
  assignmentsMap: Map<string, ScheduledTaskAssignment>,
  workerSchedules: Map<string, Map<number, string>>,
  equipmentBusySlots: Map<string, Set<number>>,
  zoneOccupancy: Map<string, Map<number, number>>
) {
  const crewChangesCount = placement.workers.filter(
    (w) => !task.baselineWorkerIds.includes(w.id)
  ).length;

  assignmentsMap.set(task.id, {
    taskId: task.id,
    startSlot: placement.startSlot,
    endSlot: placement.endSlot,
    activeSlots: placement.activeSlots,
    restSlots: placement.restSlots,
    assignedWorkerIds: placement.workers.map((w) => w.id),
    assignedEquipmentIds: placement.equipment.map((e) => e.id),
    estimatedCost: placement.cost,
    delayVsBaselineHours: placement.startSlot - task.baselineStartSlot,
    crewChangesCount,
    isCriticalPath,
  });

  for (const w of placement.workers) {
    if (!workerSchedules.has(w.id)) workerSchedules.set(w.id, new Map());
    const map = workerSchedules.get(w.id)!;
    for (const s of placement.activeSlots) map.set(s, task.zoneId);
  }

  for (const eq of placement.equipment) {
    if (!equipmentBusySlots.has(eq.id)) equipmentBusySlots.set(eq.id, new Set());
    const set = equipmentBusySlots.get(eq.id)!;
    for (const s of placement.activeSlots) set.add(s);
  }

  if (!zoneOccupancy.has(task.zoneId)) zoneOccupancy.set(task.zoneId, new Map());
  const zMap = zoneOccupancy.get(task.zoneId)!;
  for (const s of placement.activeSlots) {
    zMap.set(s, (zMap.get(s) ?? 0) + task.requiredCrewSize);
  }
}

function uncommitPlacement(
  task: ConstructionTask,
  assignment: ScheduledTaskAssignment,
  assignmentsMap: Map<string, ScheduledTaskAssignment>,
  workerSchedules: Map<string, Map<number, string>>,
  equipmentBusySlots: Map<string, Set<number>>,
  zoneOccupancy: Map<string, Map<number, number>>
) {
  assignmentsMap.delete(task.id);
  for (const wId of assignment.assignedWorkerIds) {
    const map = workerSchedules.get(wId);
    if (map) {
      for (const s of assignment.activeSlots) map.delete(s);
    }
  }
  for (const eqId of assignment.assignedEquipmentIds) {
    const set = equipmentBusySlots.get(eqId);
    if (set) {
      for (const s of assignment.activeSlots) set.delete(s);
    }
  }
  const zMap = zoneOccupancy.get(task.zoneId);
  if (zMap) {
    for (const s of assignment.activeSlots) {
      zMap.set(s, Math.max(0, (zMap.get(s) ?? 0) - task.requiredCrewSize));
    }
  }
}

function diagnoseDeferredTask(
  state: ProjectState,
  task: ConstructionTask,
  graph: DependencyGraphAnalysis,
  assignmentsMap: Map<string, ScheduledTaskAssignment>,
  searchBudgetExhausted: boolean
): DeferredTaskRecord {
  const blockingPredecessorIds: string[] = [];
  let minStart = task.earliestStartSlot;
  let maxStart = task.deadlineSlot - task.durationHours;

  for (const dep of task.dependencies) {
    const predAssign = assignmentsMap.get(dep.predecessorId);
    if (!predAssign) {
      blockingPredecessorIds.push(dep.predecessorId);
    } else {
      minStart = Math.max(minStart, predAssign.endSlot + dep.minLagHours);
      if (dep.maxLagHours !== null) {
        maxStart = Math.min(maxStart, predAssign.endSlot + dep.maxLagHours);
      }
    }
  }

  const emptyWorkers = new Map<string, Map<number, string>>();
  const emptyEq = new Map<string, Set<number>>();
  const emptyZone = new Map<string, Map<number, number>>();

  if (blockingPredecessorIds.length > 0) {
    let anySpanFound = false;
    let anyEqFound = false;
    let anyCrewFound = false;
    const intrinsicMax = task.deadlineSlot - task.durationHours;
    for (let s = task.earliestStartSlot; s <= intrinsicMax; s++) {
      const span = buildActiveSlotsFromStart(state, task, s, emptyZone);
      if (!span) continue;
      anySpanFound = true;
      if (selectEquipment(state, task, span.activeSlots, emptyEq, 'first-feasible')) anyEqFound = true;
      if (selectQualifiedCrew(state, task, span.activeSlots, emptyWorkers, 'first-feasible')) anyCrewFound = true;
    }

    const predNames = blockingPredecessorIds
      .map((id) => state.tasks.find((t) => t.id === id)?.code ?? id)
      .join(', ');

    if (anySpanFound && !anyEqFound && task.requiredEquipmentTypes.length > 0) {
      return {
        taskId: task.id,
        category: 'Proven Constraint Conflict',
        reasons: [
          `Required equipment (${task.requiredEquipmentTypes.join(', ')}) is in Breakdown/Maintenance or unavailable during all valid zone windows (also blocking tight-lag predecessor ${predNames}).`,
        ],
        blockingPredecessorIds,
        conflictingResourceIds: [],
      };
    }

    if (anySpanFound && !anyCrewFound) {
      return {
        taskId: task.id,
        category: 'Proven Constraint Conflict',
        reasons: [
          `Insufficient qualified crew (${task.requiredCrewSize} workers with ${task.requiredQualifications.join(', ')}) available under daily hour and mandatory rest limits.`,
        ],
        blockingPredecessorIds,
        conflictingResourceIds: [],
      };
    }

    return {
      taskId: task.id,
      category: 'Resource or Predecessor Contention',
      reasons: [`Predecessor activity (${predNames}) could not be scheduled.`],
      blockingPredecessorIds,
      conflictingResourceIds: [],
    };
  }

  if (minStart > maxStart) {
    return {
      taskId: task.id,
      category: 'Proven Constraint Conflict',
      reasons: [
        `No valid start window remains between dependency constraints (${formatSlotShort(minStart)}) and deadline/max-lag limit (${formatSlotShort(maxStart + task.durationHours)}).`,
      ],
      blockingPredecessorIds: [],
      conflictingResourceIds: [],
    };
  }

  // Test isolated feasibility (empty schedule)
  const isolated = findBestPlacementForTask(
    state,
    task,
    graph,
    assignmentsMap,
    emptyWorkers,
    emptyEq,
    emptyZone,
    'first-feasible'
  );

  if (isolated) {
    // Task IS feasible in isolation -> contention with other scheduled tasks caused deferral
    const conflictingResourceIds: string[] = [];
    const isolatedEquipIds = isolated.equipment.map((e) => e.id);
    const isolatedWorkerIds = isolated.workers.map((w) => w.id);
    for (const other of assignmentsMap.values()) {
      const overlaps = other.activeSlots.some((s) => isolated.activeSlots.includes(s));
      if (!overlaps) continue;
      for (const eqId of other.assignedEquipmentIds) {
        if (isolatedEquipIds.includes(eqId) && !conflictingResourceIds.includes(eqId)) {
          conflictingResourceIds.push(eqId);
        }
      }
      for (const wId of other.assignedWorkerIds) {
        if (isolatedWorkerIds.includes(wId) && !conflictingResourceIds.includes(wId)) {
          conflictingResourceIds.push(wId);
        }
      }
    }

    return {
      taskId: task.id,
      category: searchBudgetExhausted
        ? 'Bounded Search Limit Reached'
        : 'Resource or Predecessor Contention',
      reasons: [
        searchBudgetExhausted
          ? 'Feasible slot exists in isolation, but bounded optimization did not resolve multi-task resource contention within the search limit.'
          : 'Feasible slot exists in isolation, but higher-priority activities consumed required crew, equipment, or zone capacity during eligible windows.',
      ],
      blockingPredecessorIds: [],
      conflictingResourceIds,
    };
  }

  // Proven constraint conflict — pinpoint exact hard constraint failures
  const reasons: string[] = [];
  const zone = state.zones.find((z) => z.id === task.zoneId);
  if (!zone || !zone.active) {
    reasons.push(`Work zone ${task.zoneId} is inactive or unavailable.`);
  }

  let anySpanFound = false;
  let anyEqFound = false;
  let anyCrewFound = false;

  for (let s = minStart; s <= maxStart; s++) {
    const span = buildActiveSlotsFromStart(state, task, s, emptyZone);
    if (!span) continue;
    anySpanFound = true;
    const eq = selectEquipment(state, task, span.activeSlots, emptyEq, 'first-feasible');
    if (eq) anyEqFound = true;
    const crew = selectQualifiedCrew(state, task, span.activeSlots, emptyWorkers, 'first-feasible');
    if (crew) anyCrewFound = true;
  }

  if (!anySpanFound) {
    reasons.push(
      `Configured heat/operational restrictions, zone occupancy limit, or ${task.interruptible ? 'deadline window' : 'non-interruptible continuity rule'} block all ${task.durationHours}h ${task.workload.toLowerCase()}-workload windows between ${formatSlotShort(minStart)} and ${formatSlotShort(task.deadlineSlot)}.`
    );
  } else {
    if (!anyEqFound && task.requiredEquipmentTypes.length > 0) {
      reasons.push(
        `Required equipment (${task.requiredEquipmentTypes.join(', ')}) is in Breakdown/Maintenance or unavailable during all valid zone windows.`
      );
    }
    if (!anyCrewFound) {
      reasons.push(
        `Insufficient qualified crew (${task.requiredCrewSize} workers with ${task.requiredQualifications.join(', ')}) available under daily hour and mandatory rest limits.`
      );
    }
  }

  return {
    taskId: task.id,
    category: 'Proven Constraint Conflict',
    reasons: reasons.length > 0 ? reasons : ['Hard operational constraints leave zero valid schedule options.'],
    blockingPredecessorIds: [],
    conflictingResourceIds: [],
  };
}

function buildBaselineSnapshotMetrics(state: ProjectState) {
  let baselineCompletionSlot = 0;
  let baselineEstimatedCost = 0;

  for (const t of state.tasks) {
    const end = t.baselineStartSlot + t.durationHours;
    if (end > baselineCompletionSlot) baselineCompletionSlot = end;
    const workers = state.workers.filter((w) => t.baselineWorkerIds.includes(w.id));
    const eq = state.equipment.filter((e) => t.baselineEquipmentIds.includes(e.id));
    const slots = Array.from({ length: t.durationHours }, (_, idx) => t.baselineStartSlot + idx);
    baselineEstimatedCost += computeAssignmentCost(
      slots,
      workers,
      eq,
      state.policy.offPeakCostMultiplier
    );
  }

  return { baselineCompletionSlot, baselineEstimatedCost };
}

function computeScheduleMetrics(
  state: ProjectState,
  assignments: ScheduledTaskAssignment[],
  deferred: DeferredTaskRecord[],
  violationsCount: number,
  executionTimeMs = 0
): ScheduleMetrics {
  const { baselineCompletionSlot, baselineEstimatedCost } = buildBaselineSnapshotMetrics(state);
  const completedTasks = state.tasks.filter((t) => t.status === 'Completed').length;
  const scheduledTasks = assignments.filter((a) => {
    const task = state.tasks.find((t) => t.id === a.taskId);
    return task && task.status !== 'Completed';
  }).length;

  let projectedCompletionSlot = 0;
  let estimatedTotalCost = 0;
  let totalDelayHours = 0;
  let criticalPathDelayHours = 0;
  let crewReassignments = 0;
  let usedWorkerHours = 0;
  let usedEquipmentHours = 0;

  for (const a of assignments) {
    if (a.endSlot > projectedCompletionSlot) projectedCompletionSlot = a.endSlot;
    estimatedTotalCost += a.estimatedCost;
    const task = state.tasks.find((t) => t.id === a.taskId);
    if (task && task.status !== 'Completed') {
      const posDelay = Math.max(0, a.delayVsBaselineHours);
      totalDelayHours += posDelay;
      if (a.isCriticalPath && posDelay > criticalPathDelayHours) {
        criticalPathDelayHours = posDelay;
      }
      crewReassignments += a.crewChangesCount;
    }
    usedWorkerHours += a.assignedWorkerIds.length * a.activeSlots.length;
    usedEquipmentHours += a.assignedEquipmentIds.length * a.activeSlots.length;
  }

  const totalAvailWorkerHours = state.workers.reduce(
    (sum, w) => sum + Math.min(w.availableSlots.length, w.maxDailyHours * state.horizonDays),
    0
  );
  const operationalWindowHours =
    (state.policy.allowedWorkWindowEndHour - state.policy.allowedWorkWindowStartHour) *
    state.horizonDays;
  const totalAvailEquipHours = state.equipment.reduce((sum, eq) => {
    if (eq.operationalStatus !== 'Available') return sum;
    const unavailInWindow = eq.unavailableSlots.filter((s) =>
      isSlotInWorkWindow(
        s,
        state.policy.allowedWorkWindowStartHour,
        state.policy.allowedWorkWindowEndHour
      )
    ).length;
    return sum + Math.max(0, operationalWindowHours - unavailInWindow);
  }, 0);

  return {
    totalTasks: state.tasks.length,
    completedTasks,
    scheduledTasks,
    deferredTasks: deferred.length,
    projectedCompletionSlot,
    baselineCompletionSlot,
    criticalPathDelayHours: Math.max(
      criticalPathDelayHours,
      Math.max(0, projectedCompletionSlot - baselineCompletionSlot)
    ),
    totalDelayHours,
    estimatedTotalCost,
    baselineEstimatedCost,
    laborUtilizationPct:
      totalAvailWorkerHours > 0
        ? Math.min(100, Math.round((usedWorkerHours / totalAvailWorkerHours) * 1000) / 10)
        : 0,
    equipmentUtilizationPct:
      totalAvailEquipHours > 0
        ? Math.min(100, Math.round((usedEquipmentHours / totalAvailEquipHours) * 1000) / 10)
        : 0,
    crewReassignments,
    constraintViolationsCount: violationsCount,
    executionTimeMs: Math.round(executionTimeMs * 100) / 100,
  };
}

export function evaluateOriginalBaselineSchedule(state: ProjectState): ScheduleResult {
  const startedAt = performance.now();
  const graph = analyzeDependencyGraph(state.tasks);
  const assignments: ScheduledTaskAssignment[] = [];

  for (const t of state.tasks) {
    const activeSlots = Array.from({ length: t.durationHours }, (_, i) => t.baselineStartSlot + i);
    const workers = state.workers.filter((w) => t.baselineWorkerIds.includes(w.id));
    const eq = state.equipment.filter((e) => t.baselineEquipmentIds.includes(e.id));
    const cost = computeAssignmentCost(
      activeSlots,
      workers,
      eq,
      state.policy.offPeakCostMultiplier
    );

    assignments.push({
      taskId: t.id,
      startSlot: t.baselineStartSlot,
      endSlot: t.baselineStartSlot + t.durationHours,
      activeSlots,
      restSlots: [],
      assignedWorkerIds: workers.map((w) => w.id),
      assignedEquipmentIds: eq.map((e) => e.id),
      estimatedCost: cost,
      delayVsBaselineHours: 0,
      crewChangesCount: 0,
      isCriticalPath: graph.nodes[t.id]?.isCritical ?? false,
    });
  }

  const validation = validateSchedule(state, assignments, graph);
  const metrics = computeScheduleMetrics(
    state,
    assignments,
    [],
    validation.violations.filter((v) => v.severity === 'Error').length,
    performance.now() - startedAt
  );

  return {
    variantId: 'original',
    strategyName: 'Original Operational Schedule',
    strategyDescription:
      'Pre-disruption baseline schedule evaluated against current heat restrictions, equipment availability, and workforce constraints.',
    assignments,
    deferred: [],
    metrics,
    validation,
    searchStepsUsed: 0,
    searchBudgetExhausted: false,
    missingEnvSlotsCount: countMissingEnvSlots(state, assignments),
  };
}

function countMissingEnvSlots(
  state: ProjectState,
  assignments: ScheduledTaskAssignment[]
): number {
  let missing = 0;
  for (const a of assignments) {
    const task = state.tasks.find((t) => t.id === a.taskId);
    if (!task) continue;
    for (const s of a.activeSlots) {
      const env = getZoneSlotEnvironment(state, task.zoneId, s);
      if (env.missingObservation) missing++;
    }
  }
  return missing;
}

const STRATEGY_META: Record<
  Exclude<ScheduleVariantId, 'original'>,
  { name: string; description: string }
> = {
  'first-feasible': {
    name: 'First-Feasible Baseline',
    description:
      'Greedy slot-by-slot recovery placing tasks in the earliest valid window without multi-objective optimization.',
  },
  deadline: {
    name: 'Deadline Recovery',
    description:
      'Minimizes critical-path delays and prioritizes critical highway paving, compaction, and inspection milestones.',
  },
  cost: {
    name: 'Cost-Efficient Recovery',
    description:
      'Reduces labor, equipment, and off-peak shift costs while maintaining identical mandatory worker protections.',
  },
  stability: {
    name: 'Workforce Stability',
    description:
      'Preserves baseline crew assignments and minimizes schedule disruptions across shifts.',
  },
  balanced: {
    name: 'Balanced Recovery',
    description:
      'Balances critical-path schedule recovery, operational cost efficiency, and crew stability together.',
  },
};

export function runRecoveryEngine(
  state: ProjectState,
  strategyId: Exclude<ScheduleVariantId, 'original'>
): ScheduleResult {
  const startedAt = performance.now();
  const graph = analyzeDependencyGraph(state.tasks);

  if (graph.hasCycle) {
    const deferred: DeferredTaskRecord[] = state.tasks
      .filter((t) => t.status !== 'Completed')
      .map((t) => ({
        taskId: t.id,
        category: 'Circular Dependency',
        reasons: [
          `Circular task dependency detected (${graph.cycleTaskIds.join(' -> ')}). Resolve dependency cycle before scheduling.`,
        ],
        blockingPredecessorIds: [],
        conflictingResourceIds: [],
      }));

    const validation = validateSchedule(state, [], graph);
    return {
      variantId: strategyId,
      strategyName: STRATEGY_META[strategyId].name,
      strategyDescription: STRATEGY_META[strategyId].description,
      assignments: [],
      deferred,
      metrics: computeScheduleMetrics(
        state,
        [],
        deferred,
        validation.violations.length,
        performance.now() - startedAt
      ),
      validation,
      searchStepsUsed: 0,
      searchBudgetExhausted: false,
      missingEnvSlotsCount: 0,
    };
  }

  const assignmentsMap = new Map<string, ScheduledTaskAssignment>();
  const workerSchedules = new Map<string, Map<number, string>>();
  const equipmentBusySlots = new Map<string, Set<number>>();
  const zoneOccupancy = new Map<string, Map<number, number>>();

  // 1. Lock already Completed tasks in place (they represent completed historical work)
  for (const t of state.tasks) {
    if (t.status === 'Completed') {
      const activeSlots = Array.from({ length: t.durationHours }, (_, i) => t.baselineStartSlot + i);
      const workers = state.workers.filter((w) => t.baselineWorkerIds.includes(w.id));
      const eq = state.equipment.filter((e) => t.baselineEquipmentIds.includes(e.id));
      const cost = computeAssignmentCost(
        activeSlots,
        workers,
        eq,
        state.policy.offPeakCostMultiplier
      );
      commitPlacement(
        t,
        {
          startSlot: t.baselineStartSlot,
          endSlot: t.baselineStartSlot + t.durationHours,
          activeSlots,
          restSlots: [],
          workers,
          equipment: eq,
          cost,
          score: 0,
        },
        false,
        assignmentsMap,
        workerSchedules,
        equipmentBusySlots,
        zoneOccupancy
      );
    }
  }

  // 2. Topological priority queue for active tasks
  const activeTasks = state.tasks.filter((t) => t.status !== 'Completed');
  const taskById = new Map(state.tasks.map((t) => [t.id, t]));
  const remaining = new Set(activeTasks.map((t) => t.id));
  const evaluatedOrder: ConstructionTask[] = [];

  // Ready queue: tasks whose non-completed predecessors are already ordered
  while (remaining.size > 0) {
    const ready: ConstructionTask[] = [];
    for (const id of remaining) {
      const t = taskById.get(id)!;
      const predsReady = t.dependencies.every(
        (d) => !remaining.has(d.predecessorId)
      );
      if (predsReady) ready.push(t);
    }
    if (ready.length === 0) break;

    ready.sort((a, b) => {
      if (strategyId === 'first-feasible') {
        return a.baselineStartSlot - b.baselineStartSlot || a.id.localeCompare(b.id);
      }
      const aNode = graph.nodes[a.id];
      const bNode = graph.nodes[b.id];
      const aTight = aNode?.tightLagSuccessors.length ? 150 : 0;
      const bTight = bNode?.tightLagSuccessors.length ? 150 : 0;

      if (strategyId === 'deadline') {
        const aScore =
          PRIORITY_WEIGHT[a.priority] +
          (aNode?.isCritical ? 300 : 0) +
          aTight -
          (aNode?.slack ?? 0) * 10;
        const bScore =
          PRIORITY_WEIGHT[b.priority] +
          (bNode?.isCritical ? 300 : 0) +
          bTight -
          (bNode?.slack ?? 0) * 10;
        return bScore - aScore || a.deadlineSlot - b.deadlineSlot;
      }

      if (strategyId === 'stability') {
        return a.baselineStartSlot - b.baselineStartSlot || PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      }

      // cost / balanced
      const aScore =
        PRIORITY_WEIGHT[a.priority] + (aNode?.isCritical ? 200 : 0) + aTight;
      const bScore =
        PRIORITY_WEIGHT[b.priority] + (bNode?.isCritical ? 200 : 0) + bTight;
      return bScore - aScore || (aNode?.earlyStart ?? 0) - (bNode?.earlyStart ?? 0);
    });

    const picked = ready[0];
    evaluatedOrder.push(picked);
    remaining.delete(picked.id);
  }

  let searchStepsUsed = 0;
  const MAX_SEARCH_STEPS = 400;
  let searchBudgetExhausted = false;
  const unscheduledIds: string[] = [];

  for (const task of evaluatedOrder) {
    searchStepsUsed++;
    const placement = findBestPlacementForTask(
      state,
      task,
      graph,
      assignmentsMap,
      workerSchedules,
      equipmentBusySlots,
      zoneOccupancy,
      strategyId
    );
    if (placement) {
      commitPlacement(
        task,
        placement,
        graph.nodes[task.id]?.isCritical ?? false,
        assignmentsMap,
        workerSchedules,
        equipmentBusySlots,
        zoneOccupancy
      );
    } else {
      unscheduledIds.push(task.id);
    }
  }

  // 3. Bounded contention resolution pass for unscheduled tasks (non-first-feasible strategies)
  if (strategyId !== 'first-feasible' && unscheduledIds.length > 0) {
    const stillUnscheduled: string[] = [];
    for (const uId of unscheduledIds) {
      if (searchStepsUsed >= MAX_SEARCH_STEPS) {
        searchBudgetExhausted = true;
        stillUnscheduled.push(uId);
        continue;
      }
      const uTask = taskById.get(uId)!;
      // Only attempt swap if predecessors are scheduled
      const predsOk = uTask.dependencies.every((d) => assignmentsMap.has(d.predecessorId));
      if (!predsOk) {
        stillUnscheduled.push(uId);
        continue;
      }

      let resolved = false;
      // Try shifting lower-priority or non-dependent scheduled tasks temporarily
      const candidateShifts = Array.from(assignmentsMap.values())
        .filter((a) => {
          const t = taskById.get(a.taskId);
          if (!t || t.status === 'Completed') return false;
          if (t.id === uTask.id) return false;
          const noSuccDepends = !state.tasks.some((other) =>
            other.dependencies.some((d) => d.predecessorId === t.id) && assignmentsMap.has(other.id)
          );
          return noSuccDepends && PRIORITY_WEIGHT[t.priority] <= PRIORITY_WEIGHT[uTask.priority];
        })
        .slice(0, 6);

      for (const blocker of candidateShifts) {
        if (searchStepsUsed >= MAX_SEARCH_STEPS) {
          searchBudgetExhausted = true;
          break;
        }
        searchStepsUsed++;
        const blockerTask = taskById.get(blocker.taskId)!;
        uncommitPlacement(
          blockerTask,
          blocker,
          assignmentsMap,
          workerSchedules,
          equipmentBusySlots,
          zoneOccupancy
        );

        const uPlace = findBestPlacementForTask(
          state,
          uTask,
          graph,
          assignmentsMap,
          workerSchedules,
          equipmentBusySlots,
          zoneOccupancy,
          strategyId
        );
        if (uPlace) {
          commitPlacement(
            uTask,
            uPlace,
            graph.nodes[uTask.id]?.isCritical ?? false,
            assignmentsMap,
            workerSchedules,
            equipmentBusySlots,
            zoneOccupancy
          );
          const rePlace = findBestPlacementForTask(
            state,
            blockerTask,
            graph,
            assignmentsMap,
            workerSchedules,
            equipmentBusySlots,
            zoneOccupancy,
            strategyId
          );
          if (rePlace) {
            commitPlacement(
              blockerTask,
              rePlace,
              graph.nodes[blockerTask.id]?.isCritical ?? false,
              assignmentsMap,
              workerSchedules,
              equipmentBusySlots,
              zoneOccupancy
            );
            resolved = true;
            break;
          } else {
            // Rollback uTask and restore blocker
            uncommitPlacement(
              uTask,
              assignmentsMap.get(uTask.id)!,
              assignmentsMap,
              workerSchedules,
              equipmentBusySlots,
              zoneOccupancy
            );
          }
        }

        // Restore original blocker assignment
        const restorePlace: CandidatePlacement = {
          startSlot: blocker.startSlot,
          endSlot: blocker.endSlot,
          activeSlots: blocker.activeSlots,
          restSlots: blocker.restSlots,
          workers: state.workers.filter((w) => blocker.assignedWorkerIds.includes(w.id)),
          equipment: state.equipment.filter((e) => blocker.assignedEquipmentIds.includes(e.id)),
          cost: blocker.estimatedCost,
          score: 0,
        };
        commitPlacement(
          blockerTask,
          restorePlace,
          blocker.isCriticalPath,
          assignmentsMap,
          workerSchedules,
          equipmentBusySlots,
          zoneOccupancy
        );
      }

      if (!resolved) {
        stillUnscheduled.push(uId);
      }
    }

    unscheduledIds.length = 0;
    unscheduledIds.push(...stillUnscheduled);
  }

  const assignments = Array.from(assignmentsMap.values()).sort(
    (a, b) => a.startSlot - b.startSlot || a.taskId.localeCompare(b.taskId)
  );

  const deferred: DeferredTaskRecord[] = unscheduledIds.map((uId) =>
    diagnoseDeferredTask(state, taskById.get(uId)!, graph, assignmentsMap, searchBudgetExhausted)
  );

  const validation = validateSchedule(state, assignments, graph);
  const errorViolations = validation.violations.filter((v) => v.severity === 'Error').length;

  return {
    variantId: strategyId,
    strategyName: STRATEGY_META[strategyId].name,
    strategyDescription: STRATEGY_META[strategyId].description,
    assignments,
    deferred,
    metrics: computeScheduleMetrics(
      state,
      assignments,
      deferred,
      errorViolations,
      performance.now() - startedAt
    ),
    validation,
    searchStepsUsed,
    searchBudgetExhausted,
    missingEnvSlotsCount: countMissingEnvSlots(state, assignments),
  };
}

export function runAllRecoveryComparisons(state: ProjectState): {
  graph: DependencyGraphAnalysis;
  original: ScheduleResult;
  firstFeasible: ScheduleResult;
  strategies: Record<RecoveryStrategyId, ScheduleResult>;
} {
  const graph = analyzeDependencyGraph(state.tasks);
  const original = evaluateOriginalBaselineSchedule(state);
  const firstFeasible = runRecoveryEngine(state, 'first-feasible');
  const strategies: Record<RecoveryStrategyId, ScheduleResult> = {
    deadline: runRecoveryEngine(state, 'deadline'),
    cost: runRecoveryEngine(state, 'cost'),
    stability: runRecoveryEngine(state, 'stability'),
    balanced: runRecoveryEngine(state, 'balanced'),
  };

  return { graph, original, firstFeasible, strategies };
}
