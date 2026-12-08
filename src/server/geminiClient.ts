import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  buildDeterministicCopilotResponse,
  type CopilotContextPayload,
} from '../domain/copilotContext.ts';

export const DEFAULT_PRIMARY_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_SECONDARY_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_TIMEOUT_MS = 7000;
export const DEFAULT_MAX_RETRIES = 1;

const MODEL_ID_RE = /^[a-z0-9][a-z0-9.\-]{2,64}$/i;

export interface GeminiReliabilityConfig {
  primaryModel: string;
  secondaryModel: string;
  timeoutMs: number;
  maxRetries: number;
  baseBackoffMs: number;
}

export interface GeminiAttemptTrace {
  modelName: string;
  tier: 'primary' | 'secondary';
  attempt: number;
  durationMs: number;
  ok: boolean;
  reason?: string;
}

export interface CopilotExecutionResult {
  source: 'gemini' | 'deterministic-fallback';
  modelTier: 'primary' | 'secondary' | 'fallback';
  modelName?: string;
  content: string;
  latencyMs: number;
  attempts: number;
  warning?: string;
}

export type GenerateTextFn = (params: {
  model: string;
  systemInstruction: string;
  userMessage: string;
  signal: AbortSignal;
}) => Promise<string>;

export function resolveGeminiConfig(
  env: Record<string, string | undefined> = process.env
): GeminiReliabilityConfig {
  const primary =
    env.GEMINI_PRIMARY_MODEL && MODEL_ID_RE.test(env.GEMINI_PRIMARY_MODEL.trim())
      ? env.GEMINI_PRIMARY_MODEL.trim()
      : DEFAULT_PRIMARY_MODEL;
  const secondary =
    env.GEMINI_SECONDARY_MODEL && MODEL_ID_RE.test(env.GEMINI_SECONDARY_MODEL.trim())
      ? env.GEMINI_SECONDARY_MODEL.trim()
      : DEFAULT_SECONDARY_MODEL;
  const parsedTimeout = Number.parseInt(env.GEMINI_TIMEOUT_MS ?? '', 10);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 500 && parsedTimeout <= 30000
      ? parsedTimeout
      : DEFAULT_TIMEOUT_MS;
  const parsedRetries = Number.parseInt(env.GEMINI_MAX_RETRIES ?? '', 10);
  const maxRetries =
    Number.isFinite(parsedRetries) && parsedRetries >= 0 && parsedRetries <= 4
      ? parsedRetries
      : DEFAULT_MAX_RETRIES;

  return {
    primaryModel: primary,
    secondaryModel: secondary,
    timeoutMs,
    maxRetries,
    baseBackoffMs: 350,
  };
}

export function sanitizeUpstreamWarning(err: unknown, contextLabel = 'Gemini API'): string {
  const raw = err instanceof Error ? err.message : String(err || 'Upstream request failed');
  const cleaned = raw
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150);
  return `${contextLabel} unavailable (${cleaned}); displaying deterministic engine explanation.`;
}

function isRetriableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  // Never retry credential / permission / invalid model or bad argument errors
  if (
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('400') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('404') ||
    msg.includes('not_found')
  ) {
    return false;
  }
  return (
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('500') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

function isUnsupportedModelError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return msg.includes('404') || msg.includes('not_found');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createDefaultGeminiGenerator(apiKey: string): GenerateTextFn {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  return async ({ model, systemInstruction, userMessage, signal }) => {
    const config: Record<string, unknown> = {
      systemInstruction,
      abortSignal: signal,
    };
    if (model.startsWith('gemini-4-')) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    const response = await ai.models.generateContent({
      model,
      contents: userMessage,
      config,
    });
    return (response.text ?? '').trim();
  };
}

async function callWithTimeout(
  fn: GenerateTextFn,
  params: { model: string; systemInstruction: string; userMessage: string },
  timeoutMs: number
): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const text = await Promise.race([
      fn({ ...params, signal: controller.signal }),
      timeoutPromise,
    ]);
    return text;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function generateGroundedCopilotReply(options: {
  prompt: string;
  mode: 'qa' | 'briefing';
  context: CopilotContextPayload;
  apiKey?: string;
  config?: GeminiReliabilityConfig;
  generator?: GenerateTextFn;
}): Promise<CopilotExecutionResult> {
  const startedAt = performance.now();
  const cfg = options.config ?? resolveGeminiConfig();
  const fallbackText = buildDeterministicCopilotResponse(
    options.prompt,
    options.mode,
    options.context
  );

  if (!options.apiKey && !options.generator) {
    return {
      source: 'deterministic-fallback',
      modelTier: 'fallback',
      content: fallbackText,
      latencyMs: Math.round(performance.now() - startedAt),
      attempts: 0,
      warning:
        'GEMINI_API_KEY is not configured in server secrets; displaying deterministic algorithmic briefing.',
    };
  }

  const compactContext = {
    projectName: options.context.projectName,
    projectCode: options.context.projectCode,
    activeStrategyName: options.context.activeStrategy.strategyName,
    activeStrategyMetrics: options.context.activeStrategy.metrics,
    comparisons: options.context.comparisons,
    criticalPathTaskCodes: options.context.criticalPathTaskCodes,
    activeRestrictionsSummary: options.context.activeRestrictionsSummary,
    deferredDetails: options.context.deferredDetails,
    rescheduledDetails: options.context.rescheduledDetails,
    validationSummary: options.context.validationSummary,
  };

  const systemInstruction = [
    'You are the ThermoShift AI Operational Copilot for construction project managers and worksite supervisors.',
    'STRICT RULES:',
    '1. Base every claim exclusively on the supplied JSON operational context (computed by the deterministic Heat Disruption Recovery Engine and independent Validator).',
    '2. NEVER invent tasks, schedules, timestamps, dollar costs, crew names, execution times, or percentages that are not in the JSON context.',
    '3. NEVER relax mandatory heat restrictions or recovery breaks, and NEVER claim that constraint validation constitutes occupational safety certification.',
    '4. Always note that final operational release requires qualified human supervisor oversight.',
    '5. Use clear, concise, industrial prose (under 260 words for Q&A, structured executive sections for supervisor briefings).',
  ].join('\n');

  const userMessage =
    options.mode === 'briefing'
      ? `Generate a formal Supervisor Operational Briefing for ${options.context.activeStrategy.strategyName} using strictly this verified engine output:\n${JSON.stringify(compactContext)}`
      : `Supervisor Question: ${options.prompt}\n\nVerified Engine & Validation Context:\n${JSON.stringify(compactContext)}`;

  const generator = options.generator ?? createDefaultGeminiGenerator(options.apiKey!);

  const modelChain: Array<{ tier: 'primary' | 'secondary'; model: string }> = [
    { tier: 'primary', model: cfg.primaryModel },
  ];
  if (cfg.secondaryModel && cfg.secondaryModel !== cfg.primaryModel) {
    modelChain.push({ tier: 'secondary', model: cfg.secondaryModel });
  }

  let totalAttempts = 0;
  let lastError: unknown = null;

  for (const target of modelChain) {
    for (let retry = 0; retry <= cfg.maxRetries; retry++) {
      totalAttempts += 1;
      try {
        const text = await callWithTimeout(
          generator,
          { model: target.model, systemInstruction, userMessage },
          cfg.timeoutMs
        );
        if (text && text.trim().length > 0) {
          return {
            source: 'gemini',
            modelTier: target.tier,
            modelName: target.model,
            content: text.trim(),
            latencyMs: Math.round(performance.now() - startedAt),
            attempts: totalAttempts,
            warning:
              target.tier === 'secondary'
                ? `Primary model (${cfg.primaryModel}) unavailable; served by secondary model (${target.model}).`
                : undefined,
          };
        }
        lastError = new Error(`Empty response from ${target.model}`);
      } catch (err) {
        lastError = err;
        // If auth fails completely, stop trying further models
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        if (msg.includes('api_key_invalid') || msg.includes('permission_denied') || msg.includes('403')) {
          return {
            source: 'deterministic-fallback',
            modelTier: 'fallback',
            content: fallbackText,
            latencyMs: Math.round(performance.now() - startedAt),
            attempts: totalAttempts,
            warning: sanitizeUpstreamWarning(err),
          };
        }
        // Fail straight over to secondary on 404/non-retriable or final retry
        if (isUnsupportedModelError(err) || !isRetriableError(err) || retry === cfg.maxRetries) {
          break;
        }
        const jitter = Math.floor(Math.random() * 120);
        const delayMs = cfg.baseBackoffMs * Math.pow(2, retry) + jitter;
        await sleep(delayMs);
      }
    }
  }

  return {
    source: 'deterministic-fallback',
    modelTier: 'fallback',
    content: fallbackText,
    latencyMs: Math.round(performance.now() - startedAt),
    attempts: totalAttempts,
    warning: sanitizeUpstreamWarning(lastError ?? new Error('All configured Gemini models unavailable')),
  };
}
