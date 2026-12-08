import type { DependencyGraphAnalysis } from './dependencyGraph.ts';
import { resolveZoneSlotPolicy } from './policyUtils.ts';
import { formatSlotShort, slotToDayIndex } from './timeUtils.ts';
import type {
  ProjectState,
  ScheduledTaskAssignment,
  ValidationReport,
  ValidationViolation,
} from './types.ts';

const resolveIndependentSlotPolicy = resolveZoneSlotPolicy;

export function validateSchedule(
  state: ProjectState,
  assignments: ScheduledTaskAssignment[],
  graph: DependencyGraphAnalysis
): ValidationReport {
  const violations: ValidationViolation[] = [];
  const taskMap = new Map(state.tasks.map((t) => [t.id, t]));
  const workerMap = new Map(state.workers.map((w) => [w.id, w]));
  const equipMap = new Map(state.equipment.map((e) => [e.id, e]));
  const assignMap = new Map(assignments.map((a) => [a.taskId, a]));

  let missingDataDetected = !state.policy.policyApprovedBySupervisor;

  if (!state.policy.policyApprovedBySupervisor) {
    violations.push({
      constraintType: 'Missing Policy or Env Data',
      severity: 'Warning',
      message:
        'Operational heat policy has not been marked as supervisor-approved. Review required before field execution.',
    });
  }

  const explicitMissingObs = state.observations.filter((o) => o.source === 'Missing');
  if (explicitMissingObs.length > 0) {
    missingDataDetected = true;
    violations.push({
      constraintType: 'Missing Policy or Env Data',
      severity: 'Warning',
      message: `${explicitMissingObs.length} environmental observation window(s) marked as Missing telemetry. On-site verification required.`,
    });
  }

  if (graph.hasCycle) {
    violations.push({
      constraintType: 'Task Dependency',
      severity: 'Error',
      message: `Circular dependency detected in task graph: ${graph.cycleTaskIds.join(' -> ')}.`,
    });
  }

  // Track slot-level occupancy & conflict maps independently
  const workerSlotAssignments = new Map<string, Map<number, { taskId: string; zoneId: string }>>();
  const equipSlotAssignments = new Map<string, Map<number, string>>();
  const zoneOccupancyBySlot = new Map<string, Map<number, number>>();

  let missingEnvCount = 0;
  let forecastOnlyCount = 0;

  for (const a of assignments) {
    const task = taskMap.get(a.taskId);
    if (!task) {
      violations.push({
        constraintType: 'Deadline or Window',
        severity: 'Error',
        taskId: a.taskId,
        message: `Assignment references unknown task ID ${a.taskId}.`,
      });
      continue;
    }

    // Completed historical tasks are exempt from future-disruption re-violation,
    // except we still record their slot usage cleanly so active tasks don't double-book.
    const isCompleted = task.status === 'Completed';

    if (!isCompleted) {
      // 1. Duration & Non-Interruptible Continuity
      if (a.activeSlots.length !== task.durationHours) {
        violations.push({
          constraintType: 'Non-Interruptible Continuity',
          severity: 'Error',
          taskId: task.id,
          message: `${task.code}: Assigned ${a.activeSlots.length}h does not match required duration ${task.durationHours}h.`,
        });
      }

      if (!task.interruptible && a.activeSlots.length > 1) {
        const sorted = [...a.activeSlots].sort((x, y) => x - y);
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i] !== sorted[i - 1] + 1) {
            violations.push({
              constraintType: 'Non-Interruptible Continuity',
              severity: 'Error',
              taskId: task.id,
              slot: sorted[i],
              message: `${task.code} is non-interruptible but has a gap between ${formatSlotShort(sorted[i - 1])} and ${formatSlotShort(sorted[i])}.`,
            });
            break;
          }
        }
      }

      // 2. Earliest Start, Deadline & Operational Window
      if (a.startSlot < task.earliestStartSlot) {
        violations.push({
          constraintType: 'Deadline or Window',
          severity: 'Error',
          taskId: task.id,
          slot: a.startSlot,
          message: `${task.code} starts at ${formatSlotShort(a.startSlot)} before earliest start ${formatSlotShort(task.earliestStartSlot)}.`,
        });
      }
      if (a.endSlot > task.deadlineSlot) {
        violations.push({
          constraintType: 'Deadline or Window',
          severity: 'Error',
          taskId: task.id,
          slot: a.endSlot,
          message: `${task.code} finishes at ${formatSlotShort(a.endSlot)} past hard deadline ${formatSlotShort(task.deadlineSlot)}.`,
        });
      }

      // 3. Task Dependencies & Min/Max Lags
      for (const dep of task.dependencies) {
        const predAssign = assignMap.get(dep.predecessorId);
        if (!predAssign) {
          violations.push({
            constraintType: 'Task Dependency',
            severity: 'Error',
            taskId: task.id,
            message: `${task.code} is scheduled while predecessor ${dep.predecessorId} is unscheduled.`,
          });
          continue;
        }
        const lag = a.startSlot - predAssign.endSlot;
        if (lag < dep.minLagHours) {
          violations.push({
            constraintType: 'Task Dependency',
            severity: 'Error',
            taskId: task.id,
            slot: a.startSlot,
            message: `${task.code} violates minimum lag (${lag}h < ${dep.minLagHours}h) after predecessor ${dep.predecessorId}.`,
          });
        }
        if (dep.maxLagHours !== null && lag > dep.maxLagHours) {
          violations.push({
            constraintType: 'Task Dependency',
            severity: 'Error',
            taskId: task.id,
            slot: a.startSlot,
            message: `${task.code} violates maximum lag (${lag}h > ${dep.maxLagHours}h) after predecessor ${dep.predecessorId}.`,
          });
        }
      }

      // 4. Crew Size & Qualifications
      if (a.assignedWorkerIds.length !== task.requiredCrewSize) {
        violations.push({
          constraintType: 'Worker Qualifications',
          severity: 'Error',
          taskId: task.id,
          message: `${task.code} requires ${task.requiredCrewSize} workers, assigned ${a.assignedWorkerIds.length}.`,
        });
      }
      const coveredQuals = new Set<string>();
      for (const wId of a.assignedWorkerIds) {
        const w = workerMap.get(wId);
        if (w) {
          for (const q of w.qualifications) coveredQuals.add(q);
        }
      }
      for (const reqQ of task.requiredQualifications) {
        if (!coveredQuals.has(reqQ)) {
          violations.push({
            constraintType: 'Worker Qualifications',
            severity: 'Error',
            taskId: task.id,
            message: `${task.code} lacks required qualification '${reqQ}' in assigned crew.`,
          });
        }
      }

      // 5. Required Equipment Types
      const assignedTypes = a.assignedEquipmentIds.map((id) => equipMap.get(id)?.type ?? '');
      for (const reqType of task.requiredEquipmentTypes) {
        const idx = assignedTypes.indexOf(reqType);
        if (idx === -1) {
          violations.push({
            constraintType: 'Equipment Availability',
            severity: 'Error',
            taskId: task.id,
            message: `${task.code} missing required equipment type '${reqType}'.`,
          });
        } else {
          assignedTypes.splice(idx, 1);
        }
      }
    }

    // 6. Per-Slot Checks (Zone Heat, Occupancy, Worker Availability/Conflicts, Equipment Availability/Conflicts)
    for (const s of a.activeSlots) {
      const env = resolveIndependentSlotPolicy(state, task.zoneId, s);

      if (!isCompleted) {
        if (env.missingObservation) missingEnvCount++;
        if (env.forecastOnly) forecastOnlyCount++;

        if (!env.inWorkWindow) {
          violations.push({
            constraintType: 'Deadline or Window',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            message: `${task.code} scheduled outside configured operational shift window at ${formatSlotShort(s)}.`,
          });
        }

        if (!env.rule.allowedWorkloads.includes(task.workload)) {
          violations.push({
            constraintType: 'Heat Restriction',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            message: `${task.code} (${task.workload} workload) violates ${env.tier} heat restriction in ${task.zoneId} at ${formatSlotShort(s)}.`,
          });
        }
      }

      // Zone Occupancy accumulation
      if (!zoneOccupancyBySlot.has(task.zoneId)) {
        zoneOccupancyBySlot.set(task.zoneId, new Map());
      }
      const zMap = zoneOccupancyBySlot.get(task.zoneId)!;
      zMap.set(s, (zMap.get(s) ?? 0) + task.requiredCrewSize);

      // Worker slot checks
      for (const wId of a.assignedWorkerIds) {
        const w = workerMap.get(wId);
        if (!w) continue;
        if (!isCompleted && !w.availableSlots.includes(s)) {
          violations.push({
            constraintType: 'Worker Availability',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            resourceId: wId,
            message: `Worker ${w.code} assigned to ${task.code} at ${formatSlotShort(s)} when unavailable.`,
          });
        }
        if (!workerSlotAssignments.has(wId)) workerSlotAssignments.set(wId, new Map());
        const wMap = workerSlotAssignments.get(wId)!;
        if (wMap.has(s)) {
          violations.push({
            constraintType: 'Worker Conflict',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            resourceId: wId,
            message: `Worker ${w.code} double-booked at ${formatSlotShort(s)} (${wMap.get(s)!.taskId} and ${task.id}).`,
          });
        } else {
          wMap.set(s, { taskId: task.id, zoneId: task.zoneId });
        }
      }

      // Equipment slot checks
      for (const eqId of a.assignedEquipmentIds) {
        const eq = equipMap.get(eqId);
        if (!eq) continue;
        if (
          !isCompleted &&
          (eq.operationalStatus !== 'Available' || eq.unavailableSlots.includes(s))
        ) {
          violations.push({
            constraintType: 'Equipment Availability',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            resourceId: eqId,
            message: `Equipment ${eq.code} (${eq.operationalStatus}) unavailable for ${task.code} at ${formatSlotShort(s)}.`,
          });
        }
        if (!equipSlotAssignments.has(eqId)) equipSlotAssignments.set(eqId, new Map());
        const eMap = equipSlotAssignments.get(eqId)!;
        if (eMap.has(s)) {
          violations.push({
            constraintType: 'Equipment Conflict',
            severity: 'Error',
            taskId: task.id,
            slot: s,
            resourceId: eqId,
            message: `Equipment ${eq.code} double-booked at ${formatSlotShort(s)} (${eMap.get(s)} and ${task.id}).`,
          });
        } else {
          eMap.set(s, task.id);
        }
      }
    }
  }

  // 7. Zone Occupancy limits
  for (const [zoneId, slotMap] of zoneOccupancyBySlot.entries()) {
    for (const [s, count] of slotMap.entries()) {
      const env = resolveIndependentSlotPolicy(state, zoneId, s);
      if (count > env.effectiveMaxOccupancy) {
        violations.push({
          constraintType: 'Zone Occupancy',
          severity: 'Error',
          slot: s,
          resourceId: zoneId,
          message: `Zone ${zoneId} occupancy (${count}) exceeds limit (${env.effectiveMaxOccupancy}) at ${formatSlotShort(s)} under ${env.tier} policy.`,
        });
      }
    }
  }

  // 8. Worker Daily Hour Limits & Mandatory Recovery Cadence
  for (const [wId, slotMap] of workerSlotAssignments.entries()) {
    const w = workerMap.get(wId);
    if (!w) continue;

    const dayHours = new Map<number, number>();
    for (const s of slotMap.keys()) {
      const d = slotToDayIndex(s);
      dayHours.set(d, (dayHours.get(d) ?? 0) + 1);
    }
    for (const [day, hrs] of dayHours.entries()) {
      if (hrs > w.maxDailyHours) {
        violations.push({
          constraintType: 'Daily Hour Limit',
          severity: 'Error',
          resourceId: wId,
          message: `Worker ${w.code} scheduled ${hrs}h on Day ${day + 1}, exceeding daily limit (${w.maxDailyHours}h).`,
        });
      }
    }

    const sorted = Array.from(slotMap.keys()).sort((a, b) => a - b);
    let idx = 0;
    while (idx < sorted.length) {
      let endIdx = idx;
      let minAllowedCont = Infinity;
      let reqRest = 1;

      while (endIdx < sorted.length) {
        const s = sorted[endIdx];
        const info = slotMap.get(s)!;
        const env = resolveIndependentSlotPolicy(state, info.zoneId, s);
        minAllowedCont = Math.min(minAllowedCont, env.rule.maxContinuousWorkHours);
        reqRest = Math.max(reqRest, env.rule.mandatoryRestHours);

        const streak = endIdx - idx + 1;
        if (streak > minAllowedCont) {
          violations.push({
            constraintType: 'Mandatory Recovery',
            severity: 'Error',
            slot: s,
            resourceId: wId,
            message: `Worker ${w.code} continuous work (${streak}h) exceeds ${minAllowedCont}h limit at ${formatSlotShort(s)} without mandatory recovery.`,
          });
          break;
        }

        if (endIdx + 1 < sorted.length && sorted[endIdx + 1] === s + 1) {
          endIdx++;
        } else {
          if (streak === minAllowedCont && endIdx + 1 < sorted.length) {
            const gap = sorted[endIdx + 1] - s - 1;
            if (gap < reqRest) {
              violations.push({
                constraintType: 'Mandatory Recovery',
                severity: 'Error',
                slot: s,
                resourceId: wId,
                message: `Worker ${w.code} received ${gap}h recovery after ${streak}h continuous work at ${formatSlotShort(s)}; ${reqRest}h required.`,
              });
            }
          }
          break;
        }
      }
      idx = endIdx + 1;
    }
  }

  if (missingEnvCount > 0) {
    missingDataDetected = true;
    violations.push({
      constraintType: 'Missing Policy or Env Data',
      severity: 'Warning',
      message: `${missingEnvCount} scheduled zone-hour slot(s) lack explicit on-site or forecast thermal observations. Verify site conditions before shift release.`,
    });
  }

  if (forecastOnlyCount > 0) {
    violations.push({
      constraintType: 'Missing Policy or Env Data',
      severity: 'Warning',
      message: `${forecastOnlyCount} scheduled zone-hour slot(s) rely on Outdoor Weather Forecast rather than On-Site Measurements. Confirm workplace readings prior to start.`,
    });
  }

  const hasErrors = violations.some((v) => v.severity === 'Error');

  let statusLabel: ValidationReport['statusLabel'];
  if (hasErrors) {
    statusLabel = 'Invalid — Constraint Violations Detected';
  } else if (missingDataDetected) {
    statusLabel = 'Review Required — Missing Environmental or Policy Data';
  } else {
    statusLabel = 'Validated Against Configured Constraints — Supervisor Review Required';
  }

  return {
    isValid: !hasErrors,
    requiresHumanReview: true,
    missingDataDetected,
    statusLabel,
    governanceNotice:
      'Constraint check verifies configured operational rules only and does not constitute occupational safety certification. Qualified human supervisor approval is mandatory.',
    violations,
    checkedConstraints: [
      'Worker & Equipment Availability',
      'No Double-Booking Conflicts',
      'Crew Size & Qualifications',
      'Task Dependencies & Min/Max Lags',
      'Zone Occupancy Limits',
      'Configured Heat Restrictions',
      'Mandatory Recovery Periods',
      'Non-Interruptible Task Continuity',
      'Hard Deadlines & Shift Windows',
    ],
  };
}
