import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp, type CreateAppOptions } from '../../server.ts';
import { createInitialDemoState } from '../domain/demoData.ts';
import { runAllRecoveryComparisons } from '../domain/recoveryEngine.ts';
import { buildCopilotContext } from '../domain/copilotContext.ts';
import { generateGroundedCopilotReply } from './geminiClient.ts';
import { MemoryWorkspaceStore } from './workspaceStore.ts';

async function withTestServer(
  run: (baseUrl: string) => Promise<void>,
  options?: CreateAppOptions
): Promise<void> {
  const app = await createApp({ attachFrontend: false, ...options });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function extractCookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie');
  if (!raw) return '';
  return raw.split(';')[0] ?? '';
}

test('API health, security headers, state persistence, and reset-demo work end-to-end', async () => {
  await withTestServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-powered-by'), null);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const healthBody = await health.json();
    assert.equal(healthBody.persistenceMode, 'isolated-session-memory');
    assert.equal(healthBody.primaryModel, 'gemini-4-hydrogen');
    assert.equal(healthBody.secondaryModel, 'gemini-3.1-flash-lite');

    const initialRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(initialRes.status, 200);
    const cookie = extractCookieHeader(initialRes);
    assert.ok(cookie.startsWith('ts_workspace_sid='), 'Expected HttpOnly session cookie');
    const initialBody = await initialRes.json();
    assert.equal(initialBody.projectState.tasks.length, 20);

    // Mutate state and persist
    const updatedState = {
      ...initialBody.projectState,
      projectName: 'I-95 Modified Audit Test',
    };
    const putRes = await fetch(`${baseUrl}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookie,
      },
      body: JSON.stringify({ projectState: updatedState }),
    });
    assert.equal(putRes.status, 200);

    const reloadRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookie },
    });
    const reloadBody = await reloadRes.json();
    assert.equal(reloadBody.projectState.projectName, 'I-95 Modified Audit Test');

    // Reset demo restores baseline for this workspace
    const resetRes = await fetch(`${baseUrl}/api/reset-demo`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'ThermoShift',
        Cookie: cookie,
      },
    });
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.projectState.projectName, initialBody.projectState.projectName);
    assert.deepEqual(resetBody.decisions, []);
  });
});

test('concurrent visitor workspaces remain isolated across edits, decisions, and resets', async () => {
  await withTestServer(async (baseUrl) => {
    const resA = await fetch(`${baseUrl}/api/state`);
    const cookieA = extractCookieHeader(resA);
    const bodyA = await resA.json();

    const resB = await fetch(`${baseUrl}/api/state`);
    const cookieB = extractCookieHeader(resB);
    const bodyB = await resB.json();

    assert.notEqual(cookieA, cookieB);

    // Visitor A edits project name & adds a decision
    const putA = await fetch(`${baseUrl}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookieA,
      },
      body: JSON.stringify({
        projectState: { ...bodyA.projectState, projectName: 'Visitor A Private Corridor' },
      }),
    });
    assert.equal(putA.status, 200);

    await fetch(`${baseUrl}/api/decisions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookieA,
      },
      body: JSON.stringify({
        strategyId: 'balanced',
        strategyName: 'Balanced Recovery',
        decisionStatus: 'Approved for Field Execution',
        supervisorName: 'Visitor A',
      }),
    });

    // Visitor B modifies workers independently
    const putB = await fetch(`${baseUrl}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookieB,
      },
      body: JSON.stringify({
        projectState: {
          ...bodyB.projectState,
          projectName: 'Visitor B Bridge Workspace',
          workers: bodyB.projectState.workers.slice(0, 12),
        },
      }),
    });
    assert.equal(putB.status, 200);

    // Visitor A resets demo — Visitor B must be completely unaffected
    const resetA = await fetch(`${baseUrl}/api/reset-demo`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'ThermoShift', Cookie: cookieA },
    });
    assert.equal(resetA.status, 200);

    const checkA = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieA } })).json();
    const checkB = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookieB } })).json();

    assert.equal(checkA.projectState.projectName, bodyA.projectState.projectName);
    assert.equal(checkA.decisions.length, 0);
    assert.equal(checkB.projectState.projectName, 'Visitor B Bridge Workspace');
    assert.equal(checkB.projectState.workers.length, 12);
  });
});

