const APP_ID_PATTERN = /^[1-9][0-9]{0,18}$/;
const APP_LIST_TIMEOUT_MS = 10_000;
const APP_ACTION_TIMEOUT_MS = 20_000;

export class AppApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export interface AppClientOptions {
  authUrl: string;
  token: string;
  publicBaseUrl?: string;
  env?: NodeJS.ProcessEnv;
}

export interface InloeAppList {
  items: Array<Record<string, unknown>>;
  total: number;
  publicBaseUrl: string;
}

export interface AppActionInput {
  appId?: unknown;
  action?: unknown;
  version?: unknown;
  accessMode?: unknown;
  roles?: unknown;
  users?: unknown;
}

function baseUrlOf(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppApiError('认证服务地址格式无效', 500);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppApiError('认证服务地址仅支持 HTTP 或 HTTPS', 500);
  }
  return parsed.href.replace(/\/+$/, '');
}

export function validateAppId(value: unknown): string {
  const text =
    typeof value === 'number' && Number.isSafeInteger(value)
      ? String(value)
      : typeof value === 'string'
        ? value.trim()
        : '';
  if (!APP_ID_PATTERN.test(text)) {
    throw new AppApiError('应用编号格式无效', 400);
  }
  return text;
}

function derivePublicBaseUrl(authUrl: string): string {
  try {
    const parsed = new URL(authUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      parsed.port === '18081'
    ) {
      return `${parsed.protocol}//${parsed.hostname}:18082`;
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function resolvePublicBaseUrl(options: AppClientOptions): string {
  const raw = (
    options.publicBaseUrl ??
    options.env?.INLOE_APP_PUBLIC_BASE_URL ??
    process.env.INLOE_APP_PUBLIC_BASE_URL ??
    ''
  ).trim();
  if (!raw) return derivePublicBaseUrl(options.authUrl);
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function decorateApp(
  raw: Record<string, unknown>,
  publicBaseUrl: string
): Record<string, unknown> {
  const relative = typeof raw.url === 'string' ? raw.url : '';
  const openUrl =
    relative.startsWith('/') && publicBaseUrl
      ? `${publicBaseUrl}${relative}`
      : relative;
  return openUrl ? { ...raw, openUrl } : raw;
}

function javaErrorMessage(payload: unknown, status: number): string {
  const record =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};
  const detail =
    record.error && typeof record.error === 'object'
      ? (record.error as { message?: unknown }).message
      : record.error;
  if (typeof detail === 'string' && detail.trim()) return detail.trim();
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  return `应用工坊服务拒绝了请求（${status}）`;
}

async function requestApp(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit,
  timeoutMs: number,
  publicBaseUrl: string
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AppApiError('应用工坊服务不可用，请稍后重试', 502);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) {
      throw new AppApiError(
        `应用工坊服务拒绝了请求（${response.status}）`,
        response.status
      );
    }
    throw new AppApiError('应用工坊服务返回了无法解析的应答', 502);
  }
  if (!response.ok) {
    throw new AppApiError(
      javaErrorMessage(payload, response.status),
      response.status
    );
  }
  const record =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};
  if (Array.isArray(record.items)) {
    return {
      ...record,
      items: record.items
        .filter(
          (item): item is Record<string, unknown> =>
            !!item && typeof item === 'object' && !Array.isArray(item)
        )
        .map((item) => decorateApp(item, publicBaseUrl)),
    };
  }
  return decorateApp(record, publicBaseUrl);
}

export async function listInloeApps(
  query: { keyword?: string; mine?: boolean },
  options: AppClientOptions
): Promise<InloeAppList> {
  const baseUrl = baseUrlOf(options.authUrl);
  const publicBaseUrl = resolvePublicBaseUrl(options);
  const params = new URLSearchParams();
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : '';
  if (keyword) params.set('keyword', keyword.slice(0, 64));
  if (query.mine) params.set('mine', 'true');
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const raw = await requestApp(
    baseUrl,
    options.token,
    `/api/apps${suffix}`,
    { method: 'GET' },
    APP_LIST_TIMEOUT_MS,
    publicBaseUrl
  );
  const items = Array.isArray(raw.items)
    ? (raw.items as Array<Record<string, unknown>>)
    : [];
  return {
    items,
    total:
      typeof raw.total === 'number' && Number.isFinite(raw.total)
        ? raw.total
        : items.length,
    publicBaseUrl,
  };
}

