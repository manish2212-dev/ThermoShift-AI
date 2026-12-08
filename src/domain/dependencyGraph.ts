import type { ConstructionTask } from './types.ts';

export interface DependencyNodeAnalysis {
  taskId: string;
  earlyStart: number;
  earlyFinish: number;
  lateStart: number;
  lateFinish: number;
  slack: number;
  isCritical: boolean;
  predecessorIds: string[];
  successorIds: string[];
  tightLagSuccessors: string[];
}

export interface DependencyGraphAnalysis {
  hasCycle: boolean;
  cycleTaskIds: string[];
  topologicalOrder: string[];
  nodes: Record<string, DependencyNodeAnalysis>;
  criticalPathIds: string[];
  projectEarlyFinish: number;
}

export interface PropagatedImpact {
  taskId: string;
  taskCode: string;
  taskName: string;
  zoneId: string;
  requiredEquipmentTypes: string[];
  originalEarlyStart: number;
  newEarlyStart: number;
  originalEarlyFinish: number;
  newEarlyFinish: number;
  cascadeDelayHours: number;
  breachesDeadline: boolean;
  breachesMaxLagWithPredecessor: boolean;
  depth: number;
}

export interface DelayPropagationResult {
  sourceTaskId: string;
  delayHours: number;
  originalProjectFinish: number;
  newProjectFinish: number;
  projectFinishDeltaHours: number;
  impactedTasks: PropagatedImpact[];
}

export function analyzeDependencyGraph(
  tasks: ConstructionTask[]
): DependencyGraphAnalysis {
  const taskMap = new Map<string, ConstructionTask>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
  }

  const inDegree = new Map<string, number>();
  const successors = new Map<string, string[]>();
  const predecessors = new Map<string, string[]>();

  for (const t of tasks) {
    inDegree.set(t.id, 0);
    successors.set(t.id, []);
    predecessors.set(t.id, []);
  }

  for (const t of tasks) {
    for (const dep of t.dependencies) {
      if (!taskMap.has(dep.predecessorId)) continue;
      inDegree.set(t.id, (inDegree.get(t.id) ?? 0) + 1);
      successors.get(dep.predecessorId)!.push(t.id);
      predecessors.get(t.id)!.push(dep.predecessorId);
    }
  }

  // Kahn's topological sort
  const queue: string[] = [];
  for (const t of tasks) {
    if ((inDegree.get(t.id) ?? 0) === 0) {
      queue.push(t.id);
    }
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    topologicalOrder.push(current);
    for (const succ of successors.get(current) ?? []) {
      const nextDeg = (inDegree.get(succ) ?? 0) - 1;
      inDegree.set(succ, nextDeg);
      if (nextDeg === 0) {
        queue.push(succ);
      }
    }
  }

  if (topologicalOrder.length < tasks.length) {
    // Detect exact cycle path via DFS
    const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
    const stack: string[] = [];
    let cycle: string[] = [];

    const dfs = (id: string): boolean => {
      state.set(id, 1);
      stack.push(id);
      for (const succ of successors.get(id) ?? []) {
        const s = state.get(succ) ?? 0;
        if (s === 1) {
          const idx = stack.indexOf(succ);
          cycle = stack.slice(idx);
          cycle.push(succ);
          return true;
        }
        if (s === 0 && dfs(succ)) {
          return true;
        }
      }
      stack.pop();
      state.set(id, 2);
      return false;
    };

    for (const t of tasks) {
      if ((state.get(t.id) ?? 0) === 0) {
        if (dfs(t.id)) break;
      }
    }

    return {
      hasCycle: true,
      cycleTaskIds: cycle,
      topologicalOrder: [],
      nodes: {},
      criticalPathIds: [],
      projectEarlyFinish: 0,
    };
  }

  // Forward pass
  const earlyStart = new Map<string, number>();
  const earlyFinish = new Map<string, number>();

  for (const id of topologicalOrder) {
    const t = taskMap.get(id)!;
    let es = t.status === 'Completed' ? t.baselineStartSlot : t.earliestStartSlot;
    for (const dep of t.dependencies) {
      if (!taskMap.has(dep.predecessorId)) continue;
      const predEF = earlyFinish.get(dep.predecessorId) ?? 0;
      es = Math.max(es, predEF + dep.minLagHours);
    }
    const ef = es + t.durationHours;
    earlyStart.set(id, es);
    earlyFinish.set(id, ef);
  }

  let projectEarlyFinish = 0;
  for (const ef of earlyFinish.values()) {
    if (ef > projectEarlyFinish) projectEarlyFinish = ef;
  }

  // Backward pass
  const lateStart = new Map<string, number>();
  const lateFinish = new Map<string, number>();

  for (let i = topologicalOrder.length - 1; i >= 0; i--) {
    const id = topologicalOrder[i];
    const t = taskMap.get(id)!;
    let lf = Math.min(t.deadlineSlot, projectEarlyFinish);
    for (const succId of successors.get(id) ?? []) {
      const succTask = taskMap.get(succId)!;
      const dep = succTask.dependencies.find((d) => d.predecessorId === id);
      const minLag = dep ? dep.minLagHours : 0;
      const succLS = lateStart.get(succId) ?? projectEarlyFinish;
      lf = Math.min(lf, succLS - minLag);
    }
    const ls = lf - t.durationHours;
    lateFinish.set(id, lf);
    lateStart.set(id, ls);
  }

  const nodes: Record<string, DependencyNodeAnalysis> = {};
  const criticalPathIds: string[] = [];

  // Compute minimum slack across active tasks to identify true bottleneck chain
  let minSlack = Infinity;
  for (const id of topologicalOrder) {
    const t = taskMap.get(id)!;
    if (t.status === 'Completed') continue;
    const slack = (lateStart.get(id) ?? 0) - (earlyStart.get(id) ?? 0);
    if (slack < minSlack) minSlack = slack;
  }

  for (const id of topologicalOrder) {
    const t = taskMap.get(id)!;
    const es = earlyStart.get(id) ?? 0;
    const ef = earlyFinish.get(id) ?? 0;
    const ls = lateStart.get(id) ?? 0;
    const lf = lateFinish.get(id) ?? 0;
    const slack = ls - es;
    const isCritical = t.status !== 'Completed' && slack <= Math.max(0, minSlack);
    if (isCritical) {
      criticalPathIds.push(id);
    }

    const tightLagSuccessors = (successors.get(id) ?? []).filter((succId) => {
      const succ = taskMap.get(succId);
      const dep = succ?.dependencies.find((d) => d.predecessorId === id);
      return dep !== undefined && dep.maxLagHours !== null;
    });

    nodes[id] = {
      taskId: id,
      earlyStart: es,
      earlyFinish: ef,
      lateStart: ls,
      lateFinish: lf,
      slack,
      isCritical,
      predecessorIds: predecessors.get(id) ?? [],
      successorIds: successors.get(id) ?? [],
      tightLagSuccessors,
    };
  }

  return {
    hasCycle: false,
    cycleTaskIds: [],
    topologicalOrder,
    nodes,
    criticalPathIds,
    projectEarlyFinish,
  };
}

