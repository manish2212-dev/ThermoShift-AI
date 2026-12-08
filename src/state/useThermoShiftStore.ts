import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createInitialDemoState } from '../domain/demoData';
import { runAllRecoveryComparisons } from '../domain/recoveryEngine';
import {
  ProjectState,
  RecoveryStrategyId,
  SupervisorDecision,
} from '../domain/types';

const LEGACY_LOCAL_CACHE_KEY = 'thermoshift_ai_state_v1';

const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'ThermoShift',
};

export function useThermoShiftStore() {
  const [projectState, setProjectState] = useState<ProjectState>(() => createInitialDemoState());
  const projectStateRef = useRef<ProjectState>(projectState);
  projectStateRef.current = projectState;

  const [decisions, setDecisions] = useState<SupervisorDecision[]>([]);
  const [activeStrategyId, setActiveStrategyId] = useState<RecoveryStrategyId>('balanced');
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [primaryModel, setPrimaryModel] = useState<string>('gemini-4-hydrogen');
  const [secondaryModel, setSecondaryModel] = useState<string>('gemini-3.1-flash-lite');

  useEffect(() => {
    try {
      // Scrub legacy localStorage workforce cache if present
      localStorage.removeItem(LEGACY_LOCAL_CACHE_KEY);
    } catch {
      // Ignore storage access restrictions
    }

    let active = true;
    async function load() {
      try {
        setLoading(true);
        const res = await fetch('/api/state', { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        const data = await res.json();
        if (!active) return;
        if (data.projectState) {
          projectStateRef.current = data.projectState;
          setProjectState(data.projectState);
        }
        if (Array.isArray(data.decisions)) {
          setDecisions(data.decisions);
        }
        setGeminiConfigured(Boolean(data.geminiConfigured));
        if (typeof data.primaryModel === 'string') setPrimaryModel(data.primaryModel);
        if (typeof data.secondaryModel === 'string') setSecondaryModel(data.secondaryModel);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? `Session workspace initialized in memory (${err.message}).`
            : 'Unable to reach workspace server; running in memory for this tab.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const updateProjectState = useCallback(async (updater: (prev: ProjectState) => ProjectState) => {
    const nextState = updater(projectStateRef.current);
    projectStateRef.current = nextState;
    setProjectState(nextState);

    try {
      setSaving(true);
      const res = await fetch('/api/state', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: API_HEADERS,
        body: JSON.stringify({ projectState: nextState }),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Workspace updated in memory; server sync failed (${err.message}).`
          : 'Workspace updated in memory; server sync unavailable.'
      );
    } finally {
      setSaving(false);
    }
  }, []);

  const resetDemo = useCallback(async () => {
    try {
      setSaving(true);
      const res = await fetch('/api/reset-demo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'ThermoShift' },
      });
      if (!res.ok) throw new Error(`Reset failed (${res.status})`);
      const data = await res.json();
      projectStateRef.current = data.projectState;
      setProjectState(data.projectState);
      setDecisions(data.decisions ?? []);
      setError(null);
    } catch {
      const fresh = createInitialDemoState();
      projectStateRef.current = fresh;
      setProjectState(fresh);
      setDecisions([]);
    } finally {
      setSaving(false);
    }
  }, []);

  const recordDecision = useCallback(
    async (payload: Omit<SupervisorDecision, 'id' | 'timestamp'>) => {
      const res = await fetch('/api/decisions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: API_HEADERS,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Decision save failed (${res.status})`);
      }
      const data = await res.json();
      setDecisions(data.decisions ?? []);
      return data.decision as SupervisorDecision;
    },
    []
  );

  const engineOutput = useMemo(
    () => runAllRecoveryComparisons(projectState),
    [projectState]
  );

  const activeSchedule = engineOutput.strategies[activeStrategyId];

  return {
    projectState,
    decisions,
    activeStrategyId,
    setActiveStrategyId,
    engineOutput,
    activeSchedule,
    loading,
    saving,
    error,
    geminiConfigured,
    primaryModel,
    secondaryModel,
    updateProjectState,
    resetDemo,
    recordDecision,
  };
}
