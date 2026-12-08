export type Qualification =
  | 'Heavy Equipment'
  | 'Asphalt Paving'
  | 'Compaction'
  | 'Certified Welding'
  | 'Drainage & Pipe'
  | 'Traffic & Haul'
  | 'QA/QC Inspection'
  | 'General Labor';

export type WorkloadLevel = 'Light' | 'Moderate' | 'Heavy';
export type TaskPriority = 'Critical' | 'High' | 'Medium' | 'Low';
export type TaskStatus = 'Scheduled' | 'In Progress' | 'Completed';
export type ExposureLevel = 'Exposed' | 'Partial Shade' | 'Sheltered';
export type EquipmentStatus = 'Available' | 'Maintenance' | 'Breakdown';

export type RestrictionTier =
  | 'Standard'
  | 'Elevated'
  | 'Severe'
  | 'Suspended'
  | 'Unverified';

export type ObservationSource =
  | 'On-Site Measurement'
  | 'Outdoor Weather Forecast'
  | 'Missing';

export type RecoveryStrategyId =
  | 'deadline'
  | 'cost'
  | 'stability'
  | 'balanced';

export type ScheduleVariantId =
  | 'original'
  | 'first-feasible'
  | RecoveryStrategyId;

export interface WorkZone {
  id: string;
  code: string;
  name: string;
  worksiteName: string;
  maxOccupancy: number;
  exposureLevel: ExposureLevel;
  active: boolean;
  notes: string;
}

export interface Worker {
  id: string;
  code: string;
  roleTitle: string;
  crew: string;
  qualifications: Qualification[];
  hourlyRate: number;
  maxDailyHours: number;
  /** Slot indices (0..47) when the worker is available */
  availableSlots: number[];
}

export interface EquipmentUnit {
  id: string;
  code: string;
  name: string;
  type: string;
  hourlyCost: number;
  operationalStatus: EquipmentStatus;
  /** Slot indices (0..47) when the equipment cannot be operated */
  unavailableSlots: number[];
}

export interface TaskDependency {
  predecessorId: string;
  minLagHours: number;
  maxLagHours: number | null;
}

export interface ConstructionTask {
  id: string;
  code: string;
  name: string;
  zoneId: string;
  priority: TaskPriority;
  durationHours: number;
  requiredCrewSize: number;
  requiredQualifications: Qualification[];
  requiredEquipmentTypes: string[];
  workload: WorkloadLevel;
  dependencies: TaskDependency[];
  earliestStartSlot: number;
  deadlineSlot: number;
  interruptible: boolean;
  status: TaskStatus;
  /** Original pre-disruption planned start slot */
  baselineStartSlot: number;
  baselineWorkerIds: string[];
  baselineEquipmentIds: string[];
  completionPct: number;
}

export interface EnvironmentalObservation {
  id: string;
  zoneId: string;
  startSlot: number;
  endSlot: number;
  source: ObservationSource;
  /** Synthetic thermal index (°C) for configured demo policy evaluation */
  thermalIndexC: number | null;
  humidityPct: number | null;
  restrictionTier: RestrictionTier;
  notes: string;
}

export interface TierRestrictionRule {
  tier: RestrictionTier;
  allowedWorkloads: WorkloadLevel[];
  maxContinuousWorkHours: number;
  mandatoryRestHours: number;
  occupancyMultiplier: number;
  description: string;
}

export interface OperationalPolicy {
  policyName: string;
  isSyntheticDemoPolicy: boolean;
  policyApprovedBySupervisor: boolean;
  allowedWorkWindowStartHour: number; // e.g., 5 (05:00)
  allowedWorkWindowEndHour: number;   // e.g., 21 (21:00)
  offPeakCostMultiplier: number;      // e.g., 1.15 outside 07:00-17:00
  tierRules: Record<RestrictionTier, TierRestrictionRule>;
}

export interface ProjectState {
  projectName: string;
  projectCode: string;
  horizonDays: number;
  totalSlots: number; // 48 (2 days * 24h)
  dayLabels: [string, string];
  zones: WorkZone[];
  workers: Worker[];
  equipment: EquipmentUnit[];
  tasks: ConstructionTask[];
  observations: EnvironmentalObservation[];
  policy: OperationalPolicy;
}

