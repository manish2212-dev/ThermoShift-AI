import React, { useMemo, useState } from 'react';
import { Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { formatSlotShort } from '../domain/timeUtils';
import {
  ConstructionTask,
  EnvironmentalObservation,
  EquipmentStatus,
  EquipmentUnit,
  ExposureLevel,
  ObservationSource,
  ProjectState,
  Qualification,
  RestrictionTier,
  TaskPriority,
  TaskStatus,
  Worker,
  WorkZone,
  WorkloadLevel,
} from '../domain/types';

interface WorksiteManagementViewProps {
  projectState: ProjectState;
  onUpdateState: (updater: (prev: ProjectState) => ProjectState) => void;
}

type SubTab = 'tasks' | 'workers' | 'equipment' | 'zones' | 'environment';

const ALL_QUALIFICATIONS: Qualification[] = [
  'Heavy Equipment',
  'Asphalt Paving',
  'Compaction',
  'Certified Welding',
  'Drainage & Pipe',
  'Traffic & Haul',
  'QA/QC Inspection',
  'General Labor',
];

export const WorksiteManagementView: React.FC<WorksiteManagementViewProps> = ({
  projectState,
  onUpdateState,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('tasks');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modal state
  const [editingTask, setEditingTask] = useState<ConstructionTask | null>(null);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [editingEquip, setEditingEquip] = useState<EquipmentUnit | null>(null);
  const [editingZone, setEditingZone] = useState<WorkZone | null>(null);
  const [editingObs, setEditingObs] = useState<EnvironmentalObservation | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [newDepPredId, setNewDepPredId] = useState<string>('');
  const [newDepMinLag, setNewDepMinLag] = useState<number>(0);
  const [newDepMaxLag, setNewDepMaxLag] = useState<string>('');
  const [equipBlockStart, setEquipBlockStart] = useState<number>(12);
  const [equipBlockEnd, setEquipBlockEnd] = useState<number>(14);

  const equipmentTypes = useMemo(
    () =>
      Array.from(
        new Set([
          ...projectState.equipment.map((e) => e.type),
          'Paver',
          'Roller',
          'Excavator',
          'Haul Truck',
          'Welder Rig',
          'Mobile Crane',
        ])
      ),
    [projectState.equipment]
  );

  const q = search.trim().toLowerCase();

  const filteredTasks = useMemo(
    () =>
      projectState.tasks.filter((t) => {
        if (statusFilter !== 'all' && t.status !== statusFilter && t.priority !== statusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          t.code.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.zoneId.toLowerCase().includes(q)
        );
      }),
    [projectState.tasks, q, statusFilter]
  );

  const filteredWorkers = useMemo(
    () =>
      projectState.workers.filter((w) => {
        if (statusFilter !== 'all' && w.crew !== statusFilter) return false;
        if (!q) return true;
        return (
          w.code.toLowerCase().includes(q) ||
          w.roleTitle.toLowerCase().includes(q) ||
          w.crew.toLowerCase().includes(q) ||
          w.qualifications.some((ql) => ql.toLowerCase().includes(q))
        );
      }),
    [projectState.workers, q, statusFilter]
  );

  const filteredEquip = useMemo(
    () =>
      projectState.equipment.filter((e) => {
        if (statusFilter !== 'all' && e.operationalStatus !== statusFilter) return false;
        if (!q) return true;
        return (
          e.code.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q)
        );
      }),
    [projectState.equipment, q, statusFilter]
  );

  const filteredZones = useMemo(
    () =>
      projectState.zones.filter((z) => {
        if (statusFilter === 'active' && !z.active) return false;
        if (statusFilter === 'inactive' && z.active) return false;
        if (!q) return true;
        return z.code.toLowerCase().includes(q) || z.name.toLowerCase().includes(q);
      }),
    [projectState.zones, q, statusFilter]
  );

  const filteredObs = useMemo(
    () =>
      projectState.observations.filter((o) => {
        if (statusFilter !== 'all' && o.restrictionTier !== statusFilter) return false;
        if (!q) return true;
        return (
          o.zoneId.toLowerCase().includes(q) ||
          o.source.toLowerCase().includes(q) ||
          o.notes.toLowerCase().includes(q)
        );
      }),
    [projectState.observations, q, statusFilter]
  );

  const closeAllModals = () => {
    setEditingTask(null);
    setEditingWorker(null);
    setEditingEquip(null);
    setEditingZone(null);
    setEditingObs(null);
    setFormError(null);
  };

  const openNewRecord = () => {
    setFormError(null);
    if (subTab === 'tasks') {
      const nextNum = projectState.tasks.length + 1;
      setEditingTask({
        id: `T-NEW-${Date.now()}`,
        code: `ACT-${String(nextNum).padStart(2, '0')}`,
        name: '',
        zoneId: projectState.zones[0]?.id ?? 'Z-1',
        priority: 'Medium',
        durationHours: 2,
        requiredCrewSize: 2,
        requiredQualifications: ['General Labor'],
        requiredEquipmentTypes: [],
        workload: 'Moderate',
        dependencies: [],
        earliestStartSlot: 7,
        deadlineSlot: 40,
        interruptible: true,
        status: 'Scheduled',
        baselineStartSlot: 7,
        baselineWorkerIds: [],
        baselineEquipmentIds: [],
        completionPct: 0,
      });
    } else if (subTab === 'workers') {
      const nextNum = projectState.workers.length + 1;
      const defaultSlots = [
        ...Array.from({ length: 17 }, (_, i) => i + 5),
        ...Array.from({ length: 17 }, (_, i) => i + 29),
      ];
      setEditingWorker({
        id: `W-NEW-${Date.now()}`,
        code: `WK-${100 + nextNum}`,
        roleTitle: '',
        crew: 'Earthworks & Drainage',
        qualifications: ['General Labor'],
        hourlyRate: 45,
        maxDailyHours: 10,
        availableSlots: defaultSlots,
      });
    } else if (subTab === 'equipment') {
      const nextNum = projectState.equipment.length + 1;
      setEditingEquip({
        id: `EQ-NEW-${Date.now()}`,
        code: `EQP-${String(nextNum).padStart(2, '0')}`,
        name: '',
        type: 'Haul Truck',
        hourlyCost: 130,
        operationalStatus: 'Available',
        unavailableSlots: [],
      });
    } else if (subTab === 'zones') {
      const nextNum = projectState.zones.length + 1;
      setEditingZone({
        id: `Z-NEW-${Date.now()}`,
        code: `ZN-${420 + nextNum}`,
        name: '',
        worksiteName: 'I-95 Northbound Seg 4',
        maxOccupancy: 6,
        exposureLevel: 'Exposed',
        active: true,
        notes: '',
      });
    } else {
      setEditingObs({
        id: `OBS-NEW-${Date.now()}`,
        zoneId: projectState.zones[0]?.id ?? 'Z-1',
        startSlot: 12,
        endSlot: 16,
        source: 'On-Site Measurement',
        thermalIndexC: 35.0,
        humidityPct: 60,
        restrictionTier: 'Severe',
        notes: '',
      });
    }
  };

  const handleSaveTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    if (!editingTask.name.trim() || !editingTask.code.trim()) {
      setFormError('Task code and name are required.');
      return;
    }
    if (editingTask.durationHours < 1 || editingTask.durationHours > 12) {
      setFormError('Duration must be between 1 and 12 hours.');
      return;
    }
    if (editingTask.earliestStartSlot + editingTask.durationHours > editingTask.deadlineSlot) {
      setFormError('Deadline slot must allow earliest start + duration.');
      return;
    }
    if (editingTask.requiredQualifications.length === 0) {
      setFormError('Select at least one required qualification.');
      return;
    }

    onUpdateState((prev) => {
      const exists = prev.tasks.some((t) => t.id === editingTask.id);
      const normalizedTask = exists
        ? editingTask
        : { ...editingTask, baselineStartSlot: editingTask.earliestStartSlot };
      return {
        ...prev,
        tasks: exists
          ? prev.tasks.map((t) => (t.id === editingTask.id ? normalizedTask : t))
          : [...prev.tasks, normalizedTask],
      };
    });
    closeAllModals();
  };

  const handleSaveWorker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWorker) return;
    if (!editingWorker.code.trim() || !editingWorker.roleTitle.trim()) {
      setFormError('Worker code and role title are required.');
      return;
    }
    if (editingWorker.hourlyRate <= 0 || editingWorker.maxDailyHours < 1) {
      setFormError('Hourly rate and max daily hours must be positive.');
      return;
    }
    onUpdateState((prev) => {
      const exists = prev.workers.some((w) => w.id === editingWorker.id);
      return {
        ...prev,
        workers: exists
          ? prev.workers.map((w) => (w.id === editingWorker.id ? editingWorker : w))
          : [...prev.workers, editingWorker],
      };
    });
    closeAllModals();
  };

  const handleSaveEquip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEquip) return;
    if (!editingEquip.code.trim() || !editingEquip.name.trim()) {
      setFormError('Equipment code and name are required.');
      return;
    }
    onUpdateState((prev) => {
      const exists = prev.equipment.some((eq) => eq.id === editingEquip.id);
      return {
        ...prev,
        equipment: exists
          ? prev.equipment.map((eq) => (eq.id === editingEquip.id ? editingEquip : eq))
          : [...prev.equipment, editingEquip],
      };
    });
    closeAllModals();
  };

  const handleSaveZone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingZone) return;
    if (!editingZone.code.trim() || !editingZone.name.trim()) {
      setFormError('Zone code and name are required.');
      return;
    }
    onUpdateState((prev) => {
      const exists = prev.zones.some((z) => z.id === editingZone.id);
      return {
        ...prev,
        zones: exists
          ? prev.zones.map((z) => (z.id === editingZone.id ? editingZone : z))
          : [...prev.zones, editingZone],
      };
    });
    closeAllModals();
  };

  const handleSaveObs = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingObs) return;
    if (editingObs.startSlot >= editingObs.endSlot) {
      setFormError('Observation end slot must be greater than start slot.');
      return;
    }
    onUpdateState((prev) => {
      const exists = prev.observations.some((o) => o.id === editingObs.id);
      return {
        ...prev,
        observations: exists
          ? prev.observations.map((o) => (o.id === editingObs.id ? editingObs : o))
          : [...prev.observations, editingObs],
      };
    });
    closeAllModals();
  };

  const crews = Array.from(new Set(projectState.workers.map((w) => w.crew)));
  const zoneMap = new Map(projectState.zones.map((z) => [z.id, z]));

  return (
    <div className="space-y-5">
      {/* Sub-navigation + Search & Add Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              ['tasks', `Activities (${projectState.tasks.length})`],
              ['workers', `Workers (${projectState.workers.length})`],
              ['equipment', `Equipment (${projectState.equipment.length})`],
              ['zones', `Zones (${projectState.zones.length})`],
              ['environment', `Environment & Policy (${projectState.observations.length})`],
            ] as [SubTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubTab(id);
                setStatusFilter('all');
                setSearch('');
              }}
              className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              aria-label="Search worksite records"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search records..."
              className="w-48 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <select
            aria-label="Filter records"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-cyan-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="all">All Records</option>
            {subTab === 'tasks' && (
              <>
                <option value="Critical">Critical Priority</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Completed">Completed</option>
              </>
            )}
            {subTab === 'workers' &&
              crews.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            {subTab === 'equipment' && (
              <>
                <option value="Available">Available</option>
                <option value="Maintenance">Maintenance</option>
                <option value="Breakdown">Breakdown</option>
              </>
            )}
            {subTab === 'zones' && (
              <>
                <option value="active">Active Zones</option>
                <option value="inactive">Inactive Zones</option>
              </>
            )}
            {subTab === 'environment' && (
              <>
                <option value="Standard">Standard</option>
                <option value="Elevated">Elevated</option>
                <option value="Severe">Severe</option>
                <option value="Suspended">Suspended</option>
              </>
            )}
          </select>

          <button
            type="button"
            onClick={openNewRecord}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-cyan-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-cyan-600"
          >
            <Plus className="h-3.5 w-3.5" />
            Add {subTab === 'tasks' ? 'Activity' : subTab === 'workers' ? 'Worker' : subTab === 'equipment' ? 'Equipment' : subTab === 'zones' ? 'Zone' : 'Observation'}
          </button>
        </div>
      </div>

      {/* Policy Settings Bar on Environment Tab */}
      {subTab === 'environment' && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {projectState.policy.policyName}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Configurable synthetic operational thresholds. Changes immediately rerun the Heat Disruption Recovery Engine.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">Shift Start (h):</span>
                <input
                  type="number"
                  min={0}
                  max={12}
                  value={projectState.policy.allowedWorkWindowStartHour}
                  onChange={(e) => {
                    const val = Math.max(0, Math.min(12, Number(e.target.value) || 0));
                    onUpdateState((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, allowedWorkWindowStartHour: val },
                    }));
                  }}
                  className="w-16 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">Shift End (h):</span>
                <input
                  type="number"
                  min={14}
                  max={23}
                  value={projectState.policy.allowedWorkWindowEndHour}
                  onChange={(e) => {
                    const val = Math.max(14, Math.min(23, Number(e.target.value) || 22));
                    onUpdateState((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, allowedWorkWindowEndHour: val },
                    }));
                  }}
                  className="w-16 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">Off-Peak Mult.:</span>
                <input
                  type="number"
                  step={0.05}
                  min={1}
                  max={3}
                  value={projectState.policy.offPeakCostMultiplier}
                  onChange={(e) => {
                    const val = Math.max(1, Math.min(3, Number(e.target.value) || 1.15));
                    onUpdateState((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, offPeakCostMultiplier: val },
                    }));
                  }}
                  className="w-16 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={projectState.policy.policyApprovedBySupervisor}
                  onChange={(e) =>
                    onUpdateState((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, policyApprovedBySupervisor: e.target.checked },
                    }))
                  }
                  className="rounded border-slate-300"
                />
                Supervisor Approved Policy
              </label>
            </div>
          </div>
        </div>
      )}

      {actionNotice && (
        <div className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="ml-4 font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Data Tables */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          {subTab === 'tasks' && (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Code &amp; Activity</th>
                  <th className="px-3 py-2.5 font-medium">Zone</th>
                  <th className="px-3 py-2.5 font-medium">Priority · Workload</th>
                  <th className="px-3 py-2.5 text-right font-medium">Dur.</th>
                  <th className="px-3 py-2.5 text-right font-medium">Crew</th>
                  <th className="px-3 py-2.5 font-medium">Window</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono text-cyan-700 dark:text-cyan-400">{t.code}</span> · {t.name}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {t.interruptible ? 'Interruptible' : 'Non-interruptible'} ·{' '}
                        {t.requiredQualifications.join(', ')}
                        {t.requiredEquipmentTypes.length > 0
                          ? ` · Equip: ${t.requiredEquipmentTypes.join(', ')}`
                          : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {zoneMap.get(t.zoneId)?.code ?? t.zoneId}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                      {t.priority} · {t.workload}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{t.durationHours}h</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{t.requiredCrewSize}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      {formatSlotShort(t.earliestStartSlot)} → {formatSlotShort(t.deadlineSlot)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={
                          t.status === 'Completed'
                            ? 'font-medium text-teal-700 dark:text-teal-400'
                            : 'font-medium text-slate-700 dark:text-slate-300'
                        }
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${t.code}`}
                          onClick={() => {
                            setFormError(null);
                            setEditingTask({ ...t, dependencies: [...t.dependencies] });
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${t.code}`}
                          onClick={() =>
                            onUpdateState((prev) => ({
                              ...prev,
                              tasks: prev.tasks
                                .filter((x) => x.id !== t.id)
                                .map((x) => ({
                                  ...x,
                                  dependencies: x.dependencies.filter(
                                    (d) => d.predecessorId !== t.id
                                  ),
                                })),
                            }))
                          }
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {subTab === 'workers' && (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Worker Code &amp; Role</th>
                  <th className="px-3 py-2.5 font-medium">Crew</th>
                  <th className="px-3 py-2.5 font-medium">Qualifications</th>
                  <th className="px-3 py-2.5 text-right font-medium">Rate</th>
                  <th className="px-3 py-2.5 text-right font-medium">Max/Day</th>
                  <th className="px-3 py-2.5 text-right font-medium">Avail. Slots</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredWorkers.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-cyan-700 dark:text-cyan-400">{w.code}</span> · {w.roleTitle}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{w.crew}</td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                      {w.qualifications.join(' · ')}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">${w.hourlyRate}/h</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{w.maxDailyHours}h</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {w.availableSlots.length}h
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${w.code}`}
                          onClick={() => {
                            setFormError(null);
                            setEditingWorker({ ...w, qualifications: [...w.qualifications], availableSlots: [...w.availableSlots] });
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${w.code}`}
                          onClick={() => {
                            setActionNotice(null);
                            onUpdateState((prev) => ({
                              ...prev,
                              workers: prev.workers.filter((x) => x.id !== w.id),
                              tasks: prev.tasks.map((t) => ({
                                ...t,
                                baselineWorkerIds: t.baselineWorkerIds.filter((id) => id !== w.id),
                              })),
                            }));
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {subTab === 'equipment' && (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Unit Code &amp; Name</th>
                  <th className="px-3 py-2.5 font-medium">Type</th>
                  <th className="px-3 py-2.5 text-right font-medium">Hourly Cost</th>
                  <th className="px-3 py-2.5 font-medium">Operational Status</th>
                  <th className="px-3 py-2.5 text-right font-medium">Blocked Slots</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEquip.map((eq) => (
                  <tr key={eq.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-cyan-700 dark:text-cyan-400">{eq.code}</span> · {eq.name}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{eq.type}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">${eq.hourlyCost}/h</td>
                    <td className="px-3 py-2.5">
                      <select
                        aria-label={`Status for ${eq.code}`}
                        value={eq.operationalStatus}
                        onChange={(e) => {
                          const next = e.target.value as EquipmentStatus;
                          onUpdateState((prev) => ({
                            ...prev,
                            equipment: prev.equipment.map((item) =>
                              item.id === eq.id ? { ...item, operationalStatus: next } : item
                            ),
                          }));
                        }}
                        className={`rounded border px-2 py-1 text-xs font-medium ${
                          eq.operationalStatus === 'Available'
                            ? 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-300'
                            : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                        }`}
                      >
                        <option value="Available">Available</option>
                        <option value="Maintenance">Maintenance</option>
                        <option value="Breakdown">Breakdown</option>
                      </select>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {eq.unavailableSlots.length}h
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${eq.code}`}
                          onClick={() => {
                            setFormError(null);
                            setEditingEquip({ ...eq });
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${eq.code}`}
                          onClick={() => {
                            setActionNotice(null);
                            onUpdateState((prev) => ({
                              ...prev,
                              equipment: prev.equipment.filter((x) => x.id !== eq.id),
                              tasks: prev.tasks.map((t) => ({
                                ...t,
                                baselineEquipmentIds: t.baselineEquipmentIds.filter((id) => id !== eq.id),
                              })),
                            }));
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {subTab === 'zones' && (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Zone Code &amp; Name</th>
                  <th className="px-3 py-2.5 font-medium">Exposure</th>
                  <th className="px-3 py-2.5 text-right font-medium">Max Occupancy</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredZones.map((z) => (
                  <tr key={z.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono text-cyan-700 dark:text-cyan-400">{z.code}</span> · {z.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{z.notes}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{z.exposureLevel}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{z.maxOccupancy}</td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateState((prev) => ({
                            ...prev,
                            zones: prev.zones.map((item) =>
                              item.id === z.id ? { ...item, active: !item.active } : item
                            ),
                          }))
                        }
                        className={`font-medium ${
                          z.active
                            ? 'text-teal-700 dark:text-teal-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {z.active ? 'Active' : 'Suspended'}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${z.code}`}
                          onClick={() => {
                            setFormError(null);
                            setEditingZone({ ...z });
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${z.code}`}
                          onClick={() => {
                            const referencingTasks = projectState.tasks.filter((t) => t.zoneId === z.id);
                            if (referencingTasks.length > 0) {
                              setActionNotice(
                                `Cannot delete zone ${z.code}: ${referencingTasks.length} activity record(s) (${referencingTasks
                                  .slice(0, 3)
                                  .map((t) => t.code)
                                  .join(', ')}) are assigned to it. Reassign or remove them first.`
                              );
                              return;
                            }
                            setActionNotice(null);
                            onUpdateState((prev) => ({
                              ...prev,
                              zones: prev.zones.filter((x) => x.id !== z.id),
                              observations: prev.observations.filter((o) => o.zoneId !== z.id),
                            }));
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {subTab === 'environment' && (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Zone &amp; Window</th>
                  <th className="px-3 py-2.5 font-medium">Source Classification</th>
                  <th className="px-3 py-2.5 text-right font-medium">Index</th>
                  <th className="px-3 py-2.5 font-medium">Configured Tier</th>
                  <th className="px-3 py-2.5 font-medium">Notes</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredObs.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-cyan-700 dark:text-cyan-400">
                        {zoneMap.get(o.zoneId)?.code ?? o.zoneId}
                      </span>{' '}
                      · <span className="font-mono tabular-nums">{formatSlotShort(o.startSlot)} – {formatSlotShort(o.endSlot)}</span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{o.source}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {o.thermalIndexC !== null ? `${o.thermalIndexC}°C` : 'Missing'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`font-medium ${
                          o.restrictionTier === 'Suspended'
                            ? 'text-red-600 dark:text-red-400'
                            : o.restrictionTier === 'Severe'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {o.restrictionTier}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2.5 text-slate-500 dark:text-slate-400">
                      {o.notes}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit observation ${o.id}`}
                          onClick={() => {
                            setFormError(null);
                            setEditingObs({ ...o });
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete observation ${o.id}`}
                          onClick={() =>
                            onUpdateState((prev) => ({
                              ...prev,
                              observations: prev.observations.filter((x) => x.id !== o.id),
                            }))
                          }
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Modals for Creating / Editing Records */}
      {(editingTask || editingWorker || editingEquip || editingZone || editingObs) && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingTask && 'Edit Construction Activity'}
                {editingWorker && 'Edit Worker Record'}
                {editingEquip && 'Edit Equipment Unit'}
                {editingZone && 'Edit Operational Zone'}
                {editingObs && 'Edit Environmental Observation'}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={closeAllModals}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mt-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200">
                {formError}
              </div>
            )}

            {editingTask && (
              <form onSubmit={handleSaveTask} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Code</span>
                    <input
                      type="text"
                      value={editingTask.code}
                      onChange={(e) => setEditingTask({ ...editingTask, code: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Activity Name</span>
                    <input
                      type="text"
                      value={editingTask.name}
                      onChange={(e) => setEditingTask({ ...editingTask, name: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Zone</span>
                    <select
                      value={editingTask.zoneId}
                      onChange={(e) => setEditingTask({ ...editingTask, zoneId: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      {projectState.zones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Priority</span>
                    <select
                      value={editingTask.priority}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, priority: e.target.value as TaskPriority })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Critical">Critical</option>
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Workload</span>
                    <select
                      value={editingTask.workload}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, workload: e.target.value as WorkloadLevel })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Light">Light</option>
                      <option value="Moderate">Moderate</option>
                      <option value="Heavy">Heavy</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Dur (h)</span>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={editingTask.durationHours}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, durationHours: Number(e.target.value) || 1 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Crew</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={editingTask.requiredCrewSize}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, requiredCrewSize: Number(e.target.value) || 1 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Earliest Slot</span>
                    <input
                      type="number"
                      min={0}
                      max={46}
                      value={editingTask.earliestStartSlot}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, earliestStartSlot: Number(e.target.value) || 0 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Deadline Slot</span>
                    <input
                      type="number"
                      min={1}
                      max={48}
                      value={editingTask.deadlineSlot}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, deadlineSlot: Number(e.target.value) || 47 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Status</span>
                    <select
                      value={editingTask.status}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, status: e.target.value as TaskStatus })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Scheduled">Scheduled</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pt-5 font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={editingTask.interruptible}
                      onChange={(e) =>
                        setEditingTask({ ...editingTask, interruptible: e.target.checked })
                      }
                    />
                    Interruptible across rest breaks
                  </label>
                </div>

                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Required Qualifications
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {ALL_QUALIFICATIONS.map((qual) => {
                      const checked = editingTask.requiredQualifications.includes(qual);
                      return (
                        <label key={qual} className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...editingTask.requiredQualifications, qual]
                                : editingTask.requiredQualifications.filter((x) => x !== qual);
                              setEditingTask({ ...editingTask, requiredQualifications: next });
                            }}
                          />
                          {qual}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Required Equipment Types
                  </span>
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                    {equipmentTypes.map((eqType) => {
                      const checked = editingTask.requiredEquipmentTypes.includes(eqType);
                      return (
                        <label key={eqType} className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...editingTask.requiredEquipmentTypes, eqType]
                                : editingTask.requiredEquipmentTypes.filter((x) => x !== eqType);
                              setEditingTask({ ...editingTask, requiredEquipmentTypes: next });
                            }}
                          />
                          {eqType}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Predecessor Dependencies ({editingTask.dependencies.length})
                  </span>
                  {editingTask.dependencies.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      {editingTask.dependencies.map((dep) => {
                        const pred = projectState.tasks.find((x) => x.id === dep.predecessorId);
                        return (
                          <div
                            key={dep.predecessorId}
                            className="flex items-center justify-between rounded bg-white px-2 py-1 dark:bg-slate-900"
                          >
                            <span className="font-mono text-[11px]">
                              {pred?.code ?? dep.predecessorId} (min +{dep.minLagHours}h
                              {dep.maxLagHours !== null ? `, max ${dep.maxLagHours}h` : ''})
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingTask({
                                  ...editingTask,
                                  dependencies: editingTask.dependencies.filter(
                                    (d) => d.predecessorId !== dep.predecessorId
                                  ),
                                })
                              }
                              className="text-[11px] font-medium text-red-600 hover:underline dark:text-red-400"
                            >
                              Remove
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-2 grid grid-cols-12 gap-1.5">
                    <select
                      aria-label="Select predecessor activity"
                      value={newDepPredId}
                      onChange={(e) => setNewDepPredId(e.target.value)}
                      className="col-span-5 rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="">Add predecessor...</option>
                      {projectState.tasks
                        .filter(
                          (x) =>
                            x.id !== editingTask.id &&
                            !editingTask.dependencies.some((d) => d.predecessorId === x.id)
                        )
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.code} · {x.name.slice(0, 22)}
                          </option>
                        ))}
                    </select>
                    <input
                      type="number"
                      aria-label="Minimum lag hours"
                      min={0}
                      max={24}
                      value={newDepMinLag}
                      onChange={(e) => setNewDepMinLag(Math.max(0, Number(e.target.value) || 0))}
                      placeholder="Min"
                      title="Min lag (h)"
                      className="col-span-2 rounded border border-slate-200 bg-white px-1.5 py-1 font-mono dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="number"
                      aria-label="Maximum lag hours"
                      min={0}
                      max={24}
                      value={newDepMaxLag}
                      onChange={(e) => setNewDepMaxLag(e.target.value)}
                      placeholder="Max"
                      title="Optional max lag (h)"
                      className="col-span-2 rounded border border-slate-200 bg-white px-1.5 py-1 font-mono dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newDepPredId) return;
                        const maxLagVal =
                          newDepMaxLag.trim() === ''
                            ? null
                            : Math.max(newDepMinLag, Number(newDepMaxLag) || 0);
                        setEditingTask({
                          ...editingTask,
                          dependencies: [
                            ...editingTask.dependencies,
                            {
                              predecessorId: newDepPredId,
                              minLagHours: newDepMinLag,
                              maxLagHours: maxLagVal,
                            },
                          ],
                        });
                        setNewDepPredId('');
                        setNewDepMinLag(0);
                        setNewDepMaxLag('');
                      }}
                      className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Add Link
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeAllModals}
                    className="rounded border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-cyan-700 px-4 py-1.5 font-medium text-white hover:bg-cyan-600"
                  >
                    Save Activity
                  </button>
                </div>
              </form>
            )}

            {editingWorker && (
              <form onSubmit={handleSaveWorker} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Code</span>
                    <input
                      type="text"
                      value={editingWorker.code}
                      onChange={(e) => setEditingWorker({ ...editingWorker, code: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Role Title</span>
                    <input
                      type="text"
                      value={editingWorker.roleTitle}
                      onChange={(e) => setEditingWorker({ ...editingWorker, roleTitle: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Crew</span>
                    <input
                      type="text"
                      value={editingWorker.crew}
                      onChange={(e) => setEditingWorker({ ...editingWorker, crew: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Rate ($/h)</span>
                    <input
                      type="number"
                      min={15}
                      max={250}
                      value={editingWorker.hourlyRate}
                      onChange={(e) =>
                        setEditingWorker({ ...editingWorker, hourlyRate: Number(e.target.value) || 40 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Max Daily (h)</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={editingWorker.maxDailyHours}
                      onChange={(e) =>
                        setEditingWorker({ ...editingWorker, maxDailyHours: Number(e.target.value) || 10 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">Qualifications</span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {ALL_QUALIFICATIONS.map((qual) => {
                      const checked = editingWorker.qualifications.includes(qual);
                      return (
                        <label key={qual} className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...editingWorker.qualifications, qual]
                                : editingWorker.qualifications.filter((qItem) => qItem !== qual);
                              setEditingWorker({ ...editingWorker, qualifications: next });
                            }}
                          />
                          {qual}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Shift Availability ({editingWorker.availableSlots.length}h across 2 days)
                    </span>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          const slots: number[] = [];
                          for (let h = 5; h < 22; h++) slots.push(h, 24 + h);
                          setEditingWorker({ ...editingWorker, availableSlots: slots });
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                      >
                        Full 05–22
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const slots: number[] = [];
                          for (let h = 5; h < 13; h++) slots.push(h);
                          for (let h = 5; h < 22; h++) slots.push(24 + h);
                          setEditingWorker({ ...editingWorker, availableSlots: slots });
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                      >
                        Day 1 AM Only
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const slots: number[] = [];
                          for (let h = 5; h < 22; h++) slots.push(24 + h);
                          setEditingWorker({ ...editingWorker, availableSlots: slots });
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                      >
                        Day 2 Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingWorker({ ...editingWorker, availableSlots: [] })}
                        className="rounded border border-red-200 bg-white px-2 py-0.5 text-red-600 hover:bg-red-50 dark:border-red-900 dark:bg-slate-900 dark:text-red-400"
                      >
                        Unavailable
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeAllModals}
                    className="rounded border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-cyan-700 px-4 py-1.5 font-medium text-white hover:bg-cyan-600"
                  >
                    Save Worker
                  </button>
                </div>
              </form>
            )}

            {editingEquip && (
              <form onSubmit={handleSaveEquip} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Code</span>
                    <input
                      type="text"
                      value={editingEquip.code}
                      onChange={(e) => setEditingEquip({ ...editingEquip, code: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Equipment Name</span>
                    <input
                      type="text"
                      value={editingEquip.name}
                      onChange={(e) => setEditingEquip({ ...editingEquip, name: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Type</span>
                    <input
                      type="text"
                      value={editingEquip.type}
                      onChange={(e) => setEditingEquip({ ...editingEquip, type: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Cost ($/h)</span>
                    <input
                      type="number"
                      min={10}
                      max={1500}
                      value={editingEquip.hourlyCost}
                      onChange={(e) =>
                        setEditingEquip({ ...editingEquip, hourlyCost: Number(e.target.value) || 100 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Status</span>
                    <select
                      value={editingEquip.operationalStatus}
                      onChange={(e) =>
                        setEditingEquip({
                          ...editingEquip,
                          operationalStatus: e.target.value as EquipmentStatus,
                        })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Available">Available</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Breakdown">Breakdown</option>
                    </select>
                  </label>
                </div>

                <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Scheduled Maintenance / Blocked Slots ({editingEquip.unavailableSlots.length}h)
                    </span>
                    {editingEquip.unavailableSlots.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEditingEquip({ ...editingEquip, unavailableSlots: [] })}
                        className="text-[11px] font-medium text-red-600 hover:underline dark:text-red-400"
                      >
                        Clear Blocked Slots
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      aria-label="Maintenance start slot"
                      min={0}
                      max={47}
                      value={equipBlockStart}
                      onChange={(e) =>
                        setEquipBlockStart(Math.max(0, Math.min(47, Number(e.target.value) || 0)))
                      }
                      className="w-16 rounded border border-slate-200 bg-white px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-900"
                    />
                    <span className="text-slate-500">to</span>
                    <input
                      type="number"
                      aria-label="Maintenance end slot"
                      min={1}
                      max={48}
                      value={equipBlockEnd}
                      onChange={(e) =>
                        setEquipBlockEnd(Math.max(1, Math.min(48, Number(e.target.value) || 1)))
                      }
                      className="w-16 rounded border border-slate-200 bg-white px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (equipBlockEnd <= equipBlockStart) return;
                        const nextSet = new Set(editingEquip.unavailableSlots);
                        for (let s = equipBlockStart; s < equipBlockEnd; s++) nextSet.add(s);
                        setEditingEquip({
                          ...editingEquip,
                          unavailableSlots: Array.from(nextSet).sort((a, b) => a - b),
                        });
                      }}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Block Window
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeAllModals}
                    className="rounded border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-cyan-700 px-4 py-1.5 font-medium text-white hover:bg-cyan-600"
                  >
                    Save Equipment
                  </button>
                </div>
              </form>
            )}

            {editingZone && (
              <form onSubmit={handleSaveZone} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Code</span>
                    <input
                      type="text"
                      value={editingZone.code}
                      onChange={(e) => setEditingZone({ ...editingZone, code: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Zone Name</span>
                    <input
                      type="text"
                      value={editingZone.name}
                      onChange={(e) => setEditingZone({ ...editingZone, name: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Exposure</span>
                    <select
                      value={editingZone.exposureLevel}
                      onChange={(e) =>
                        setEditingZone({
                          ...editingZone,
                          exposureLevel: e.target.value as ExposureLevel,
                        })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Exposed">Exposed</option>
                      <option value="Partial Shade">Partial Shade</option>
                      <option value="Sheltered">Sheltered</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Max Occupancy</span>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={editingZone.maxOccupancy}
                      onChange={(e) =>
                        setEditingZone({ ...editingZone, maxOccupancy: Number(e.target.value) || 4 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="flex items-center gap-2 pt-5 font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={editingZone.active}
                      onChange={(e) => setEditingZone({ ...editingZone, active: e.target.checked })}
                    />
                    Zone Active
                  </label>
                </div>

                <label className="block">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Field Notes</span>
                  <input
                    type="text"
                    value={editingZone.notes}
                    onChange={(e) => setEditingZone({ ...editingZone, notes: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeAllModals}
                    className="rounded border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-cyan-700 px-4 py-1.5 font-medium text-white hover:bg-cyan-600"
                  >
                    Save Zone
                  </button>
                </div>
              </form>
            )}

            {editingObs && (
              <form onSubmit={handleSaveObs} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Zone</span>
                    <select
                      value={editingObs.zoneId}
                      onChange={(e) => setEditingObs({ ...editingObs, zoneId: e.target.value })}
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      {projectState.zones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Start Slot (0-47)</span>
                    <input
                      type="number"
                      min={0}
                      max={47}
                      value={editingObs.startSlot}
                      onChange={(e) =>
                        setEditingObs({ ...editingObs, startSlot: Number(e.target.value) || 0 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">End Slot (1-48)</span>
                    <input
                      type="number"
                      min={1}
                      max={48}
                      value={editingObs.endSlot}
                      onChange={(e) =>
                        setEditingObs({ ...editingObs, endSlot: Number(e.target.value) || 1 })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Source</span>
                    <select
                      value={editingObs.source}
                      onChange={(e) =>
                        setEditingObs({ ...editingObs, source: e.target.value as ObservationSource })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="On-Site Measurement">On-Site Measurement</option>
                      <option value="Outdoor Weather Forecast">Outdoor Weather Forecast</option>
                      <option value="Missing">Missing</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Restriction Tier</span>
                    <select
                      value={editingObs.restrictionTier}
                      onChange={(e) =>
                        setEditingObs({
                          ...editingObs,
                          restrictionTier: e.target.value as RestrictionTier,
                        })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Standard">Standard</option>
                      <option value="Elevated">Elevated</option>
                      <option value="Severe">Severe</option>
                      <option value="Suspended">Suspended</option>
                      <option value="Unverified">Unverified</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Index (°C)</span>
                    <input
                      type="number"
                      step={0.5}
                      value={editingObs.thermalIndexC ?? ''}
                      onChange={(e) =>
                        setEditingObs({
                          ...editingObs,
                          thermalIndexC: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Notes</span>
                  <input
                    type="text"
                    value={editingObs.notes}
                    onChange={(e) => setEditingObs({ ...editingObs, notes: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeAllModals}
                    className="rounded border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-cyan-700 px-4 py-1.5 font-medium text-white hover:bg-cyan-600"
                  >
                    Save Observation
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
