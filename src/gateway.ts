import type { InloeSession, SessionManager } from './auth';
import { JavaAuthClient } from './java-auth';
import type { SettingsStore } from './store';

const REQUEST_TIMEOUT_MS = 5_000;

export interface GatewayIdentity {
  username: string;
  userId: string;
  name: string;
  dept: string;
  role: string;
  tenantId: string;
  projectId: string;
}

/** Wire shape returned by the gateway (snake_case). */
interface WireIdentity {
  username?: string;
  user_id?: string;
  name?: string;
  dept?: string;
  role?: string;
  tenant_id?: string;
  project_id?: string;
}

function normalizeIdentity(raw: WireIdentity): GatewayIdentity {
  return {
    username: raw.username ?? '',
    userId: raw.user_id ?? '',
    name: raw.name ?? '',
    dept: raw.dept ?? '',
    role: raw.role ?? '',
    tenantId: raw.tenant_id ?? '',
    projectId: raw.project_id ?? '',
  };
}

export interface GatewaySessionResult {
  identity: GatewayIdentity;
  permissions: string[];
}

/** Wire shape of a gateway memory entry (snake_case). */
interface WireMemoryEntry {
  id?: string;
  text?: string;
  source?: string;
  created_at?: string;
  updated_at?: string;
}

export type MemoryEntrySource = 'manual' | 'auto';

export interface MemoryEntry {
  id: string;
  text: string;
  source: MemoryEntrySource;
  createdAt: string;
  updatedAt: string;
}

export interface GatewayMemory {
  enabled: boolean;
  entries: MemoryEntry[];
}

function normalizeMemory(raw: {
  enabled?: unknown;
  entries?: WireMemoryEntry[];
}): GatewayMemory {
  return {
    enabled: raw.enabled === true,
    entries: (Array.isArray(raw.entries) ? raw.entries : [])
      .filter(
        (entry): entry is WireMemoryEntry =>
          !!entry && typeof entry.text === 'string' && !!entry.text.trim()
      )
      .map((entry) => ({
        id: entry.id ?? '',
        text: entry.text!.trim(),
        source: entry.source === 'auto' ? 'auto' : 'manual',
        createdAt: entry.created_at ?? '',
        updatedAt: entry.updated_at ?? '',
      })),
  };
}

export interface GatewayLoginResult extends GatewaySessionResult {
  token: string;
  expiresIn: number;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export class GatewayClient {
  readonly baseUrl: string;

  constructor(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new GatewayError('网关地址仅支持 HTTP 或 HTTPS', 400);
    }
    this.baseUrl = parsed.href.replace(/\/+$/, '');
  }

