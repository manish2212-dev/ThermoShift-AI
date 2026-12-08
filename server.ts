import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildDeterministicCopilotResponse,
  type CopilotContextPayload,
} from './src/domain/copilotContext.ts';
import type {
  ProjectState,
  RestrictionTier,
  SupervisorDecision,
} from './src/domain/types.ts';
import {
  generateGroundedCopilotReply,
  resolveGeminiConfig,
  type GenerateTextFn,
} from './src/server/geminiClient.ts';
import { createRateLimitMiddleware } from './src/server/rateLimiter.ts';
import {
  MemoryWorkspaceStore,
  parseCookies,
  SessionTokenSigner,
  type WorkspaceStore,
} from './src/server/workspaceStore.ts';

dotenv.config();

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const SESSION_COOKIE_NAME = 'ts_workspace_sid';
const BOOT_STARTED_AT = Date.now();

const VALID_EQUIP_STATUS = new Set(['Available', 'Maintenance', 'Breakdown']);
const VALID_OBS_SOURCE = new Set(['On-Site Measurement', 'Outdoor Weather Forecast', 'Missing']);
const VALID_TIERS: RestrictionTier[] = ['Standard', 'Elevated', 'Severe', 'Suspended', 'Unverified'];
const VALID_STRATEGY_IDS = new Set([
  'original',
  'first-feasible',
  'deadline',
  'cost',
  'stability',
  'balanced',
]);
const VALID_DECISION_STATUS = new Set([
  'Approved for Field Execution',
  'Approved with Field Conditions',
  'Deferred / Escalated',
  'Rejected',
]);

function isFiniteInt(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

function isFiniteNumber(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
}

function isNonEmptyString(v: unknown, maxLen = 200): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= maxLen;
}