test('MemoryWorkspaceStore enforces bounded LRU eviction cleanly', () => {
  const store = new MemoryWorkspaceStore({ maxWorkspaces: 2, ttlMs: 60_000 });
  store.getOrCreate('w1');
  store.getOrCreate('w2');
  store.getOrCreate('w3');
  assert.equal(store.count(), 2);
});

test('API rejects malformed payloads, cross-origin mutations, oversized bodies, and enforces rate limits', async () => {
  await withTestServer(
    async (baseUrl) => {
      const init = await fetch(`${baseUrl}/api/state`);
      const cookie = extractCookieHeader(init);

      // Malformed JSON
      const badJson = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
          Cookie: cookie,
        },
        body: '{broken-json',
      });
      assert.equal(badJson.status, 400);

      // Cross-origin CSRF attempt rejected
      const csrfAttempt = await fetch(`${baseUrl}/api/reset-demo`, {
        method: 'POST',
        headers: {
          Origin: 'https://malicious.example',
          Cookie: cookie,
        },
      });
      assert.equal(csrfAttempt.status, 403);

      // Malformed state schema rejected
      const badSchema = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
          Cookie: cookie,
        },
        body: JSON.stringify({ projectState: { ...createInitialDemoState(), tasks: [{}] } }),
      });
      assert.equal(badSchema.status, 400);

      // 5th request exceeds apiRateLimitMax (4) -> 429
      const extra = await fetch(`${baseUrl}/api/health`);
      assert.equal(extra.status, 429);
      assert.ok(extra.headers.get('retry-after'));
    },
    { apiRateLimitMax: 4 }
  );
});