export async function getInloeAppDetail(
  appId: unknown,
  options: AppClientOptions
): Promise<Record<string, unknown>> {
  const id = validateAppId(appId);
  const baseUrl = baseUrlOf(options.authUrl);
  return requestApp(
    baseUrl,
    options.token,
    `/api/apps/${id}`,
    { method: 'GET' },
    APP_LIST_TIMEOUT_MS,
    resolvePublicBaseUrl(options)
  );
}

export async function getInloeAppLogs(
  appId: unknown,
  tail: unknown,
  options: AppClientOptions
): Promise<Record<string, unknown>> {
  const id = validateAppId(appId);
  const baseUrl = baseUrlOf(options.authUrl);
  const count =
    typeof tail === 'number' && Number.isInteger(tail)
      ? Math.min(Math.max(tail, 1), 500)
      : typeof tail === 'string' && /^[0-9]{1,6}$/.test(tail.trim())
        ? Math.min(Math.max(Number(tail.trim()), 1), 500)
        : 200;
  return requestApp(
    baseUrl,
    options.token,
    `/api/apps/${id}/logs?tail=${count}`,
    { method: 'GET' },
    APP_ACTION_TIMEOUT_MS,
    resolvePublicBaseUrl(options)
  );
}

export async function runInloeAppAction(
  input: AppActionInput,
  options: AppClientOptions
): Promise<Record<string, unknown>> {
  const id = validateAppId(input.appId);
  const action = typeof input.action === 'string' ? input.action.trim() : '';
  const baseUrl = baseUrlOf(options.authUrl);
  const publicBaseUrl = resolvePublicBaseUrl(options);
  const path = `/api/apps/${id}`;
  if (action === 'deploy') {
    const body: Record<string, unknown> = {};
    if (input.version !== undefined && input.version !== null) {
      const version = Number(input.version);
      if (!Number.isInteger(version) || version < 1) {
        throw new AppApiError('版本号必须是正整数', 400);
      }
      body.version = version;
    }
    return requestApp(
      baseUrl,
      options.token,
      `${path}/deploy`,
      { method: 'POST', body: JSON.stringify(body) },
      APP_ACTION_TIMEOUT_MS,
      publicBaseUrl
    );
  }
  if (action === 'rollback') {
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 1) {
      throw new AppApiError('回滚必须指定正整数版本号', 400);
    }
    return requestApp(
      baseUrl,
      options.token,
      `${path}/rollback`,
      { method: 'POST', body: JSON.stringify({ version }) },
      APP_ACTION_TIMEOUT_MS,
      publicBaseUrl
    );
  }
  if (action === 'access') {
    const accessMode =
      input.accessMode === 'PUBLIC' || input.accessMode === 'AUTH'
        ? input.accessMode
        : '';
    if (!accessMode) {
      throw new AppApiError('访问方式必须是 PUBLIC 或 AUTH', 400);
    }
    const roles = Array.isArray(input.roles)
      ? input.roles.filter((role): role is string => typeof role === 'string')
      : [];
    const users = Array.isArray(input.users)
      ? input.users.filter((user): user is string => typeof user === 'string')
      : [];
    return requestApp(
      baseUrl,
      options.token,
      `${path}/access`,
      {
        method: 'PUT',
        body: JSON.stringify({ accessMode, roles, users }),
      },
      APP_ACTION_TIMEOUT_MS,
      publicBaseUrl
    );
  }
  if (action === 'stop' || action === 'restart') {
    return requestApp(
      baseUrl,
      options.token,
      `${path}/${action}`,
      { method: 'POST' },
      APP_ACTION_TIMEOUT_MS,
      publicBaseUrl
    );
  }
  if (action === 'delete') {
    return requestApp(
      baseUrl,
      options.token,
      path,
      { method: 'DELETE' },
      APP_ACTION_TIMEOUT_MS,
      publicBaseUrl
    );
  }
  throw new AppApiError(
    'action 必须是 deploy / rollback / access / stop / restart / delete',
    400
  );
}
