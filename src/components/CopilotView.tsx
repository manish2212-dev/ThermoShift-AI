import React, { useState } from 'react';
import { Bot, FileText, Send, ShieldCheck } from 'lucide-react';
import { DependencyGraphAnalysis } from '../domain/dependencyGraph';
import {
  CopilotMessage,
  ProjectState,
  RecoveryStrategyId,
  ScheduleResult,
} from '../domain/types';
import { buildCopilotContext } from '../domain/copilotContext';

interface CopilotViewProps {
  projectState: ProjectState;
  activeStrategyId: RecoveryStrategyId;
  engineOutput: {
    graph: DependencyGraphAnalysis;
    original: ScheduleResult;
    firstFeasible: ScheduleResult;
    strategies: Record<RecoveryStrategyId, ScheduleResult>;
  };
  geminiConfigured: boolean;
  primaryModel?: string;
  secondaryModel?: string;
}

const SUGGESTED_QUESTIONS = [
  'Why were activities deferred or shifted under the active recovery plan?',
  'Compare the four recovery strategies and explain the cost vs. deadline trade-offs.',
  'Analyze the downstream impact of Day 1 thermal restrictions on the asphalt paving chain.',
  'Suggest non-binding operational improvements that do not relax worker protections.',
];

export const CopilotView: React.FC<CopilotViewProps> = ({
  projectState,
  activeStrategyId,
  engineOutput,
  geminiConfigured,
  primaryModel = 'gemini-4-hydrogen',
  secondaryModel = 'gemini-3.1-flash-lite',
}) => {
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const sendRequest = async (promptText: string, mode: 'qa' | 'briefing') => {
    const trimmed = promptText.trim();
    if (mode === 'qa' && !trimmed) return;

    const userMsg: CopilotMessage = {
      id: `USR-${Date.now()}`,
      role: 'user',
      content:
        mode === 'briefing'
          ? `Generate Supervisor Operational Briefing for ${engineOutput.strategies[activeStrategyId].strategyName}`
          : trimmed,
      timestamp: new Date().toISOString(),
      source: 'gemini',
    };

    setMessages((prev) => [...prev, userMsg]);
    if (mode === 'qa') setInput('');
    setLoading(true);
    setNotice(null);

    try {
      const context = buildCopilotContext(
        projectState,
        activeStrategyId,
        engineOutput,
        engineOutput.graph.criticalPathIds
      );

      const res = await fetch('/api/copilot', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
        },
        body: JSON.stringify({
          prompt: trimmed,
          mode,
          context,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Copilot error (${res.status})`);
      }

      if (data.warning) {
        setNotice(data.warning);
      }

      const assistantMsg: CopilotMessage = {
        id: `AST-${Date.now()}`,
        role: 'assistant',
        content: data.content,
        timestamp: new Date().toISOString(),
        source: data.source === 'gemini' ? 'gemini' : 'deterministic-fallback',
        modelName: data.modelName,
        modelTier: data.modelTier,
        latencyMs: data.latencyMs,
        attempts: data.attempts,
        warning: data.warning,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Unable to reach AI Copilot endpoint.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Context & Quick Actions */}
      <div className="space-y-4 lg:col-span-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <Bot className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              ThermoShift Operational Copilot
            </h2>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Grounded strictly in the deterministic Heat Disruption Recovery Engine output, dependency graph, and independent validator audit for{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {engineOutput.strategies[activeStrategyId].strategyName}
            </strong>
            .
          </p>

          <div className="mt-3 flex items-start gap-2 rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
            <span>
              {geminiConfigured
                ? `Server-side Gemini active (${primaryModel} primary → ${secondaryModel} failover → deterministic fallback).`
                : 'Deterministic explanation engine active (Gemini server fallback mode).'}
            </span>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => sendRequest('', 'briefing')}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-700 dark:hover:bg-cyan-600"
          >
            <FileText className="h-3.5 w-3.5" />
            Generate Supervisor Briefing
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Operational Analysis Prompts
          </h3>
          <div className="mt-3 space-y-2">
            {SUGGESTED_QUESTIONS.map((qText) => (
              <button
                key={qText}
                type="button"
                disabled={loading}
                onClick={() => sendRequest(qText, 'qa')}
                className="w-full rounded border border-slate-200 bg-slate-50/70 px-3 py-2 text-left text-xs text-slate-700 transition-colors hover:border-cyan-500 hover:text-slate-900 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:border-cyan-700 dark:hover:text-slate-100"
              >
                {qText}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Conversation Thread */}
      <div className="flex min-h-[520px] flex-col rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Decision &amp; Constraint Explanation Thread
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Responses cite verified schedule outputs only and require supervisor review.
          </div>
        </div>

        {notice && (
          <div className="border-b border-amber-200 bg-amber-50/80 px-5 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            {notice}
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              Select a prompt on the left, generate a supervisor briefing, or ask a question about deferred tasks, critical-path delays, or strategy trade-offs.
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg border p-4 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'ml-8 border-cyan-200 bg-cyan-50/60 text-slate-900 dark:border-cyan-900/50 dark:bg-cyan-950/30 dark:text-slate-100'
                    : 'mr-4 border-slate-200 bg-slate-50/70 text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200'
                }`}
              >
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {msg.role === 'user'
                        ? 'Supervisor'
                        : msg.source === 'gemini'
                        ? `Live Gemini · ${msg.modelName ?? primaryModel}`
                        : 'Deterministic Fallback Engine'}
                    </span>
                    {msg.role === 'assistant' && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                          msg.source === 'gemini'
                            ? msg.modelTier === 'secondary'
                              ? 'bg-cyan-100 text-cyan-900 dark:bg-cyan-950/60 dark:text-cyan-200'
                              : 'bg-teal-100 text-teal-900 dark:bg-teal-950/60 dark:text-teal-200'
                            : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                        }`}
                      >
                        {msg.source === 'gemini'
                          ? msg.modelTier === 'secondary'
                            ? 'Secondary Failover'
                            : 'Primary Live'
                          : 'Fallback Mode'}
                        {typeof msg.latencyMs === 'number' ? ` · ${msg.latencyMs}ms` : ''}
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div className="whitespace-pre-wrap">{msg.content}</div>
              </div>
            ))
          )}
          {loading && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950">
              Analyzing recovery schedule, constraints, and validation report...
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendRequest(input, 'qa');
          }}
          className="flex items-center gap-2 border-t border-slate-200 p-4 dark:border-slate-800"
        >
          <input
            type="text"
            aria-label="Ask ThermoShift Copilot"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about deferred tasks, cost trade-offs, or cascading delays..."
            className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-md bg-cyan-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-cyan-600 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
};
