import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { dshHomePath } from './gateway-session';

const OWNERSHIP_VERSION = 1;

/** Per-install record mapping DSH session/workspace ids to their Inloe owner. */
export function defaultOwnershipPath(): string {
  return path.join(dshHomePath(), 'inloe', 'ownership.json');
}

interface OwnershipFile {
  version: number;
  sessions: Record<string, string>;
  workspaces: Record<string, string>;
}

function readOwnerMap(value: unknown): Map<string, string> {
  const result = new Map<string, string>();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [id, owner] of Object.entries(value)) {
    if (id && typeof owner === 'string' && owner) result.set(id, owner);
  }
  return result;
}

/**
 * Ownership registry for multi-user isolation on shared web deployments.
 * Records are append-only from the service's point of view: a recorded owner
 * is never overwritten by another user, so a forged request can never steal a
 * session or workspace. Persistence is best-effort and serialized.
 */
export class OwnershipRegistry {
  private sessions = new Map<string, string>();
  private workspaces = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string = defaultOwnershipPath()) {}

  static async open(
    filePath: string = defaultOwnershipPath()
  ): Promise<OwnershipRegistry> {
    const registry = new OwnershipRegistry(filePath);
    await registry.load();
    return registry;
  }

  private async load(): Promise<void> {
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      const data = JSON.parse(content) as Partial<OwnershipFile>;
      this.sessions = readOwnerMap(data.sessions);
      this.workspaces = readOwnerMap(data.workspaces);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(
          `[Inloe] 归属记录读取失败，已忽略：${(error as Error).message}`
        );
      }
    }
  }

  ownerOfSession(sessionId: string): string | undefined {
    return this.sessions.get(sessionId);
  }

  ownerOfWorkspace(workspaceId: string): string | undefined {
    return this.workspaces.get(workspaceId);
  }

  allSessions(): Array<{ id: string; owner: string }> {
    return [...this.sessions].map(([id, owner]) => ({ id, owner }));
  }

  allWorkspaces(): Array<{ id: string; owner: string }> {
    return [...this.workspaces].map(([id, owner]) => ({ id, owner }));
  }

  /** Record a session owner; returns false when the id already has one. */
  recordSession(sessionId: string, owner: string): boolean {
    if (!sessionId || !owner) return false;
    if (this.sessions.has(sessionId)) return false;
    this.sessions.set(sessionId, owner);
    this.persist();
    return true;
  }

  /** Record a workspace owner; returns false when the id already has one. */
  recordWorkspace(workspaceId: string, owner: string): boolean {
    if (!workspaceId || !owner) return false;
    if (this.workspaces.has(workspaceId)) return false;
    this.workspaces.set(workspaceId, owner);
    this.persist();
    return true;
  }

  /** Remove a just-recorded session (rollback after a failed create). */
  removeSession(sessionId: string): boolean {
    if (!this.sessions.delete(sessionId)) return false;
    this.persist();
    return true;
  }

  removeWorkspace(workspaceId: string): boolean {
    if (!this.workspaces.delete(workspaceId)) return false;
    this.persist();
    return true;
  }

  /** Resolves once every write queued so far has finished. */
  flush(): Promise<void> {
    return this.queue;
  }

  private persist(): void {
    const write = async (): Promise<void> => {
      const directory = path.dirname(this.filePath);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = path.join(
        directory,
        `.ownership-${process.pid}-${randomUUID()}.tmp`
      );
      const payload: OwnershipFile = {
        version: OWNERSHIP_VERSION,
        sessions: Object.fromEntries(this.sessions),
        workspaces: Object.fromEntries(this.workspaces),
      };
      try {
        await fs.writeFile(temporary, JSON.stringify(payload, null, 2), {
          encoding: 'utf8',
          mode: 0o600,
        });
        await fs.rename(temporary, this.filePath);
      } catch (error) {
        await fs.unlink(temporary).catch(() => undefined);
        console.warn(
          `[Inloe] 归属记录写入失败：${(error as Error).message}`
        );
      }
    };
    this.queue = this.queue.then(write, write);
  }
}