export function isValidProjectState(candidate: unknown): candidate is ProjectState {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const s = candidate as Record<string, unknown>;

  if (
    !isNonEmptyString(s.projectName, 160) ||
    !isNonEmptyString(s.projectCode, 40) ||
    !isFiniteInt(s.horizonDays, 1, 7) ||
    !isFiniteInt(s.totalSlots, 24, 168) ||
    !Array.isArray(s.zones) ||
    !Array.isArray(s.workers) ||
    !Array.isArray(s.equipment) ||
    !Array.isArray(s.tasks) ||
    !Array.isArray(s.observations) ||
    !s.policy ||
    typeof s.policy !== 'object' ||
    Array.isArray(s.policy)
  ) {
    return false;
  }

  const totalSlots = s.totalSlots as number;

  if (
    s.zones.length > 100 ||
    s.workers.length > 200 ||
    s.equipment.length > 100 ||
    s.tasks.length > 250 ||
    s.observations.length > 500
  ) {
    return false;
  }

  for (const z of s.zones) {
    if (!z || typeof z !== 'object') return false;
    const zo = z as Record<string, unknown>;
    if (
      !isNonEmptyString(zo.id, 60) ||
      !isNonEmptyString(zo.code, 40) ||
      !isNonEmptyString(zo.name, 160) ||
      !isFiniteInt(zo.maxOccupancy, 1, 100) ||
      typeof zo.active !== 'boolean'
    ) {
      return false;
    }
  }

  for (const w of s.workers) {
    if (!w || typeof w !== 'object') return false;
    const wo = w as Record<string, unknown>;
    if (
      !isNonEmptyString(wo.id, 60) ||
      !isNonEmptyString(wo.code, 40) ||
      !isNonEmptyString(wo.roleTitle, 160) ||
      !Array.isArray(wo.qualifications) ||
      !isFiniteNumber(wo.hourlyRate, 1, 1000) ||
      !isFiniteInt(wo.maxDailyHours, 1, 24) ||
      !Array.isArray(wo.availableSlots) ||
      !wo.availableSlots.every((slot) => isFiniteInt(slot, 0, totalSlots - 1))
    ) {
      return false;
    }
  }

  for (const eq of s.equipment) {
    if (!eq || typeof eq !== 'object') return false;
    const eo = eq as Record<string, unknown>;
    if (
      !isNonEmptyString(eo.id, 60) ||
      !isNonEmptyString(eo.code, 40) ||
      !isNonEmptyString(eo.name, 160) ||
      !isNonEmptyString(eo.type, 80) ||
      !isFiniteNumber(eo.hourlyCost, 0, 10000) ||
      typeof eo.operationalStatus !== 'string' ||
      !VALID_EQUIP_STATUS.has(eo.operationalStatus) ||
      !Array.isArray(eo.unavailableSlots) ||
      !eo.unavailableSlots.every((slot) => isFiniteInt(slot, 0, totalSlots - 1))
    ) {
      return false;
    }
  }

  for (const t of s.tasks) {
    if (!t || typeof t !== 'object') return false;
    const to = t as Record<string, unknown>;
    if (
      !isNonEmptyString(to.id, 60) ||
      !isNonEmptyString(to.code, 40) ||
      !isNonEmptyString(to.name, 160) ||
      !isNonEmptyString(to.zoneId, 60) ||
      !isFiniteInt(to.durationHours, 1, 24) ||
      !isFiniteInt(to.requiredCrewSize, 1, 30) ||
      !Array.isArray(to.requiredQualifications) ||
      !Array.isArray(to.requiredEquipmentTypes) ||
      !Array.isArray(to.dependencies) ||
      !isFiniteInt(to.earliestStartSlot, 0, totalSlots - 1) ||
      !isFiniteInt(to.deadlineSlot, 1, totalSlots) ||
      typeof to.interruptible !== 'boolean'
    ) {
      return false;
    }
    for (const dep of to.dependencies) {
      if (!dep || typeof dep !== 'object') return false;
      const d = dep as Record<string, unknown>;
      if (
        !isNonEmptyString(d.predecessorId, 60) ||
        !isFiniteInt(d.minLagHours, 0, 48) ||
        (d.maxLagHours !== null && !isFiniteInt(d.maxLagHours, 0, 48))
      ) {
        return false;
      }
    }
  }

  for (const obs of s.observations) {
    if (!obs || typeof obs !== 'object') return false;
    const oo = obs as Record<string, unknown>;
    if (
      !isNonEmptyString(oo.id, 60) ||
      !isNonEmptyString(oo.zoneId, 60) ||
      !isFiniteInt(oo.startSlot, 0, totalSlots - 1) ||
      !isFiniteInt(oo.endSlot, 1, totalSlots) ||
      oo.startSlot >= oo.endSlot ||
      typeof oo.source !== 'string' ||
      !VALID_OBS_SOURCE.has(oo.source) ||
      typeof oo.restrictionTier !== 'string' ||
      !VALID_TIERS.includes(oo.restrictionTier as RestrictionTier)
    ) {
      return false;
    }
  }

  const pol = s.policy as Record<string, unknown>;
  if (
    !isNonEmptyString(pol.policyName, 160) ||
    !isFiniteInt(pol.allowedWorkWindowStartHour, 0, 22) ||
    !isFiniteInt(pol.allowedWorkWindowEndHour, 1, 24) ||
    pol.allowedWorkWindowStartHour >= pol.allowedWorkWindowEndHour ||
    !isFiniteNumber(pol.offPeakCostMultiplier, 0.5, 5) ||
    !pol.tierRules ||
    typeof pol.tierRules !== 'object'
  ) {
    return false;
  }

  const rules = pol.tierRules as Record<string, unknown>;
  for (const tier of VALID_TIERS) {
    const r = rules[tier];
    if (!r || typeof r !== 'object') return false;
    const ro = r as Record<string, unknown>;
    if (
      !Array.isArray(ro.allowedWorkloads) ||
      !isFiniteInt(ro.maxContinuousWorkHours, 0, 24) ||
      !isFiniteInt(ro.mandatoryRestHours, 0, 24) ||
      !isFiniteNumber(ro.occupancyMultiplier, 0, 1)
    ) {
      return false;
    }
  }

  return true;
}

export function isValidCopilotContext(candidate: unknown): candidate is CopilotContextPayload {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const c = candidate as Record<string, unknown>;
  if (
    typeof c.projectName !== 'string' ||
    typeof c.projectCode !== 'string' ||
    !c.activeStrategy ||
    typeof c.activeStrategy !== 'object' ||
    !c.validationSummary ||
    typeof c.validationSummary !== 'object' ||
    !Array.isArray(c.comparisons) ||
    !Array.isArray(c.criticalPathTaskCodes) ||
    !Array.isArray(c.activeRestrictionsSummary) ||
    !Array.isArray(c.deferredDetails) ||
    !Array.isArray(c.rescheduledDetails)
  ) {
    return false;
  }

  const as = c.activeStrategy as Record<string, unknown>;
  if (
    typeof as.strategyName !== 'string' ||
    !as.metrics ||
    typeof as.metrics !== 'object' ||
    !Array.isArray(as.assignments) ||
    !Array.isArray(as.deferred)
  ) {
    return false;
  }

  const m = as.metrics as Record<string, unknown>;
  return (
    typeof m.completedTasks === 'number' &&
    typeof m.scheduledTasks === 'number' &&
    typeof m.deferredTasks === 'number' &&
    typeof m.projectedCompletionSlot === 'number' &&
    typeof m.baselineCompletionSlot === 'number' &&
    typeof m.criticalPathDelayHours === 'number' &&
    typeof m.totalDelayHours === 'number' &&
    typeof m.estimatedTotalCost === 'number' &&
    typeof m.baselineEstimatedCost === 'number' &&
    typeof m.laborUtilizationPct === 'number' &&
    typeof m.equipmentUtilizationPct === 'number'
  );
}