export interface ScheduledTaskAssignment {
  taskId: string;
  startSlot: number;
  endSlot: number; // exclusive end slot (max active slot + 1)
  activeSlots: number[]; // slots where work occurs (may have rest gaps if interruptible)
  restSlots: number[]; // mandatory rest slots inside task span
  assignedWorkerIds: string[];
  assignedEquipmentIds: string[];
  estimatedCost: number;
  delayVsBaselineHours: number;
  crewChangesCount: number;
  isCriticalPath: boolean;
}

export type DeferredReasonCategory =
  | 'Proven Constraint Conflict'
  | 'Bounded Search Limit Reached'
  | 'Resource or Predecessor Contention'
  | 'Circular Dependency';

export interface DeferredTaskRecord {
  taskId: string;
  category: DeferredReasonCategory;
  reasons: string[];
  blockingPredecessorIds: string[];
  conflictingResourceIds: string[];
}

export interface ScheduleMetrics {
  totalTasks: number;
  completedTasks: number;
  scheduledTasks: number;
  deferredTasks: number;
  projectedCompletionSlot: number;
  baselineCompletionSlot: number;
  criticalPathDelayHours: number;
  totalDelayHours: number;
  estimatedTotalCost: number;
  baselineEstimatedCost: number;
  laborUtilizationPct: number;
  equipmentUtilizationPct: number;
  crewReassignments: number;
  constraintViolationsCount: number;
  executionTimeMs: number;
}

export interface ValidationViolation {
  constraintType:
    | 'Worker Availability'
    | 'Worker Conflict'
    | 'Worker Qualifications'
    | 'Daily Hour Limit'
    | 'Equipment Availability'
    | 'Equipment Conflict'
    | 'Task Dependency'
    | 'Zone Occupancy'
    | 'Heat Restriction'
    | 'Mandatory Recovery'
    | 'Non-Interruptible Continuity'
    | 'Deadline or Window'
    | 'Missing Policy or Env Data';
  severity: 'Error' | 'Warning';
  taskId?: string;
  slot?: number;
  resourceId?: string;
  message: string;
}

export interface ValidationReport {
  isValid: boolean;
  requiresHumanReview: boolean;
  missingDataDetected: boolean;
  statusLabel:
    | 'Validated Against Configured Constraints — Supervisor Review Required'
    | 'Review Required — Missing Environmental or Policy Data'
    | 'Invalid — Constraint Violations Detected';
  governanceNotice: string;
  violations: ValidationViolation[];
  checkedConstraints: string[];
}

export interface ScheduleResult {
  variantId: ScheduleVariantId;
  strategyName: string;
  strategyDescription: string;
  assignments: ScheduledTaskAssignment[];
  deferred: DeferredTaskRecord[];
  metrics: ScheduleMetrics;
  validation: ValidationReport;
  searchStepsUsed: number;
  searchBudgetExhausted: boolean;
  missingEnvSlotsCount: number;
}

export interface SupervisorDecision {
  id: string;
  timestamp: string;
  strategyId: ScheduleVariantId;
  strategyName: string;
  decisionStatus:
    | 'Approved for Field Execution'
    | 'Approved with Field Conditions'
    | 'Deferred / Escalated'
    | 'Rejected';
  supervisorName: string;
  notes: string;
  scenarioName: string;
  projectedDelayHours: number;
  estimatedCost: number;
  scheduledCount: number;
  deferredCount: number;
}

export interface SimulationConfig {
  name: string;
  heatSeverityShift: 'none' | 'elevated-afternoon' | 'severe-all-day' | 'afternoon-halt';
  breakdownEquipmentIds: string[];
  breakdownStartSlot: number;
  breakdownEndSlot: number;
  unavailableWorkerCount: number;
  unavailableCrew: string | 'All';
  delayedTaskId: string | null;
  delayedTaskExtraHours: number;
  extraDemandTask: boolean;
  extraDemandZoneId: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  source: 'gemini' | 'deterministic-fallback';
  modelName?: string;
  modelTier?: 'primary' | 'secondary' | 'fallback';
  latencyMs?: number;
  attempts?: number;
  warning?: string;
}