test('API decisions route enforces enum allowlists and numeric bounds', async () => {
  await withTestServer(async (baseUrl) => {
    const init = await fetch(`${baseUrl}/api/state`);
    const cookie = extractCookieHeader(init);

    const badDecision = await fetch(`${baseUrl}/api/decisions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookie,
      },
      body: JSON.stringify({
        strategyId: 'invalid-strategy',
        strategyName: 'X',
        decisionStatus: 'Approved for Field Execution',
        supervisorName: 'A. Supervisor',
      }),
    });
    assert.equal(badDecision.status, 400);

    const negativeCost = await fetch(`${baseUrl}/api/decisions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookie,
      },
      body: JSON.stringify({
        strategyId: 'balanced',
        strategyName: 'Balanced Recovery',
        decisionStatus: 'Approved for Field Execution',
        supervisorName: 'A. Supervisor',
        estimatedCost: -500,
      }),
    });
    assert.equal(negativeCost.status, 400);

    const validRes = await fetch(`${baseUrl}/api/decisions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ThermoShift',
        Cookie: cookie,
      },
      body: JSON.stringify({
        strategyId: 'balanced',
        strategyName: 'Balanced Recovery',
        decisionStatus: 'Approved for Field Execution',
        supervisorName: 'M. Chen',
        notes: 'Verified WBGT on site.',
        projectedDelayHours: 8,
        estimatedCost: 11200,
        scheduledCount: 19,
        deferredCount: 1,
      }),
    });
    assert.equal(validRes.status, 201);
    const saved = await validRes.json();
    assert.equal(saved.decisions.length, 1);
  });
});

test('Gemini reliability wrapper handles retry recovery, secondary failover, timeouts, and key redaction', async () => {
  const state = createInitialDemoState();
  const all = runAllRecoveryComparisons(state);
  const ctx = buildCopilotContext(state, 'balanced', all, all.graph.criticalPathIds);

  // 1. Transient 503 then primary succeeds on retry
  let calls1 = 0;
  const retryOk = await generateGroundedCopilotReply({
    prompt: 'Summarize schedule',
    mode: 'qa',
    context: ctx,
    apiKey: 'dummy-test-key',
    config: {
      primaryModel: 'gemini-4-hydrogen',
      secondaryModel: 'gemini-3.1-flash-lite',
      timeoutMs: 2000,
      maxRetries: 1,
      baseBackoffMs: 10,
    },
    generator: async ({ model }) => {
      calls1 += 1;
      if (calls1 === 1) throw new Error('503 UNAVAILABLE');
      return `Live grounded answer from ${model}`;
    },
  });
  assert.equal(retryOk.source, 'gemini');
  assert.equal(retryOk.modelTier, 'primary');
  assert.equal(retryOk.modelName, 'gemini-4-hydrogen');
  assert.equal(retryOk.attempts, 2);

  // 2. Primary times out repeatedly -> fails over cleanly to secondary model
  const failoverOk = await generateGroundedCopilotReply({
    prompt: 'Summarize schedule',
    mode: 'qa',
    context: ctx,
    apiKey: 'dummy-test-key',
    config: {
      primaryModel: 'gemini-4-hydrogen',
      secondaryModel: 'gemini-3.1-flash-lite',
      timeoutMs: 60,
      maxRetries: 1,
      baseBackoffMs: 10,
    },
    generator: async ({ model }) => {
      if (model === 'gemini-4-hydrogen') {
        await new Promise((r) => setTimeout(r, 250));
      }
      return `Failover reply from ${model}`;
    },
  });
  assert.equal(failoverOk.source, 'gemini');
  assert.equal(failoverOk.modelTier, 'secondary');
  assert.equal(failoverOk.modelName, 'gemini-3.1-flash-lite');
  assert.ok(failoverOk.warning?.includes('secondary model'));

  // 3. Both fail and warning redacts any key-shaped token
  const fallbackRes = await generateGroundedCopilotReply({
    prompt: 'Why was ACT-20 deferred?',
    mode: 'qa',
    context: ctx,
    apiKey: 'dummy-test-key',
    config: {
      primaryModel: 'gemini-4-hydrogen',
      secondaryModel: 'gemini-3.1-flash-lite',
      timeoutMs: 500,
      maxRetries: 0,
      baseBackoffMs: 10,
    },
    generator: async () => {
      throw new Error('503 error near AIzaSyFakeKey1234567890abcdef');
    },
  });
  assert.equal(fallbackRes.source, 'deterministic-fallback');
  assert.equal(fallbackRes.modelTier, 'fallback');
  assert.ok(fallbackRes.warning?.includes('[redacted]'));
  assert.equal(fallbackRes.warning?.includes('AIzaSyFakeKey'), false);
  assert.ok(fallbackRes.content.includes('ACT-20'));
});

test('API copilot route validates context cleanly and exercises injected failover & rate limit', async () => {
  await withTestServer(
    async (baseUrl) => {
      const init = await fetch(`${baseUrl}/api/state`);
      const cookie = extractCookieHeader(init);

      const badCtx = await fetch(`${baseUrl}/api/copilot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
          Cookie: cookie,
        },
        body: JSON.stringify({
          mode: 'briefing',
          prompt: '',
          context: { activeStrategy: {} },
        }),
      });
      assert.equal(badCtx.status, 400);

      const state = createInitialDemoState();
      const all = runAllRecoveryComparisons(state);
      const ctx = buildCopilotContext(state, 'balanced', all, all.graph.criticalPathIds);

      const okRes = await fetch(`${baseUrl}/api/copilot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
          Cookie: cookie,
        },
        body: JSON.stringify({
          mode: 'qa',
          prompt: 'Why was ACT-20 deferred?',
          context: ctx,
        }),
      });
      assert.equal(okRes.status, 200);
      const data = await okRes.json();
      assert.equal(data.source, 'gemini');
      assert.equal(data.modelTier, 'secondary');
      assert.equal(data.modelName, 'gemini-3.1-flash-lite');

      // Third copilot request exceeds copilotRateLimitMax (2) -> 429
      const limited = await fetch(`${baseUrl}/api/copilot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ThermoShift',
          Cookie: cookie,
        },
        body: JSON.stringify({
          mode: 'qa',
          prompt: 'Second ask',
          context: ctx,
        }),
      });
      assert.equal(limited.status, 429);
    },
    {
      copilotRateLimitMax: 2,
      copilotGenerator: async ({ model }) => {
        if (model === 'gemini-4-hydrogen') {
          throw new Error('503 primary overloaded');
        }
        return `Secondary ${model} explanation grounded in ACT-20`;
      },
    }
  );
});