export function propagateDisruptionDelay(
  tasks: ConstructionTask[],
  sourceTaskId: string,
  delayHours: number
): DelayPropagationResult {
  const base = analyzeDependencyGraph(tasks);
  if (base.hasCycle || !base.nodes[sourceTaskId]) {
    return {
      sourceTaskId,
      delayHours,
      originalProjectFinish: base.projectEarlyFinish,
      newProjectFinish: base.projectEarlyFinish,
      projectFinishDeltaHours: 0,
      impactedTasks: [],
    };
  }

  const perturbedTasks = tasks.map((t) => {
    if (t.id !== sourceTaskId) return t;
    const shiftedStart = Math.max(
      t.earliestStartSlot,
      base.nodes[sourceTaskId].earlyStart + Math.max(0, delayHours)
    );
    return {
      ...t,
      earliestStartSlot: shiftedStart,
      baselineStartSlot: t.status === 'Completed' ? shiftedStart : t.baselineStartSlot,
    };
  });

  const perturbed = analyzeDependencyGraph(perturbedTasks);

  // BFS depth from sourceTaskId to track direct vs downstream cascade
  const depthMap = new Map<string, number>([[sourceTaskId, 0]]);
  const queue = [sourceTaskId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currDepth = depthMap.get(curr) ?? 0;
    for (const succ of base.nodes[curr]?.successorIds ?? []) {
      if (!depthMap.has(succ)) {
        depthMap.set(succ, currDepth + 1);
        queue.push(succ);
      }
    }
  }

  const impactedTasks: PropagatedImpact[] = [];
  for (const id of perturbed.topologicalOrder) {
    const depth = depthMap.get(id);
    if (depth === undefined) continue;
    const task = tasks.find((t) => t.id === id)!;
    const origNode = base.nodes[id];
    const newNode = perturbed.nodes[id];
    const cascadeDelayHours = newNode.earlyStart - origNode.earlyStart;

    let breachesMaxLag = false;
    for (const dep of task.dependencies) {
      if (dep.maxLagHours !== null) {
        const predNewEF = perturbed.nodes[dep.predecessorId]?.earlyFinish ?? 0;
        if (newNode.earlyStart - predNewEF > dep.maxLagHours) {
          breachesMaxLag = true;
        }
      }
    }

    if (cascadeDelayHours > 0 || id === sourceTaskId) {
      impactedTasks.push({
        taskId: id,
        taskCode: task.code,
        taskName: task.name,
        zoneId: task.zoneId,
        requiredEquipmentTypes: task.requiredEquipmentTypes,
        originalEarlyStart: origNode.earlyStart,
        newEarlyStart: newNode.earlyStart,
        originalEarlyFinish: origNode.earlyFinish,
        newEarlyFinish: newNode.earlyFinish,
        cascadeDelayHours,
        breachesDeadline: newNode.earlyFinish > task.deadlineSlot,
        breachesMaxLagWithPredecessor: breachesMaxLag,
        depth,
      });
    }
  }

  return {
    sourceTaskId,
    delayHours,
    originalProjectFinish: base.projectEarlyFinish,
    newProjectFinish: perturbed.projectEarlyFinish,
    projectFinishDeltaHours: perturbed.projectEarlyFinish - base.projectEarlyFinish,
    impactedTasks,
  };
}
