import React, { useMemo, useState } from 'react';
import { AlertCircle, GitBranch } from 'lucide-react';
import {
  DependencyGraphAnalysis,
  propagateDisruptionDelay,
} from '../domain/dependencyGraph';
import { formatSlotShort } from '../domain/timeUtils';
import { ProjectState } from '../domain/types';

interface DependencyGraphViewProps {
  projectState: ProjectState;
  graph: DependencyGraphAnalysis;
}

export const DependencyGraphView: React.FC<DependencyGraphViewProps> = ({
  projectState,
  graph,
}) => {
  const [selectedTaskId, setSelectedTaskId] = useState<string>(
    projectState.tasks.find((t) => t.id === 'T-10')?.id ?? projectState.tasks[0]?.id ?? ''
  );
  const [hypotheticalDelayHours, setHypotheticalDelayHours] = useState<number>(4);

  const taskMap = useMemo(
    () => new Map(projectState.tasks.map((t) => [t.id, t])),
    [projectState.tasks]
  );

  const propagation = useMemo(() => {
    if (!selectedTaskId || graph.hasCycle) return null;
    return propagateDisruptionDelay(projectState.tasks, selectedTaskId, hypotheticalDelayHours);
  }, [projectState.tasks, selectedTaskId, hypotheticalDelayHours, graph.hasCycle]);

  // Compute topological depth layers for clean left-to-right DAG SVG layout
  const layout = useMemo(() => {
    if (graph.hasCycle) return { positions: {}, width: 900, height: 420 };
    const layerOf = new Map<string, number>();
    for (const id of graph.topologicalOrder) {
      const preds = graph.nodes[id]?.predecessorIds ?? [];
      let maxPredLayer = -1;
      for (const p of preds) {
        maxPredLayer = Math.max(maxPredLayer, layerOf.get(p) ?? 0);
      }
      layerOf.set(id, maxPredLayer + 1);
    }

    const columns = new Map<number, string[]>();
    for (const id of graph.topologicalOrder) {
      const l = layerOf.get(id) ?? 0;
      if (!columns.has(l)) columns.set(l, []);
      columns.get(l)!.push(id);
    }

    const maxCol = Math.max(0, ...Array.from(columns.keys()));
    const maxRows = Math.max(1, ...Array.from(columns.values()).map((arr) => arr.length));
    const colWidth = 172;
    const rowHeight = 84;
    const positions: Record<string, { x: number; y: number }> = {};

    for (const [colIdx, ids] of columns.entries()) {
      const totalH = ids.length * rowHeight;
      const offsetY = (maxRows * rowHeight - totalH) / 2;
      ids.forEach((id, rIdx) => {
        positions[id] = {
          x: 24 + colIdx * colWidth,
          y: 24 + offsetY + rIdx * rowHeight,
        };
      });
    }

    return {
      positions,
      width: Math.max(960, (maxCol + 1) * colWidth + 60),
      height: Math.max(380, maxRows * rowHeight + 48),
    };
  }, [graph]);

  const impactedIds = new Set(propagation?.impactedTasks.map((i) => i.taskId) ?? []);
  const selectedTask = taskMap.get(selectedTaskId);
  const selectedNode = graph.nodes[selectedTaskId];

  if (graph.hasCycle) {
    return (
      <div className="rounded-lg border border-red-300 bg-red-50 p-6 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
        <div className="flex items-center gap-2 text-base font-semibold">
          <AlertCircle className="h-5 w-5" />
          Circular Dependency Detected
        </div>
        <p className="mt-2 text-sm">
          Topological sorting failed because a dependency cycle exists:{' '}
          <span className="font-mono font-semibold">{graph.cycleTaskIds.join(' → ')}</span>. Remove
          one of the cyclic dependencies in Worksite Management to restore scheduling.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Directed Acyclic Dependency Graph &amp; Critical Path
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click any activity node to trace minimum/maximum lag constraints and simulate downstream delay propagation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">Inspect Activity:</span>
            <select
              value={selectedTaskId}
              onChange={(e) => setSelectedTaskId(e.target.value)}
              className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {graph.topologicalOrder.map((id) => {
                const t = taskMap.get(id);
                return (
                  <option key={id} value={id}>
                    {t?.code} · {t?.name}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">Test Delay (+h):</span>
            <input
              type="range"
              min={0}
              max={12}
              value={hypotheticalDelayHours}
              onChange={(e) => setHypotheticalDelayHours(Number(e.target.value))}
              className="w-24 accent-cyan-600"
            />
            <span className="w-8 font-mono font-semibold tabular-nums text-cyan-700 dark:text-cyan-400">
              +{hypotheticalDelayHours}h
            </span>
          </label>
        </div>
      </div>

      {/* Interactive DAG Canvas */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Topological Order: <strong className="text-slate-900 dark:text-slate-100">{graph.topologicalOrder.length}</strong> nodes
          </span>
          <span>·</span>
          <span className="text-cyan-700 dark:text-cyan-400">Critical-Path Node (0 slack)</span>
          <span>·</span>
          <span className="text-amber-700 dark:text-amber-400">Downstream Delay Cascade</span>
          <span>·</span>
          <span>Dashed Edge = Tight Max-Lag Constraint</span>
        </div>

        <svg
          width={layout.width}
          height={layout.height}
          className="block select-none"
          role="img"
          aria-label="Task dependency directed acyclic graph"
        >
          <defs>
            <marker
              id="arrow-default"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 8 3.5, 0 7" fill="#64748b" />
            </marker>
            <marker
              id="arrow-critical"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 8 3.5, 0 7" fill="#0891b2" />
            </marker>
            <marker
              id="arrow-impact"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 8 3.5, 0 7" fill="#d97706" />
            </marker>
          </defs>

          {/* Edges */}
          {projectState.tasks.map((task) =>
            task.dependencies.map((dep) => {
              const from = layout.positions[dep.predecessorId];
              const to = layout.positions[task.id];
              if (!from || !to) return null;
              const x1 = from.x + 136;
              const y1 = from.y + 28;
              const x2 = to.x;
              const y2 = to.y + 28;
              const isImpact = impactedIds.has(dep.predecessorId) && impactedIds.has(task.id);
              const isCritical =
                graph.nodes[dep.predecessorId]?.isCritical && graph.nodes[task.id]?.isCritical;
              const hasMaxLag = dep.maxLagHours !== null;

              const stroke = isImpact ? '#d97706' : isCritical ? '#0891b2' : '#94a3b8';
              const marker = isImpact
                ? 'url(#arrow-impact)'
                : isCritical
                ? 'url(#arrow-critical)'
                : 'url(#arrow-default)';

              return (
                <g key={`${dep.predecessorId}-${task.id}`}>
                  <path
                    d={`M ${x1} ${y1} C ${x1 + 24} ${y1}, ${x2 - 24} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isImpact || isCritical ? 2 : 1.25}
                    strokeDasharray={hasMaxLag ? '4 3' : undefined}
                    markerEnd={marker}
                  />
                  {hasMaxLag && (
                    <text
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2 - 4}
                      textAnchor="middle"
                      fontSize={9}
                      fill="#d97706"
                      className="font-mono"
                    >
                      max {dep.maxLagHours}h
                    </text>
                  )}
                </g>
              );
            })
          )}

          {/* Nodes */}
          {graph.topologicalOrder.map((id) => {
            const pos = layout.positions[id];
            const t = taskMap.get(id);
            const node = graph.nodes[id];
            if (!pos || !t || !node) return null;

            const isSelected = id === selectedTaskId;
            const isImpacted = impactedIds.has(id) && id !== selectedTaskId;
            const strokeColor = isSelected
              ? '#0e7490'
              : isImpacted
              ? '#d97706'
              : node.isCritical
              ? '#0891b2'
              : '#cbd5e1';

            return (
              <g
                key={id}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={() => setSelectedTaskId(id)}
                className="cursor-pointer"
              >
                <rect
                  width={136}
                  height={56}
                  rx={6}
                  fill={isSelected ? '#ecfeff' : isImpacted ? '#fffbeb' : '#ffffff'}
                  stroke={strokeColor}
                  strokeWidth={isSelected ? 2.5 : node.isCritical ? 1.8 : 1}
                  className="dark:fill-slate-950"
                />
                <text
                  x={8}
                  y={18}
                  fontSize={10}
                  fontWeight={600}
                  fill={node.isCritical ? '#0e7490' : '#0f172a'}
                  className="font-mono dark:fill-slate-100"
                >
                  {t.code} · {t.durationHours}h
                </text>
                <text
                  x={8}
                  y={33}
                  fontSize={10}
                  fill="#475569"
                  className="dark:fill-slate-300"
                >
                  {t.name.length > 18 ? `${t.name.slice(0, 17)}…` : t.name}
                </text>
                <text
                  x={8}
                  y={47}
                  fontSize={9}
                  fill="#64748b"
                  className="font-mono dark:fill-slate-400"
                >
                  Slack: {node.slack}h · {t.zoneId}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node & Downstream Propagation Table */}
      {selectedTask && selectedNode && propagation && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <GitBranch className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {selectedTask.code} Dependency Profile
              </h3>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Activity</dt>
                <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                  {selectedTask.name}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Early Start / Finish</dt>
                <dd className="font-mono tabular-nums">
                  {formatSlotShort(selectedNode.earlyStart)} → {formatSlotShort(selectedNode.earlyFinish)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Late Start / Finish</dt>
                <dd className="font-mono tabular-nums">
                  {formatSlotShort(selectedNode.lateStart)} → {formatSlotShort(selectedNode.lateFinish)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Total Slack</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {selectedNode.slack}h {selectedNode.isCritical ? '(Critical Path)' : ''}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Predecessors</dt>
                <dd className="font-mono">
                  {selectedNode.predecessorIds
                    .map((id) => taskMap.get(id)?.code ?? id)
                    .join(', ') || 'None'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500 dark:text-slate-400">Direct Successors</dt>
                <dd className="font-mono">
                  {selectedNode.successorIds
                    .map((id) => taskMap.get(id)?.code ?? id)
                    .join(', ') || 'None'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Downstream Disruption Propagation (+{hypotheticalDelayHours}h on {selectedTask.code})
              </h3>
              <span className="font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">
                Project Finish Impact: +{propagation.projectFinishDeltaHours}h (
                {formatSlotShort(propagation.originalProjectFinish)} →{' '}
                {formatSlotShort(propagation.newProjectFinish)})
              </span>
            </div>

            <div className="mt-3 overflow-x-auto">
              {propagation.impactedTasks.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Increase the test delay slider above 0h to trace downstream propagation.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">Impacted Activity</th>
                      <th className="px-2 py-2 font-medium">Zone · Equip</th>
                      <th className="px-2 py-2 font-mono font-medium">Orig ES</th>
                      <th className="px-2 py-2 font-mono font-medium">Shifted ES</th>
                      <th className="px-2 py-2 text-right font-medium">Cascade</th>
                      <th className="pl-2 py-2 text-right font-medium">Constraint Alert</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {propagation.impactedTasks.map((imp) => (
                      <tr key={imp.taskId}>
                        <td className="py-2 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          <span className="font-mono text-cyan-700 dark:text-cyan-400">
                            {imp.taskCode}
                          </span>{' '}
                          · {imp.taskName}
                        </td>
                        <td className="px-2 py-2 text-slate-600 dark:text-slate-400">
                          {imp.zoneId}
                          {imp.requiredEquipmentTypes.length > 0
                            ? ` · ${imp.requiredEquipmentTypes.join(', ')}`
                            : ''}
                        </td>
                        <td className="px-2 py-2 font-mono tabular-nums">
                          {formatSlotShort(imp.originalEarlyStart)}
                        </td>
                        <td className="px-2 py-2 font-mono tabular-nums">
                          {formatSlotShort(imp.newEarlyStart)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          +{imp.cascadeDelayHours}h
                        </td>
                        <td className="pl-2 py-2 text-right">
                          {imp.breachesDeadline ? (
                            <span className="font-medium text-red-600 dark:text-red-400">
                              Deadline Breach
                            </span>
                          ) : imp.breachesMaxLagWithPredecessor ? (
                            <span className="font-medium text-amber-600 dark:text-amber-400">
                              Max-Lag Risk
                            </span>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">Within Window</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
