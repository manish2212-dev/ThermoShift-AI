import crypto from 'node:crypto';
import { createInitialDemoState } from '../domain/demoData.ts';
import type { ProjectState, SupervisorDecision } from '../domain/types.ts';

export interface WorkspaceRecord {
  workspaceId: string;
  projectState: ProjectState;
  decisions: SupervisorDecision[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceStore {
  getOrCreate(workspaceId: string): WorkspaceRecord;
  saveState(workspaceId: string, projectState: ProjectState): WorkspaceRecord;
  reset(workspaceId: string): WorkspaceRecord;
  addDecision(workspaceId: string, decision: SupervisorDecision): WorkspaceRecord;
  count(): number;
}

function cloneInitialState(): ProjectState {
  return structuredClone(createInitialDemoState());
}

export class MemoryWorkspaceStore implements WorkspaceStore {
  private readonly records = new Map<string, WorkspaceRecord>();
  private readonly maxWorkspaces: number;
  private readonly ttlMs: number;

  constructor(options?: { maxWorkspaces?: number; ttlMs?: number }) {
    this.maxWorkspaces = options?.maxWorkspaces ?? 500;
    this.ttlMs = options?.ttlMs ?? 24 * 60 * 60 * 1000;
  }

  private evictExpired(now: number): void {
    for (const [id, rec] of this.records) {
      if (now - rec.updatedAt > this.ttlMs) {
        this.records.delete(id);
      }
    }
  }

  private ensureCapacity(now: number): void {
    this.evictExpired(now);
    while (this.records.size >= this.maxWorkspaces) {
      const oldestKey = this.records.keys().next().value;
      if (!oldestKey) break;
      this.records.delete(oldestKey);
    }
  }

  getOrCreate(workspaceId: string): WorkspaceRecord {
    const now = Date.now();
    const existing = this.records.get(workspaceId);
    if (existing && now - existing.updatedAt <= this.ttlMs) {
      // Refresh LRU insertion order
      this.records.delete(workspaceId);
      existing.updatedAt = now;
      this.records.set(workspaceId, existing);
      return existing;
    }

    this.ensureCapacity(now);
    const created: WorkspaceRecord = {
      workspaceId,
      projectState: cloneInitialState(),
      decisions: [],
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(workspaceId, created);
    return created;
  }

  saveState(workspaceId: string, projectState: ProjectState): WorkspaceRecord {
    const rec = this.getOrCreate(workspaceId);
    rec.projectState = structuredClone(projectState);
    rec.updatedAt = Date.now();
    return rec;
  }

  reset(workspaceId: string): WorkspaceRecord {
    const now = Date.now();
    const existing = this.records.get(workspaceId);
    if (!existing) {
      this.ensureCapacity(now);
    }
    const resetRecord: WorkspaceRecord = {
      workspaceId,
      projectState: cloneInitialState(),
      decisions: [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.records.delete(workspaceId);
    this.records.set(workspaceId, resetRecord);
    return resetRecord;
  }

  addDecision(workspaceId: string, decision: SupervisorDecision): WorkspaceRecord {
    const rec = this.getOrCreate(workspaceId);
    rec.decisions = [decision, ...rec.decisions].slice(0, 100);
    rec.updatedAt = Date.now();
    return rec;
  }

  count(): number {
    this.evictExpired(Date.now());
    return this.records.size;
  }
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class SessionTokenSigner {
  private readonly secret: string;

  constructor(secret?: string) {
    this.secret = secret && secret.length >= 16
      ? secret
      : crypto.randomBytes(32).toString('hex');
  }

  issue(): { workspaceId: string; signedToken: string } {
    const workspaceId = crypto.randomUUID();
    return {
      workspaceId,
      signedToken: this.sign(workspaceId),
    };
  }

  sign(workspaceId: string): string {
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(workspaceId)
      .digest('hex');
    return `${workspaceId}.${sig}`;
  }

  verify(token: unknown): string | null {
    if (typeof token !== 'string' || token.length > 140) return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const workspaceId = token.slice(0, dotIdx);
    const sigHex = token.slice(dotIdx + 1);
    if (!UUID_V4_RE.test(workspaceId) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
      return null;
    }
    const expectedHex = crypto
      .createHmac('sha256', this.secret)
      .update(workspaceId)
      .digest('hex');
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return workspaceId;
  }
}

export function parseCookies(headerValue: string | undefined): Record<string, string> {
  if (!headerValue) return {};
  const result: Record<string, string> = {};
  for (const part of headerValue.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k && v) {
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
}