function isSameOriginMutation(req: Request): boolean {
  const origin = req.get('origin');
  const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '').toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!expectedHost || originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  if (req.headers.cookie && !origin && !req.get('x-requested-with')) {
    return false;
  }
  return true;
}

export interface CreateAppOptions {
  attachFrontend?: boolean;
  workspaceStore?: WorkspaceStore;
  sessionSecret?: string;
  apiRateLimitMax?: number;
  copilotRateLimitMax?: number;
  copilotGenerator?: GenerateTextFn;
}

export async function createApp(options?: CreateAppOptions) {
  const store: WorkspaceStore =
    options?.workspaceStore ??
    new MemoryWorkspaceStore({
      maxWorkspaces: 500,
      ttlMs: 24 * 60 * 60 * 1000,
    });
  const signer = new SessionTokenSigner(
    options?.sessionSecret ?? process.env.WORKSPACE_SESSION_SECRET
  );

  function resolveWorkspaceSession(req: Request, res: Response): string {
    const cookies = parseCookies(req.headers.cookie);
    const verified = signer.verify(cookies[SESSION_COOKIE_NAME]);
    if (verified) return verified;

    const issued = signer.issue();
    const isHttps =
      req.secure ||
      String(req.get('x-forwarded-proto') || '')
        .toLowerCase()
        .includes('https');
    const cookieParts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(issued.signedToken)}`,
      'HttpOnly',
      'Path=/',
      'Max-Age=86400',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (isHttps) {
      cookieParts.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', cookieParts.join('; '));
    return issued.workspaceId;
  }

  function requireSameOriginMiddleware(req: Request, res: Response, next: NextFunction) {
    if (!isSameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin mutation rejected.' });
      return;
    }
    next();
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const apiLimiter = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: options?.apiRateLimitMax ?? 180,
    message: 'Too many API requests from this client; please retry shortly.',
  });
  const copilotLimiter = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: options?.copilotRateLimitMax ?? 20,
    message: 'Copilot rate limit exceeded; please wait before issuing additional briefings.',
  });

  app.use('/api', apiLimiter);

  app.use(express.json({ limit: '512kb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds 512KB limit.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    const geminiCfg = resolveGeminiConfig();
    res.json({
      ok: true,
      service: 'ThermoShift AI Operational Engine',
      uptimeSeconds: Math.round((Date.now() - BOOT_STARTED_AT) / 1000),
      activeWorkspaces: store.count(),
      persistenceMode: 'isolated-session-memory',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      primaryModel: geminiCfg.primaryModel,
      secondaryModel: geminiCfg.secondaryModel,
      timeoutMs: geminiCfg.timeoutMs,
      maxRetries: geminiCfg.maxRetries,
    });
  });

  app.get('/api/state', (req, res) => {
    try {
      const workspaceId = resolveWorkspaceSession(req, res);
      const record = store.getOrCreate(workspaceId);
      const geminiCfg = resolveGeminiConfig();
      res.json({
        workspaceMode: 'isolated-session',
        projectState: record.projectState,
        decisions: record.decisions,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        primaryModel: geminiCfg.primaryModel,
        secondaryModel: geminiCfg.secondaryModel,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load workspace state.' });
    }
  });

  app.put('/api/state', requireSameOriginMiddleware, (req, res) => {
    try {
      const workspaceId = resolveWorkspaceSession(req, res);
      const incoming = req.body?.projectState;
      if (!isValidProjectState(incoming)) {
        res.status(400).json({ error: 'Invalid project state payload.' });
        return;
      }
      const updated = store.saveState(workspaceId, incoming);
      res.json({ ok: true, projectState: updated.projectState });
    } catch {
      res.status(500).json({ error: 'Failed to persist workspace state.' });
    }
  });

  app.post('/api/reset-demo', requireSameOriginMiddleware, (req, res) => {
    try {
      const workspaceId = resolveWorkspaceSession(req, res);
      const resetRecord = store.reset(workspaceId);
      res.json({
        ok: true,
        projectState: resetRecord.projectState,
        decisions: resetRecord.decisions,
      });
    } catch {
      res.status(500).json({ error: 'Failed to reset demonstration workspace.' });
    }
  });

  app.post('/api/decisions', requireSameOriginMiddleware, (req, res) => {
    try {
      const workspaceId = resolveWorkspaceSession(req, res);
      const body = req.body as Partial<SupervisorDecision>;
      if (
        !body ||
        typeof body.strategyId !== 'string' ||
        !VALID_STRATEGY_IDS.has(body.strategyId) ||
        typeof body.strategyName !== 'string' ||
        body.strategyName.trim().length === 0 ||
        typeof body.decisionStatus !== 'string' ||
        !VALID_DECISION_STATUS.has(body.decisionStatus) ||
        typeof body.supervisorName !== 'string' ||
        body.supervisorName.trim().length === 0
      ) {
        res.status(400).json({
          error: 'Valid strategyId, strategyName, decisionStatus, and supervisorName are required.',
        });
        return;
      }

      const projectedDelayHours = Number(body.projectedDelayHours ?? 0);
      const estimatedCost = Number(body.estimatedCost ?? 0);
      const scheduledCount = Number(body.scheduledCount ?? 0);
      const deferredCount = Number(body.deferredCount ?? 0);

      if (
        !Number.isFinite(projectedDelayHours) ||
        projectedDelayHours < 0 ||
        !Number.isFinite(estimatedCost) ||
        estimatedCost < 0 ||
        !Number.isFinite(scheduledCount) ||
        scheduledCount < 0 ||
        !Number.isFinite(deferredCount) ||
        deferredCount < 0
      ) {
        res.status(400).json({ error: 'Numeric decision metrics must be finite and non-negative.' });
        return;
      }

      const decision: SupervisorDecision = {
        id: `DEC-${Date.now()}`,
        timestamp: new Date().toISOString(),
        strategyId: body.strategyId as SupervisorDecision['strategyId'],
        strategyName: body.strategyName.trim().slice(0, 80),
        decisionStatus: body.decisionStatus as SupervisorDecision['decisionStatus'],
        supervisorName: body.supervisorName.trim().slice(0, 80),
        notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 600) : '',
        scenarioName:
          typeof body.scenarioName === 'string' && body.scenarioName.trim()
            ? body.scenarioName.trim().slice(0, 120)
            : 'Live Operational Plan',
        projectedDelayHours,
        estimatedCost,
        scheduledCount,
        deferredCount,
      };

      const nextRecord = store.addDecision(workspaceId, decision);
      res.status(201).json({ ok: true, decision, decisions: nextRecord.decisions });
    } catch {
      res.status(500).json({ error: 'Failed to save supervisor decision.' });
    }
  });

  app.post('/api/copilot', copilotLimiter, requireSameOriginMiddleware, async (req, res) => {
    resolveWorkspaceSession(req, res);
    const prompt =
      typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 1200) : '';
    const mode: 'qa' | 'briefing' = req.body?.mode === 'briefing' ? 'briefing' : 'qa';
    const context = req.body?.context;

    if (!isValidCopilotContext(context)) {
      res.status(400).json({ error: 'Valid operational schedule context is required.' });
      return;
    }

    if (mode === 'qa' && !prompt) {
      res.status(400).json({ error: 'Question prompt cannot be empty.' });
      return;
    }

    try {
      // Pre-validate context serialization in case nested fields are missing
      buildDeterministicCopilotResponse(prompt, mode, context);
    } catch {
      res.status(400).json({ error: 'Malformed operational schedule context.' });
      return;
    }

    const result = await generateGroundedCopilotReply({
      prompt,
      mode,
      context,
      apiKey: process.env.GEMINI_API_KEY,
      config: resolveGeminiConfig(),
      generator: options?.copilotGenerator,
    });

    res.json(result);
  });

  if (options?.attachFrontend !== false) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  return app;
}

const isEntryModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryModule) {
  createApp().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`ThermoShift AI server running on http://0.0.0.0:${PORT}`);
    });
  });
}