  async login(username: string, password: string): Promise<GatewayLoginResult> {
    return loginResult(
      await this.request<LoginPayload>('/auth/v1/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, app: 'inloe' }),
      })
    );
  }

  async verify(token: string): Promise<GatewaySessionResult | undefined> {
    return sessionResult(
      await this.request<SessionPayload>('/auth/v1/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
    );
  }

  logout(token: string): Promise<void> {
    return this.request('/auth/v1/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).then(() => undefined);
  }

  async getMemory(token: string): Promise<GatewayMemory> {
    const payload = await this.request<{
      enabled?: unknown;
      entries?: WireMemoryEntry[];
    }>('/memory/v1/get', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    return normalizeMemory(payload);
  }

  async setMemory(
    token: string,
    enabled: boolean,
    entries: Array<{ id?: string; text: string; source?: MemoryEntrySource }>
  ): Promise<GatewayMemory> {
    const payload = await this.request<{
      enabled?: unknown;
      entries?: WireMemoryEntry[];
    }>('/memory/v1/set', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ enabled, entries }),
    });
    return normalizeMemory(payload);
  }

  async clearMemory(token: string): Promise<GatewayMemory> {
    const payload = await this.request<{
      enabled?: unknown;
      entries?: WireMemoryEntry[];
    }>('/memory/v1/clear', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    return normalizeMemory(payload);
  }

  async getManaged(token: string): Promise<{
    sections?: Record<string, unknown>;
  }> {
    return this.request('/managed/v1/get?app=inloe', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async getPackages(token: string): Promise<{
    packages?: Array<Record<string, unknown>>;
  }> {
    return this.request('/packages/v1/list', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  /** 下载扩展包 tgz 原始字节（二进制，不走 JSON 解析；放宽超时）。 */
  async downloadPackage(
    token: string,
    kind: string,
    name: string
  ): Promise<Buffer> {
    const query = `kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/packages/v1/download?${query}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new GatewayError('网关不可用，请稍后重试', 502);
    }
    if (!response.ok) {
      throw new GatewayError(
        `扩展包下载失败（${response.status}）`,
        response.status
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private request<T>(path: string, init: RequestInit): Promise<T> {
    return postJson(this.baseUrl, path, init);
  }
}

export interface LoginPayload extends SessionPayload {
  session?: { token?: string; expires_in?: number };
}

interface ErrorPayload {
  error?: string | { code?: string; message?: string };
  hint?: string;
}

export interface SessionPayload extends ErrorPayload {
  identity?: WireIdentity;
  permissions?: string[];
}

export function loginResult(payload: LoginPayload): GatewayLoginResult {
  if (
    !payload.identity ||
    !Array.isArray(payload.permissions) ||
    !payload.session?.token
  ) {
    throw new GatewayError('认证服务返回了无效的登录结果', 502);
  }
  return {
    identity: normalizeIdentity(payload.identity),
    permissions: payload.permissions,
    token: payload.session.token,
    expiresIn: Number(payload.session.expires_in ?? 12 * 3600),
  };
}

export function sessionResult(
  payload: SessionPayload
): GatewaySessionResult | undefined {
  if (!payload.identity || !Array.isArray(payload.permissions))
    return undefined;
  return {
    identity: normalizeIdentity(payload.identity),
    permissions: payload.permissions,
  };
}

export async function postJson<T>(
  baseUrl: string,
  path: string,
  init: RequestInit,
  service = '网关'
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GatewayError(`${service}不可用，请稍后重试`, 502);
  }
  let payload: T & ErrorPayload;
  try {
    payload = (await response.json()) as T & ErrorPayload;
  } catch {
    throw new GatewayError(`${service}返回了无法解析的应答`, 502);
  }
  if (!response.ok) {
    const detail =
      typeof payload.error === 'object' && payload.error
        ? payload.error.message
        : payload.error;
    throw new GatewayError(
      payload.hint ?? detail ?? `${service}拒绝了请求（${response.status}）`,
      response.status
    );
  }
  return payload;
}

// 网络抖动不应登出用户；只有网关明确判定会话失效（401/403）才回收。
// 权限映射热更新后，网关 verify 会带回新身份/权限，此处同步进内存会话。
export async function refreshGatewaySessions(
  store: SettingsStore,
  sessions: SessionManager,
  onInvalid?: () => void | Promise<void>,
  onUpdated?: (session: InloeSession) => void | Promise<void>
): Promise<void> {
  if (!store.current.login.enabled) return;
  const auth = new JavaAuthClient(store.current.login.authUrl);
  for (const { token, session } of sessions.entries()) {
    if (!session.gatewayToken) continue;
    try {
      const result = await auth.verify(session.gatewayToken);
      if (!result) {
        sessions.deleteToken(token);
        await onInvalid?.();
        continue;
      }
      const identity: Record<string, unknown> = {
        username: result.identity.username,
        userId: result.identity.userId,
        name: result.identity.name,
        dept: result.identity.dept,
        role: result.identity.role,
        tenantId: result.identity.tenantId,
        projectId: result.identity.projectId,
      };
      const changed =
        result.permissions.join('\u0000') !==
          (session.permissions ?? []).join('\u0000') ||
        Object.entries(identity).some(
          ([key, value]) =>
            (session[key as keyof InloeSession] ?? '') !== value
        );
      if (changed) {
        const updated = sessions.update(token, {
          ...result.identity,
          permissions: result.permissions,
        });
        if (updated) await onUpdated?.(updated);
      }
    } catch (error) {
      if (
        error instanceof GatewayError &&
        (error.status === 401 || error.status === 403)
      ) {
        sessions.deleteToken(token);
        await onInvalid?.();
      }
    }
  }
}
