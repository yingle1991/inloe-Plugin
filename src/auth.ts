import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { requestHeader, type HttpRequest } from './common/http';

const COOKIE_NAME = 'inloe-session';

export interface SessionIdentity {
  username: string;
  userId?: string;
  name?: string;
  dept?: string;
  role?: string;
  tenantId?: string;
  projectId?: string;
  permissions?: string[];
  gatewayToken?: string;
}

export interface InloeSession extends SessionIdentity {
  expiresAt: number;
}

function cookieToken(req: HttpRequest): string | undefined {
  const header = requestHeader(req, 'cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== COOKIE_NAME) continue;
    return part.slice(index + 1).trim();
  }
  return undefined;
}

/** 桌面壳给每个转发请求附加的 `dsh-auth-*` cookie 值；web 上没有该 cookie。 */
export function nativeAuthCookieValue(req: HttpRequest): string | undefined {
  const header = requestHeader(req, 'cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (!part.slice(0, index).trim().startsWith('dsh-auth-')) continue;
    return part.slice(index + 1).trim();
  }
  return undefined;
}

export class SessionManager {
  private sessions = new Map<string, InloeSession>();
  /** 桌面端把 Inloe 会话绑定到壳的原生认证 cookie 值，登录后所有转发请求自动通过门。 */
  private nativeBindings = new Map<string, string>();

  issueToken(
    res: ServerResponse,
    identity: SessionIdentity,
    ttlSeconds: number
  ): { token: string; session: InloeSession } {
    this.prune();
    const token = randomBytes(32).toString('base64url');
    const session: InloeSession = {
      ...identity,
      expiresAt: Date.now() + ttlSeconds * 1000,
    };
    this.sessions.set(token, session);
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${token}; Max-Age=${ttlSeconds}; Path=/; HttpOnly; SameSite=Strict`
    );
    return { token, session };
  }

  issue(
    res: ServerResponse,
    identity: SessionIdentity,
    ttlSeconds: number
  ): InloeSession {
    return this.issueToken(res, identity, ttlSeconds).session;
  }

  bind(req: HttpRequest, token: string): void {
    if (!this.sessions.has(token)) return;
    const native = nativeAuthCookieValue(req);
    if (!native) return;
    this.nativeBindings.set(native, token);
  }

  read(req: HttpRequest): InloeSession | undefined {
    const cookie = cookieToken(req);
    const native = nativeAuthCookieValue(req);
    const token =
      cookie ?? (native ? this.nativeBindings.get(native) : undefined);
    if (!token) return undefined;
    const session = this.sessions.get(token);
    if (!session) return undefined;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      this.releaseBinding(token);
      return undefined;
    }
    return session;
  }

  private releaseBinding(token: string): void {
    for (const [native, bound] of this.nativeBindings) {
      if (bound === token) this.nativeBindings.delete(native);
    }
  }

  entries(): Array<{ token: string; session: InloeSession }> {
    this.prune();
    return [...this.sessions.entries()].map(([token, session]) => ({
      token,
      session,
    }));
  }

  /** Merge refreshed gateway identity/permissions into a live session. */
  update(
    token: string,
    identity: Partial<SessionIdentity>
  ): InloeSession | undefined {
    const session = this.sessions.get(token);
    if (!session) return undefined;
    const updated = { ...session, ...identity };
    this.sessions.set(token, updated);
    return updated;
  }

  deleteToken(token: string): void {
    this.sessions.delete(token);
  }

  revoke(req: IncomingMessage, res: ServerResponse): void {
    const token =
      cookieToken(req) ??
      (() => {
        const native = nativeAuthCookieValue(req);
        return native ? this.nativeBindings.get(native) : undefined;
      })();
    if (token) {
      this.sessions.delete(token);
      this.releaseBinding(token);
    }
    this.clearCookie(res);
  }

  clear(): void {
    this.sessions.clear();
    this.nativeBindings.clear();
  }

  clearCookie(res: ServerResponse): void {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict`
    );
  }

  private prune(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token);
    }
  }
}

interface FailureEntry {
  startedAt: number;
  failures: number;
  blockedUntil: number;
}

export class LoginThrottle {
  private entries = new Map<string, FailureEntry>();

  retryAfter(key: string): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    const now = Date.now();
    if (entry.blockedUntil <= now) return 0;
    return Math.ceil((entry.blockedUntil - now) / 1000);
  }

  fail(key: string): void {
    const now = Date.now();
    const previous = this.entries.get(key);
    const entry =
      previous && now - previous.startedAt <= 5 * 60 * 1000
        ? previous
        : { startedAt: now, failures: 0, blockedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= 5) {
      entry.blockedUntil = now + 15 * 60 * 1000;
      entry.failures = 0;
      entry.startedAt = now;
    }
    this.entries.set(key, entry);
    this.prune(now);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.blockedUntil <= now && now - entry.startedAt > 15 * 60 * 1000) {
        this.entries.delete(key);
      }
    }
  }
}
