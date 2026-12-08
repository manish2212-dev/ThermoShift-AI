import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  FileBarChart,
  FlaskConical,
  GitBranch,
  LayoutDashboard,
  Menu,
  Moon,
  RotateCcw,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { CommandCenterView } from './components/CommandCenterView';
import { CopilotView } from './components/CopilotView';
import { DependencyGraphView } from './components/DependencyGraphView';
import { RecoveryAnalyticsView } from './components/RecoveryAnalyticsView';
import { ReportsView } from './components/ReportsView';
import { ScenarioSimulatorView } from './components/ScenarioSimulatorView';
import { WorksiteManagementView } from './components/WorksiteManagementView';
import { useThermoShiftStore } from './state/useThermoShiftStore';

type NavTab =
  | 'dashboard'
  | 'worksite'
  | 'dependencies'
  | 'analytics'
  | 'simulator'
  | 'copilot'
  | 'reports';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Command Center', icon: LayoutDashboard },
  { id: 'worksite', label: 'Worksite Management', icon: Wrench },
  { id: 'dependencies', label: 'Dependency Intelligence', icon: GitBranch },
  { id: 'analytics', label: 'Recovery & Gantt', icon: Activity },
  { id: 'simulator', label: 'Scenario Simulator', icon: FlaskConical },
  { id: 'copilot', label: 'Gemini AI Copilot', icon: Bot },
  { id: 'reports', label: 'Reports & Decisions', icon: FileBarChart },
];

export default function App() {
  const {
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
  } = useThermoShiftStore();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('thermoshift_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('thermoshift_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab)!;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-900 text-slate-100 dark:border-slate-800 lg:flex">
        <div className="border-b border-slate-800 px-5 py-5">
          <div className="font-display text-lg font-bold tracking-tight text-white">
            ThermoShift AI
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Protect Workers. Recover Operations. Build Resilience.
          </p>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-cyan-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 text-[11px] text-slate-400">
          <div className="font-medium text-slate-200">{projectState.projectCode}</div>
          <div className="mt-0.5 truncate">{projectState.projectName}</div>
          <div className="mt-2 font-mono tabular-nums text-slate-400">
            {projectState.workers.length} workers · {projectState.zones.length} zones ·{' '}
            {projectState.tasks.length} tasks
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col bg-slate-900 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <span className="font-display text-base font-bold text-white">ThermoShift AI</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-xs font-medium ${
                      isActive
                        ? 'bg-cyan-700 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span className="hidden text-slate-400 sm:inline">{projectState.projectCode}</span>
              <span className="hidden text-slate-300 dark:text-slate-700 sm:inline">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-xs text-slate-500 dark:text-slate-400 md:inline">
              Plan: <strong className="text-slate-800 dark:text-slate-200">{activeSchedule.strategyName}</strong>
            </span>
            <button
              type="button"
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={() => setDarkMode((d) => !d)}
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={resetDemo}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo
            </button>
          </div>
        </header>

        {error && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            {error}
          </div>
        )}

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
          {loading ? (
            <div className="space-y-4">
              <div className="h-16 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-28 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800"
                  />
                ))}
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <CommandCenterView
                  projectState={projectState}
                  activeStrategyId={activeStrategyId}
                  onSelectStrategy={setActiveStrategyId}
                  engineOutput={engineOutput}
                  onNavigate={(tab) => setActiveTab(tab)}
                />
              )}
              {activeTab === 'worksite' && (
                <WorksiteManagementView
                  projectState={projectState}
                  onUpdateState={updateProjectState}
                />
              )}
              {activeTab === 'dependencies' && (
                <DependencyGraphView
                  projectState={projectState}
                  graph={engineOutput.graph}
                />
              )}
              {activeTab === 'analytics' && (
                <RecoveryAnalyticsView
                  projectState={projectState}
                  activeStrategyId={activeStrategyId}
                  onSelectStrategy={setActiveStrategyId}
                  engineOutput={engineOutput}
                />
              )}
              {activeTab === 'simulator' && (
                <ScenarioSimulatorView
                  projectState={projectState}
                  activeStrategyId={activeStrategyId}
                />
              )}
              {activeTab === 'copilot' && (
                <CopilotView
                  projectState={projectState}
                  activeStrategyId={activeStrategyId}
                  engineOutput={engineOutput}
                  geminiConfigured={geminiConfigured}
                  primaryModel={primaryModel}
                  secondaryModel={secondaryModel}
                />
              )}
              {activeTab === 'reports' && (
                <ReportsView
                  projectState={projectState}
                  activeStrategyId={activeStrategyId}
                  engineOutput={engineOutput}
                  decisions={decisions}
                  onRecordDecision={recordDecision}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
