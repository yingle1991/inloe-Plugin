import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import type { Context } from '@deepseek-ai/cordis';

import { SessionManager } from '../src/auth';
import { resolvePublicBaseUrl } from '../src/apps';
import { DEFAULT_SETTINGS, type SettingsUpdate } from '../src/config';
import { GatewayClient } from '../src/gateway';
import { MemoryStore } from '../src/memory';
import { registerRoutes, type GatewaySessionOptions } from '../src/routes';
import type { SettingsStore } from '../src/store';

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

interface Fixture {
  handlers: Map<string, Handler>;
  sessions: SessionManager;
  store: SettingsStore;
  response: () => {
    res: ServerResponse;
    headers: Map<string, string>;
    status: () => number;
    body: () => string;
  };
  request: (
    method: string,
    path: string,
    cookie?: string,
    body?: unknown
  ) => IncomingMessage;
}

function setup(
  options?: GatewaySessionOptions,
  memoryStore = new MemoryStore(() => undefined)
): Fixture {
  const handlers = new Map<string, Handler>();
  const ctx = {
    webServer: {
      register(route: { path: string; handler: Handler }) {
        handlers.set(route.path, route.handler);
      },
    },
  } as unknown as Context;
  let current = structuredClone(DEFAULT_SETTINGS);
  const store = {
    get current() {
      return current;
    },
    async update(patch: SettingsUpdate) {
      current = structuredClone(patch);
      return current;
    },
  } as unknown as SettingsStore;
  const connection = {
    requestRejection: () => undefined,
    authorizeIndex: () => true,
    authenticatedUrl: (baseUrl: string) => baseUrl,
  };
  const sessions = new SessionManager();
  registerRoutes(ctx, store, sessions, connection, memoryStore, options);
  return {
    handlers,
    sessions,
    store,
    response: () => {
      const headers = new Map<string, string>();
      let status = 0;
      let bodyValue: string | Buffer = '';
      const chunks: Buffer[] = [];
      const res = Object.assign(new EventEmitter(), {
        writableEnded: false,
        headersSent: false,
        destroyed: false,
        setHeader(name: string, value: string) {
          headers.set(name.toLowerCase(), value);
        },
        writeHead(code: number, extra?: Record<string, string>) {
          status = code;
          if (extra) {
            for (const [key, value] of Object.entries(extra)) {
              headers.set(key.toLowerCase(), String(value));
            }
          }
          res.headersSent = true;
          return res;
        },
        flushHeaders() {},
        write(chunk: string | Buffer) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          return true;
        },
        end(value?: string | Buffer) {
          if (value === undefined) {
            bodyValue = Buffer.concat(chunks).toString('utf8');
          } else {
            bodyValue = value;
          }
          res.writableEnded = true;
          return res;
        },
      });
      return {
        res: res as unknown as ServerResponse,
        headers,
        status: () => status,
        body: () => bodyValue as string,
      };
    },
    request: (method, path, cookie, body) => {
      const req =
        body === undefined
          ? ({} as IncomingMessage)
          : (Readable.from([
              JSON.stringify(body),
            ]) as unknown as IncomingMessage);
      req.method = method;
      req.url = path;
      req.headers = { host: 'localhost:3000', ...(cookie ? { cookie } : {}) };
      req.socket = { remoteAddress: '127.0.0.1' } as IncomingMessage['socket'];
      return req;
    },
  };
}

async function handle(
  fixture: Fixture,
  method: string,
  path: string,
  cookie?: string,
  body?: unknown
) {
  const handler = fixture.handlers.get(path.split('?')[0]);
  assert.ok(handler, `no handler for ${path}`);
  const output = fixture.response();
  await handler(fixture.request(method, path, cookie, body), output.res);
  return output;
}

function stubGatewayFetch(
  responder: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => responder(String(input), init)) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

const GATEWAY_LOGIN_OK = {
  ok: true,
  identity: {
    username: 'smokeadmin',
    user_id: 'u-1',
    name: '管理员',
    dept: '数科',
    role: 'analyst',
    tenant_id: 'tenant_001',
    project_id: 'project_001',
  },
  permissions: ['admin'],
  session: { token: 'gw-session-token', expires_in: 43200 },
};

test('routes use unique DSH paths and include public context', () => {
  const paths = new Set<string>();
  const ctx = {
    webServer: {
      register(route: { path: string }) {
        if (paths.has(route.path)) {
          throw new Error(`duplicate route: ${route.path}`);
        }
        paths.add(route.path);
      },
    },
  } as unknown as Context;
  let current = structuredClone(DEFAULT_SETTINGS);
  const store = {
    get current() {
      return current;
    },
    async update(patch: SettingsUpdate) {
      current = structuredClone(patch);
      return current;
    },
  } as unknown as SettingsStore;
  const connection = {
    requestRejection: () => undefined,
    authorizeIndex: () => true,
    authenticatedUrl: (baseUrl: string) => baseUrl,
  };

  registerRoutes(
    ctx,
    store,
    new SessionManager(),
    connection,
    new MemoryStore(() => undefined)
  );

  assert.deepEqual([...paths].sort(), [
    '/api/inloe/agents/projects',
    '/api/inloe/agents/projects/documents',
    '/api/inloe/agents/tasks',
    '/api/inloe/agents/tasks/approve',
    '/api/inloe/agents/tasks/cancel',
    '/api/inloe/agents/tasks/stream',
    '/api/inloe/agents/tasks/thinking',
    '/api/inloe/apps',
    '/api/inloe/apps/action',
    '/api/inloe/apps/detail',
    '/api/inloe/apps/logs',
    '/api/inloe/auth/logout',
    '/api/inloe/auth/session',
    '/api/inloe/branding',
    '/api/inloe/capabilities',
    '/api/inloe/context',
    '/api/inloe/gateway/skill',
    '/api/inloe/gateway/status',
    '/api/inloe/managed',
    '/api/inloe/memory',
    '/api/inloe/packages',
    '/api/inloe/packages/install',
    '/api/inloe/packages/refresh',
    '/api/inloe/packages/remove',
    '/api/inloe/packages/toggle',
    '/api/inloe/settings',
    '/inloe/auth/login',
    '/inloe/auth/meta',
    '/inloe/brand/icon.png',
  ]);
});

test('exact API routes enforce connection authentication', async () => {
  const handlers = new Map<string, Handler>();
  const ctx = {
    webServer: {
      register(route: { path: string; handler: Handler }) {
        handlers.set(route.path, route.handler);
      },
    },
  } as unknown as Context;
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  const connection = {
    requestRejection: () => 401,
    authorizeIndex: () => false,
    authenticatedUrl: (baseUrl: string) => baseUrl,
  };
  registerRoutes(
    ctx,
    store,
    new SessionManager(),
    connection,
    new MemoryStore(() => undefined)
  );

  for (const [path, method] of [
    ['/api/inloe/agents/projects', 'GET'],
    ['/api/inloe/agents/projects', 'POST'],
    ['/api/inloe/agents/projects/documents', 'GET'],
    ['/api/inloe/agents/projects/documents', 'POST'],
    ['/api/inloe/agents/tasks', 'GET'],
    ['/api/inloe/agents/tasks', 'POST'],
    ['/api/inloe/agents/tasks/approve', 'POST'],
    ['/api/inloe/agents/tasks/cancel', 'POST'],
    ['/api/inloe/agents/tasks/stream', 'GET'],
    ['/api/inloe/agents/tasks/thinking', 'GET'],
    ['/api/inloe/auth/session', 'GET'],
    ['/api/inloe/auth/logout', 'POST'],
    ['/api/inloe/branding', 'GET'],
    ['/api/inloe/branding', 'PUT'],
    ['/api/inloe/capabilities', 'GET'],
    ['/api/inloe/context', 'GET'],
    ['/api/inloe/settings', 'GET'],
    ['/api/inloe/settings', 'PUT'],
  ] as const) {
    const handler = handlers.get(path);
    assert.ok(handler, `no handler for ${path}`);
    let status = 0;
    let body = '';
    const res = {
      writableEnded: false,
      setHeader() {},
      writeHead(code: number) {
        status = code;
        return res;
      },
      end(value?: string) {
        body = value ?? '';
        res.writableEnded = true;
        return res;
      },
    } as unknown as ServerResponse & { writableEnded: boolean };
    await handler(
      {
        method,
        url: path,
        headers: { host: 'localhost:3000' },
      } as IncomingMessage,
      res
    );
    assert.equal(status, 401, `${method} ${path}`);
    assert.match(body, /需要登录/);
  }
});

test('login delegates credentials to the auth service and issues a session', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  let receivedBody:
    | { username?: string; password?: string; app?: string }
    | undefined;
  const restore = stubGatewayFetch((url, init) => {
    assert.equal(url, 'http://127.0.0.1:18081/api/auth/token/login');
    receivedBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify(GATEWAY_LOGIN_OK), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/inloe/auth/login',
      undefined,
      {
        username: 'smokeadmin',
        password: 'SmokePass123!',
      }
    );
    assert.equal(output.status(), 200);
    assert.deepEqual(receivedBody, {
      username: 'smokeadmin',
      password: 'SmokePass123!',
      app: 'inloe',
    });
    assert.match(output.body(), /"redirectUrl":"http:\/\/localhost:3000\/"/);
    const cookie = output.headers.get('set-cookie');
    assert.ok(cookie);
    assert.match(cookie, /^inloe-session=/);
    const entries = fixture.sessions.entries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].session.username, 'smokeadmin');
    assert.equal(entries[0].session.tenantId, 'tenant_001');
    assert.equal(entries[0].session.projectId, 'project_001');
    assert.deepEqual(entries[0].session.permissions, ['admin']);
    assert.equal(entries[0].session.gatewayToken, 'gw-session-token');
    assert.equal(entries[0].session.expiresAt > Date.now(), true);
  } finally {
    restore();
  }
});

test('login persists the gateway session for local tools when enabled', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'inloe-handoff-'));
  const file = join(directory, 'zc-gateway.session.json');
  const fixture = setup({
    persistGatewayToken: true,
    gatewaySessionFile: file,
  });
  fixture.store.current.login.enabled = true;
  const seen: string[] = [];
  const restore = stubGatewayFetch((url) => {
    seen.push(url);
    if (url.endsWith('/api/auth/token/logout')) {
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(GATEWAY_LOGIN_OK), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/inloe/auth/login',
      undefined,
      {
        username: 'smokeadmin',
        password: 'SmokePass123!',
      }
    );
    assert.equal(output.status(), 200);
    const persisted = JSON.parse(readFileSync(file, 'utf8')) as {
      url: string;
      token: string;
      expires_at: number;
    };
    assert.equal(persisted.url, 'http://127.0.0.1:8710');
    assert.equal(persisted.token, 'gw-session-token');
    assert.equal(persisted.expires_at > Date.now() / 1000, true);

    const cookie = output.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const logout = await handle(
      fixture,
      'POST',
      '/api/inloe/auth/logout',
      cookie
    );
    assert.equal(logout.status(), 200);
    assert.equal(existsSync(file), false);
    assert.deepEqual(
      seen.filter((url) => url.endsWith('/login') || url.endsWith('/logout')),
      [
        'http://127.0.0.1:18081/api/auth/token/login',
        'http://127.0.0.1:18081/api/auth/token/logout',
      ]
    );
  } finally {
    restore();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('gateway rejections surface as login errors with throttling', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify({ ok: false, error: 'bad_credentials' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const output = await handle(
      fixture,
      'POST',
      '/inloe/auth/login',
      undefined,
      {
        username: 'smokeadmin',
        password: 'wrong',
      }
    );
    assert.equal(output.status(), 401);
    assert.match(output.body(), /用户名或密码错误/);
  } finally {
    restore();
  }
});

test('unreachable auth service fails closed with 502', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const restore = stubGatewayFetch(() => {
    throw new Error('network down');
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/inloe/auth/login',
      undefined,
      {
        username: 'smokeadmin',
        password: 'SmokePass123!',
      }
    );
    assert.equal(output.status(), 502);
    assert.match(output.body(), /认证服务不可用/);
  } finally {
    restore();
  }
});

test('viewers can read context but cannot manage settings', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const { res, headers } = fixture.response();
  fixture.sessions.issue(
    res,
    { username: 'smokeviewer', role: 'business_user', permissions: ['viewer'] },
    3600
  );
  const cookie = headers.get('set-cookie')?.split(';')[0];

  const context = await handle(fixture, 'GET', '/api/inloe/context', cookie);
  assert.equal(context.status(), 200);
  assert.match(context.body(), /"brandName":"Inloe"/);
  assert.equal(context.body().includes('8710'), false);
  assert.equal(context.body().includes('18081'), false);

  const settings = await handle(fixture, 'GET', '/api/inloe/settings', cookie);
  assert.equal(settings.status(), 403);
  assert.match(settings.body(), /需要网关管理员权限/);

  const branding = await handle(fixture, 'GET', '/api/inloe/branding', cookie);
  assert.equal(branding.status(), 200);
  assert.match(branding.body(), /"brandName":"Inloe"/);

  const saved = await handle(fixture, 'PUT', '/api/inloe/branding', cookie, {
    sidebar: {
      ...fixture.store.current.sidebar,
      brandName: '迎乐品牌',
      logoUrl: '/inloe/brand/icon.png',
    },
  });
  assert.equal(saved.status(), 403);
  assert.equal(fixture.store.current.sidebar.brandName, 'Inloe');
  assert.equal(fixture.store.current.login.title, '登录 Inloe');

  const adminResponse = fixture.response();
  fixture.sessions.issue(
    adminResponse.res,
    { username: 'smokeadmin', role: 'admin', permissions: ['admin'] },
    3600
  );
  const adminCookie = adminResponse.headers.get('set-cookie')?.split(';')[0];
  const adminSaved = await handle(
    fixture,
    'PUT',
    '/api/inloe/branding',
    adminCookie,
    {
      sidebar: {
        ...fixture.store.current.sidebar,
        brandName: '迎乐品牌',
        logoUrl: '/inloe/brand/icon.png',
      },
    }
  );
  assert.equal(adminSaved.status(), 200);
  assert.match(adminSaved.body(), /"brandName":"迎乐品牌"/);
  assert.equal(fixture.store.current.sidebar.brandName, '迎乐品牌');
  assert.equal(fixture.store.current.login.title, '登录 Inloe');

  const badBranding = await handle(
    fixture,
    'PUT',
    '/api/inloe/branding',
    adminCookie,
    { sidebar: { ...fixture.store.current.sidebar, brandName: '' } }
  );
  assert.equal(badBranding.status(), 400);

  fixture.sessions.clear();
  const anonymous = await handle(fixture, 'GET', '/api/inloe/branding');
  assert.equal(anonymous.status(), 401);
});

test('session endpoint reports gateway identity to the client', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const { res, headers } = fixture.response();
  fixture.sessions.issue(
    res,
    {
      username: 'smokeadmin',
      name: '管理员',
      dept: '数科',
      role: 'analyst',
      permissions: ['admin'],
      gatewayToken: 'gw-token',
    },
    3600
  );
  const cookie = headers.get('set-cookie')?.split(';')[0];
  const output = await handle(
    fixture,
    'GET',
    '/api/inloe/auth/session',
    cookie
  );
  assert.equal(output.status(), 200);
  assert.match(output.body(), /"username":"smokeadmin"/);
  assert.match(output.body(), /"name":"管理员"/);
  assert.match(output.body(), /"permissions":\["admin"\]/);
  assert.equal(output.body().includes('gw-token'), false);
});

test('memory endpoints proxy the gateway and cache per user', async () => {
  const requests: Array<{
    url: string;
    method: string;
    auth: string;
    body?: unknown;
  }> = [];
  const memoryStore = new MemoryStore(
    () => new GatewayClient('http://127.0.0.1:8710')
  );
  const fixture = setup(undefined, memoryStore);
  fixture.store.current.login.enabled = true;
  const { res, headers } = fixture.response();
  fixture.sessions.issue(
    res,
    {
      username: 'smokeadmin',
      permissions: ['admin'],
      gatewayToken: 'gw-token',
    },
    3600
  );
  const cookie = headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const gatewayMemory = {
    enabled: true,
    entries: [
      {
        id: 'a1',
        text: '偏好简洁回答',
        created_at: '2026-10-30T10:00:00',
        updated_at: '2026-10-30T10:00:00',
      },
    ],
  };
  const restore = stubGatewayFetch((url, init) => {
    requests.push({
      url,
      method: init?.method ?? 'GET',
      auth: String(
        (init?.headers as Record<string, string> | undefined)?.Authorization ??
          ''
      ),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (url.endsWith('/memory/v1/clear')) {
      return new Response(JSON.stringify({ enabled: true, entries: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(gatewayMemory), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const got = await handle(fixture, 'GET', '/api/inloe/memory', cookie);
    assert.equal(got.status(), 200);
    assert.match(got.body(), /"text":"偏好简洁回答"/);
    assert.equal(requests[0].url, 'http://127.0.0.1:8710/memory/v1/get');
    assert.equal(requests[0].auth, 'Bearer gw-token');

    const put = await handle(fixture, 'PUT', '/api/inloe/memory', cookie, {
      enabled: false,
      entries: [{ id: 'a1', text: '新记忆' }],
    });
    assert.equal(put.status(), 200);
    assert.ok(requests[1].url.endsWith('/memory/v1/set'));
    assert.deepEqual(requests[1].body, {
      enabled: false,
      entries: [{ id: 'a1', text: '新记忆', source: 'manual' }],
    });

    const del = await handle(fixture, 'DELETE', '/api/inloe/memory', cookie);
    assert.equal(del.status(), 200);
    assert.ok(requests[2].url.endsWith('/memory/v1/clear'));

    const count = requests.length;
    const cached = await handle(fixture, 'GET', '/api/inloe/memory', cookie);
    assert.equal(cached.status(), 200);
    assert.equal(requests.length, count, '新鲜缓存不应再次请求网关');
  } finally {
    restore();
  }
});

test('memory endpoints require a gateway-bound session and validate payloads', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const { res, headers } = fixture.response();
  fixture.sessions.issue(
    res,
    { username: 'smokeadmin', permissions: ['admin'] },
    3600
  );
  const cookie = headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);

  const got = await handle(fixture, 'GET', '/api/inloe/memory', cookie);
  assert.equal(got.status(), 401);
  assert.match(got.body(), /会话未关联网关/);

  fixture.sessions.clear();
  const { res: res2, headers: headers2 } = fixture.response();
  fixture.sessions.issue(
    res2,
    {
      username: 'smokeadmin',
      permissions: ['admin'],
      gatewayToken: 'gw-token',
    },
    3600
  );
  const cookie2 = headers2.get('set-cookie')?.split(';')[0];
  assert.ok(cookie2);

  const badEnabled = await handle(
    fixture,
    'PUT',
    '/api/inloe/memory',
    cookie2,
    { enabled: 'yes', entries: [] }
  );
  assert.equal(badEnabled.status(), 400);
  assert.match(badEnabled.body(), /enabled 必须是布尔值/);

  const badEntries = await handle(
    fixture,
    'PUT',
    '/api/inloe/memory',
    cookie2,
    { enabled: true, entries: 'not-an-array' }
  );
  assert.equal(badEntries.status(), 400);
  assert.match(badEntries.body(), /entries 必须是数组/);

  const longText = await handle(fixture, 'PUT', '/api/inloe/memory', cookie2, {
    enabled: true,
    entries: [{ text: '长'.repeat(501) }],
  });
  assert.equal(longText.status(), 400);
  assert.match(longText.body(), /不能超过 500 字/);
});

test('login meta reports whether the backend gates pages', async () => {
  const fixture = setup();
  const output = await handle(fixture, 'GET', '/inloe/auth/meta');
  assert.equal(output.status(), 200);
  const payload = JSON.parse(output.body()) as {
    success: boolean;
    data: { login: { enabled: boolean }; pageGate: boolean };
  };
  assert.equal(payload.success, true);
  assert.equal(payload.data.login.enabled, false);
  assert.equal(payload.data.pageGate, true);
});

test('brand icon is served same-origin without a session', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const output = await handle(fixture, 'GET', '/inloe/brand/icon.png');
  assert.equal(output.headers.get('content-type'), 'image/png');
  const icon = output.body() as unknown as Buffer;
  assert.equal(icon.subarray(0, 4).toString('hex'), '89504e47');
  assert.ok(icon.length > 1024, '内置品牌图标不应为空');
});

test('capabilities route reuses the INLOE-DSH gateway digital employee catalog', async () => {
  const fixture = setup();
  const originalUrl = process.env.INLOE_DSH_GATEWAY_URL;
  const originalTenant = process.env.INLOE_DSH_TENANT_ID;
  process.env.INLOE_DSH_GATEWAY_URL = 'http://127.0.0.1:8090';
  process.env.INLOE_DSH_TENANT_ID = 'tenant_001';
  let seenUrl = '';
  let seenTenant = '';
  const restore = stubGatewayFetch((url, init) => {
    seenUrl = url;
    const headers = new Headers(init?.headers);
    seenTenant = headers.get('x-inloe-tenant') ?? '';
    return new Response(
      JSON.stringify({
        profiles: [
          {
            agentProfile: 'bbmg-bid-outline',
            family: 'bbmg',
            toolAllowlist: ['inloe_result_submit'],
            taskType: 'bbmg-bid-outline',
            label: '标书标题树解析',
            schemaVersion: 'bbmg-bid-outline/v1',
            promptVersion: 'bbmg-bid-outline/prompt-v1',
            app: 'outline',
          },
          {
            agentProfile: 'sol-legal-contract-assistant',
            family: 'solution',
            domain: 'general',
            toolAllowlist: ['inloe_result_submit'],
            taskType: 'sol-legal-contract-assistant',
            label: '企业法律合同审查助手',
            schemaVersion: 'sol-legal-contract-assistant/v1',
            promptVersion: 'sol-legal-contract-assistant/prompt-v1',
            templateId: 'legal_contract_assistant',
            industry: '法律 / 合同 / 合规',
            role: '企业合同风险审查顾问',
            demoQuestions: ['帮我审查这份采购合同有哪些风险。'],
            knowledgeBase: {
              provider: 'qianfan',
              mode: 'only',
              knowledgebaseIds: ['kb-legal-001'],
            },
            skills: [
              {
                skillId: '合同风险审查',
                dshName: 'legal-contract-review',
                name: '合同风险审查 Skill',
                description: '面向法律 / 合同 / 合规场景的合同风险审查能力。',
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(fixture, 'GET', '/api/inloe/capabilities');
    assert.equal(output.status(), 200);
    assert.equal(seenUrl, 'http://127.0.0.1:8090/internal/agent/profiles');
    assert.equal(seenTenant, 'tenant_001');
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: {
        configured: boolean;
        gatewayUrl: string;
        profiles: Array<{
          agentProfile: string;
          family: string;
          domain?: string;
          templateId?: string;
          industry?: string;
          demoQuestions?: string[];
          knowledgeBase?: {
            provider: string;
            mode: string;
            knowledgebaseIds: string[];
          };
          skills?: Array<{
            skillId: string;
            name: string;
            description: string;
            dshName?: string;
          }>;
        }>;
      };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.configured, true);
    assert.equal(payload.data.gatewayUrl, 'http://127.0.0.1:8090');
    assert.equal(payload.data.profiles[0].agentProfile, 'bbmg-bid-outline');
    assert.equal(payload.data.profiles[0].family, 'bbmg');
    const solution = payload.data.profiles[1];
    assert.equal(solution.agentProfile, 'sol-legal-contract-assistant');
    assert.equal(solution.family, 'solution');
    assert.equal(solution.domain, 'general');
    assert.equal(solution.templateId, 'legal_contract_assistant');
    assert.equal(solution.industry, '法律 / 合同 / 合规');
    assert.deepEqual(solution.demoQuestions, [
      '帮我审查这份采购合同有哪些风险。',
    ]);
    assert.deepEqual(solution.knowledgeBase, {
      provider: 'qianfan',
      mode: 'only',
      knowledgebaseIds: ['kb-legal-001'],
    });
    assert.equal(solution.skills?.[0].skillId, '合同风险审查');
    assert.equal(solution.skills?.[0].dshName, 'legal-contract-review');
  } finally {
    restore();
    if (originalUrl === undefined) delete process.env.INLOE_DSH_GATEWAY_URL;
    else process.env.INLOE_DSH_GATEWAY_URL = originalUrl;
    if (originalTenant === undefined) delete process.env.INLOE_DSH_TENANT_ID;
    else process.env.INLOE_DSH_TENANT_ID = originalTenant;
  }
});

test('capabilities route falls back to Java catalog with the session token when env is unset', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const originalUrl = process.env.INLOE_DSH_GATEWAY_URL;
  delete process.env.INLOE_DSH_GATEWAY_URL;
  let seenUrl = '';
  let seenAuth = '';
  const restore = stubGatewayFetch((url, init) => {
    seenUrl = url;
    seenAuth = new Headers(init?.headers).get('authorization') ?? '';
    return new Response(
      JSON.stringify({
        profiles: [
          {
            agentProfile: 'inloe-app-builder',
            family: 'app-workshop',
            domain: 'general',
            toolAllowlist: ['inloe_app_deploy'],
            label: '应用工坊工程师',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(
      fixture,
      'GET',
      '/api/inloe/capabilities',
      cookie
    );
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: {
        configured: boolean;
        profiles: Array<{ agentProfile: string; family: string }>;
      };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.configured, true);
    assert.equal(payload.data.profiles[0].agentProfile, 'inloe-app-builder');
    assert.equal(payload.data.profiles[0].family, 'app-workshop');
    assert.equal(seenUrl, 'http://127.0.0.1:18081/api/digital-employees');
    assert.equal(seenAuth, 'Bearer java-token');
  } finally {
    restore();
    if (originalUrl !== undefined)
      process.env.INLOE_DSH_GATEWAY_URL = originalUrl;
  }
});

test('capabilities route reports unconfigured gateway without calling fetch', async () => {
  const fixture = setup();
  const originalUrl = process.env.INLOE_DSH_GATEWAY_URL;
  delete process.env.INLOE_DSH_GATEWAY_URL;
  const restore = stubGatewayFetch(() => {
    throw new Error('fetch should not be called');
  });
  try {
    const output = await handle(fixture, 'GET', '/api/inloe/capabilities');
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: { configured: boolean; profiles: unknown[] };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.configured, false);
    assert.deepEqual(payload.data.profiles, []);
  } finally {
    restore();
    if (originalUrl !== undefined)
      process.env.INLOE_DSH_GATEWAY_URL = originalUrl;
  }
});

test('capabilities route rejects gateway responses without profiles', async () => {
  const fixture = setup();
  const originalUrl = process.env.INLOE_DSH_GATEWAY_URL;
  process.env.INLOE_DSH_GATEWAY_URL = 'http://127.0.0.1:8090';
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify({ error: { message: 'missing profiles' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const output = await handle(fixture, 'GET', '/api/inloe/capabilities');
    assert.equal(output.status(), 502);
    assert.match(output.body(), /缺少 profiles/);
  } finally {
    restore();
    if (originalUrl === undefined) delete process.env.INLOE_DSH_GATEWAY_URL;
    else process.env.INLOE_DSH_GATEWAY_URL = originalUrl;
  }
});

const AGENT_PROFILES = [
  {
    agentProfile: 'sol-legal-contract-assistant',
    family: 'solution',
    domain: 'general',
    toolAllowlist: ['inloe_result_submit'],
    taskType: 'sol-legal-contract-assistant',
    label: '企业法律合同审查助手',
    demoQuestions: ['帮我审查这份采购合同有哪些风险。'],
  },
  {
    agentProfile: 'bid-analysis',
    family: 'standard',
    domain: 'procurement',
    toolAllowlist: ['inloe_result_submit'],
    taskType: null,
    label: '招标文件解析',
  },
  {
    agentProfile: 'inloe-app-builder',
    family: 'app-workshop',
    domain: 'general',
    toolAllowlist: ['inloe_app_deploy'],
    taskType: 'inloe-app-builder',
    label: '应用工坊工程师',
  },
];

function agentSession(fixture: Fixture, identity: Record<string, unknown>) {
  const { res, headers } = fixture.response();
  fixture.sessions.issue(
    res,
    {
      username: 'smokeadmin',
      role: 'ADMIN',
      permissions: ['admin'],
      gatewayToken: 'java-token',
      tenantId: 'tenant_001',
      projectId: 'project_001',
      ...identity,
    },
    3600
  );
  return headers.get('set-cookie')?.split(';')[0];
}

function withAgentGateway(responder: (url: string, init?: RequestInit) => Response) {
  const originalUrl = process.env.INLOE_DSH_GATEWAY_URL;
  process.env.INLOE_DSH_GATEWAY_URL = 'http://127.0.0.1:8090';
  const restore = stubGatewayFetch((url, init) => {
    if (url === 'http://127.0.0.1:8090/internal/agent/profiles') {
      return new Response(JSON.stringify({ profiles: AGENT_PROFILES }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return responder(url, init);
  });
  return () => {
    restore();
    if (originalUrl === undefined) delete process.env.INLOE_DSH_GATEWAY_URL;
    else process.env.INLOE_DSH_GATEWAY_URL = originalUrl;
  };
}

test('agent task route creates a general solution task through Java API with bearer token', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, { tenantId: 'tenant_009' });
  const calls: Array<{
    url: string;
    method?: string;
    auth: string;
    body?: Record<string, unknown>;
  }> = [];
  const restore = withAgentGateway((url, init) => {
    calls.push({
      url,
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
      body:
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    return new Response(
      JSON.stringify({
        taskId: 'task_sol_1',
        state: 'QUEUED',
        replayed: false,
        eventsUrl: '/api/tasks/task_sol_1/events',
      }),
      { status: 202, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      {
        agentProfile: 'sol-legal-contract-assistant',
        requirements: '帮我审查这份采购合同有哪些风险。',
        projectId: 'must_be_ignored',
        clientRequestId: 'plugin-req-1',
      }
    );
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: { taskId: string; state: string };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.taskId, 'task_sol_1');
    assert.equal(payload.data.state, 'QUEUED');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:18081/api/tasks');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].auth, 'Bearer java-token');
    assert.deepEqual(calls[0].body, {
      tenantId: 'tenant_009',
      taskType: 'sol-legal-contract-assistant',
      agentProfile: 'sol-legal-contract-assistant',
      clientRequestId: 'plugin-req-1',
      input: { requirements: '帮我审查这份采购合同有哪些风险。' },
      context: { approvalRequired: false },
    });
    assert.equal('projectId' in (calls[0].body ?? {}), false);
  } finally {
    restore();
  }
});

test('agent task route requires projectId for procurement profiles and maps standard task types', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, { projectId: '' });
  const bodies: Array<Record<string, unknown>> = [];
  const restore = withAgentGateway((url, init) => {
    if (url === 'http://127.0.0.1:18081/api/tasks') {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ taskId: 'task_std_1', state: 'QUEUED' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const missing = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      { agentProfile: 'bid-analysis', requirements: '解析招标文件' }
    );
    assert.equal(missing.status(), 400);
    assert.match(missing.body(), /需要招采项目编号/);
    assert.equal(bodies.length, 0);

    const created = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      {
        agentProfile: 'bid-analysis',
        requirements: '解析招标文件',
        projectId: 'project_002',
      }
    );
    assert.equal(created.status(), 200);
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].projectId, 'project_002');
    assert.equal(bodies[0].taskType, 'BID_DOCUMENT_ANALYSIS');
    assert.equal(bodies[0].tenantId, 'tenant_001');
    assert.ok(typeof bodies[0].clientRequestId === 'string');
  } finally {
    restore();
  }
});

test('agent task route rejects unknown profiles and missing gateway sessions', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  let javaTaskCalled = false;
  const restore = withAgentGateway(() => {
    javaTaskCalled = true;
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const unknown = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      { agentProfile: 'not-exists', requirements: '测试' }
    );
    assert.equal(unknown.status(), 400);
    assert.match(unknown.body(), /未找到数字员工/);
    assert.equal(javaTaskCalled, false);
  } finally {
    restore();
  }

  const noTokenCookie = agentSession(fixture, { gatewayToken: undefined });
  const restoreNoToken = withAgentGateway(() => {
    javaTaskCalled = true;
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const denied = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      noTokenCookie,
      { agentProfile: 'sol-legal-contract-assistant', requirements: '测试' }
    );
    assert.equal(denied.status(), 401);
    assert.match(denied.body(), /会话未关联网关/);
    assert.equal(javaTaskCalled, false);
  } finally {
    restoreNoToken();
  }
});

test('agent task query and cancel routes proxy Java task endpoints', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{
    url: string;
    method?: string;
    auth: string;
  }> = [];
  const restore = withAgentGateway((url, init) => {
    calls.push({
      url,
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
    });
    if (url === 'http://127.0.0.1:18081/api/tasks/task_abc') {
      return new Response(
        JSON.stringify({
          taskId: 'task_abc',
          state: 'COMPLETED',
          result: { summary: 'ok' },
          events: [{ type: 'TASK_COMPLETED', at: '2026-12-25T00:00:00Z' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'http://127.0.0.1:18081/api/tasks/task_abc/cancel') {
      return new Response(
        JSON.stringify({ taskId: 'task_abc', state: 'CANCELLED' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'not found' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const handler = fixture.handlers.get('/api/inloe/agents/tasks');
    assert.ok(handler);
    const output = fixture.response();
    await handler(
      fixture.request(
        'GET',
        '/api/inloe/agents/tasks?taskId=task_abc',
        cookie
      ),
      output.res
    );
    assert.equal(output.status(), 200);
    const detail = JSON.parse(output.body()) as {
      success: boolean;
      data: { taskId: string; state: string; result: { summary: string } };
    };
    assert.equal(detail.success, true);
    assert.equal(detail.data.taskId, 'task_abc');
    assert.equal(detail.data.state, 'COMPLETED');
    assert.equal(detail.data.result.summary, 'ok');

    const cancel = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks/cancel',
      cookie,
      { taskId: 'task_abc' }
    );
    assert.equal(cancel.status(), 200);
    assert.match(cancel.body(), /"state":"CANCELLED"/);

    const badTask = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks/cancel',
      cookie,
      { taskId: '../task_abc' }
    );
    assert.equal(badTask.status(), 400);
    assert.match(badTask.body(), /任务编号格式无效/);

    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url} ${call.auth}`),
      [
        'GET http://127.0.0.1:18081/api/tasks/task_abc Bearer java-token',
        'POST http://127.0.0.1:18081/api/tasks/task_abc/cancel Bearer java-token',
      ]
    );
  } finally {
    restore();
  }
});

test('agent task route surfaces Java API rejection messages', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const restore = withAgentGateway(
    () =>
      new Response(
        JSON.stringify({
          error: { code: 'FORBIDDEN', message: '无权访问该任务' },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
  );
  try {
    const output = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      {
        agentProfile: 'sol-legal-contract-assistant',
        requirements: '审查合同',
      }
    );
    assert.equal(output.status(), 403);
    assert.match(output.body(), /无权访问该任务/);
  } finally {
    restore();
  }
});

test('agent project route proxies Java project summaries with keyword and auth', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{ url: string; auth: string }> = [];
  const restore = withAgentGateway((url, init) => {
    calls.push({
      url,
      auth: new Headers(init?.headers).get('authorization') ?? '',
    });
    return new Response(
      JSON.stringify({
        items: [
          {
            projectId: 'project_001',
            name: '办公设备采购',
            stageLabel: '投标中',
            documentCount: 2,
          },
        ],
        total: 1,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/projects?keyword=%E6%8B%9B%E6%A0%87',
      cookie
    );
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: { items: Array<{ projectId: string; name: string }>; total: number };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.total, 1);
    assert.equal(payload.data.items[0].projectId, 'project_001');
    assert.equal(payload.data.items[0].name, '办公设备采购');
    assert.equal(
      calls[0].url,
      'http://127.0.0.1:18081/api/projects?limit=200&keyword=%E6%8B%9B%E6%A0%87'
    );
    assert.equal(calls[0].auth, 'Bearer java-token');

    const tooLong = await handle(
      fixture,
      'GET',
      `/api/inloe/agents/projects?keyword=${'长'.repeat(65)}`,
      cookie
    );
    assert.equal(tooLong.status(), 400);
    assert.match(tooLong.body(), /项目关键词不能超过 64 个字符/);
    assert.equal(calls.length, 1);
  } finally {
    restore();
  }
});

test('agent project create and document routes proxy Java project endpoints', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{
    url: string;
    method?: string;
    auth: string;
    contentType: string;
    body?: string;
  }> = [];
  const restore = withAgentGateway((url, init) => {
    const rawBody =
      typeof init?.body === 'string'
        ? init.body
        : init?.body instanceof Uint8Array
          ? Buffer.from(init.body).toString('utf8')
          : undefined;
    calls.push({
      url,
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
      contentType: new Headers(init?.headers).get('content-type') ?? '',
      body: rawBody,
    });
    if (url === 'http://127.0.0.1:18081/api/projects') {
      return new Response(
        JSON.stringify({
          projectId: 'project_new',
          name: '新项目',
          stage: 'tender',
          bidderRole: 'TENDERER',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/projects/project_001/documents')) {
      if (init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            documentId: 'doc_new',
            projectId: 'project_001',
            kind: 'bid',
            filename: '投标文件.docx',
            parseStatus: 'PARSED',
            blockCount: 3,
            subject: '测试投标人',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              documentId: 'doc_1',
              projectId: 'project_001',
              kind: 'bid',
              filename: '已有投标文件.docx',
              parseStatus: 'PARSED',
              blockCount: 5,
            },
          ],
          total: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  try {
    const created = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/projects',
      cookie,
      { name: ' 新项目 ', code: ' X-1 ' }
    );
    assert.equal(created.status(), 200);
    const createdPayload = JSON.parse(created.body()) as {
      success: boolean;
      data: { projectId: string; name: string };
    };
    assert.equal(createdPayload.success, true);
    assert.equal(createdPayload.data.projectId, 'project_new');
    assert.equal(createdPayload.data.name, '新项目');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].auth, 'Bearer java-token');
    assert.equal(calls[0].contentType, 'application/json');
    assert.deepEqual(JSON.parse(calls[0].body ?? '{}'), {
      name: '新项目',
      code: 'X-1',
      bidderRole: 'TENDERER',
    });

    const missingName = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/projects',
      cookie,
      { name: '  ' }
    );
    assert.equal(missingName.status(), 400);
    assert.match(missingName.body(), /项目名称不能为空/);

    const docs = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/projects/documents?projectId=project_001&kind=bid',
      cookie
    );
    assert.equal(docs.status(), 200);
    const docsPayload = JSON.parse(docs.body()) as {
      success: boolean;
      data: { items: Array<{ documentId: string }>; total: number };
    };
    assert.equal(docsPayload.success, true);
    assert.equal(docsPayload.data.total, 1);
    assert.equal(docsPayload.data.items[0].documentId, 'doc_1');
    assert.equal(
      calls[1].url,
      'http://127.0.0.1:18081/api/projects/project_001/documents?kind=bid'
    );
    assert.equal(calls[1].auth, 'Bearer java-token');

    const badProject = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/projects/documents?projectId=../escape&kind=bid',
      cookie
    );
    assert.equal(badProject.status(), 400);
    assert.match(badProject.body(), /项目编号格式无效/);
    assert.equal(calls.length, 2);

    const handler = fixture.handlers.get('/api/inloe/agents/projects/documents');
    assert.ok(handler);
    const output = fixture.response();
    const raw = '--b\r\nContent-Disposition: form-data; name="file"; filename="a.docx"\r\n\r\nDATA\r\n--b--\r\n';
    const uploadReq = Readable.from([Buffer.from(raw)]) as unknown as IncomingMessage;
    uploadReq.method = 'POST';
    uploadReq.url =
      '/api/inloe/agents/projects/documents?projectId=project_001&kind=bid&subject=%E6%B5%8B%E8%AF%95%E6%8A%95%E6%A0%87%E4%BA%BA';
    uploadReq.headers = {
      host: 'localhost:3000',
      cookie: cookie ?? '',
      'content-type': 'multipart/form-data; boundary=b',
    };
    uploadReq.socket = { remoteAddress: '127.0.0.1' } as IncomingMessage['socket'];
    await handler(uploadReq, output.res);
    assert.equal(output.status(), 200);
    const uploadPayload = JSON.parse(output.body()) as {
      success: boolean;
      data: { documentId: string; parseStatus: string; blockCount: number };
    };
    assert.equal(uploadPayload.success, true);
    assert.equal(uploadPayload.data.documentId, 'doc_new');
    assert.equal(uploadPayload.data.parseStatus, 'PARSED');
    assert.equal(uploadPayload.data.blockCount, 3);
    assert.equal(calls[2].method, 'POST');
    assert.equal(
      calls[2].url,
      'http://127.0.0.1:18081/api/projects/project_001/documents?kind=bid&subject=%E6%B5%8B%E8%AF%95%E6%8A%95%E6%A0%87%E4%BA%BA'
    );
    assert.equal(
      calls[2].contentType,
      'multipart/form-data; boundary=b'
    );
    assert.equal(calls[2].auth, 'Bearer java-token');
    assert.equal(calls[2].body, raw);
  } finally {
    restore();
  }
});

test('agent approval and thinking routes proxy Java endpoints and validate input', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{
    url: string;
    method?: string;
    auth: string;
    body?: Record<string, unknown>;
  }> = [];
  const restore = withAgentGateway((url, init) => {
    calls.push({
      url,
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
      body:
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    if (url === 'http://127.0.0.1:18081/api/tasks/task_abc/approve') {
      return new Response(
        JSON.stringify({ ok: true, taskId: 'task_abc', decision: 'approve' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'http://127.0.0.1:18081/api/tasks/task_abc/thinking') {
      return new Response(
        JSON.stringify({
          entries: [{ turn: 1, step: 2, text: '先读取招标文件' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'not found' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const approved = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks/approve',
      cookie,
      {
        taskId: 'task_abc',
        approvalId: 'apr_1',
        decision: 'approve',
        reason: '  同意继续  ',
      }
    );
    assert.equal(approved.status(), 200);
    assert.match(approved.body(), /"ok":true/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].auth, 'Bearer java-token');
    assert.deepEqual(calls[0].body, {
      approvalId: 'apr_1',
      decision: 'approve',
      reason: '同意继续',
    });

    const thinking = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/tasks/thinking?taskId=task_abc',
      cookie
    );
    assert.equal(thinking.status(), 200);
    assert.match(thinking.body(), /"text":"先读取招标文件"/);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, 'GET');
    assert.equal(
      calls[1].url,
      'http://127.0.0.1:18081/api/tasks/task_abc/thinking'
    );

    const badDecision = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks/approve',
      cookie,
      { taskId: 'task_abc', approvalId: 'apr_1', decision: 'maybe' }
    );
    assert.equal(badDecision.status(), 400);
    assert.match(badDecision.body(), /审批结论必须是 approve 或 reject/);
    assert.equal(calls.length, 2);

    const longReason = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks/approve',
      cookie,
      {
        taskId: 'task_abc',
        approvalId: 'apr_1',
        decision: 'reject',
        reason: '长'.repeat(2001),
      }
    );
    assert.equal(longReason.status(), 400);
    assert.match(longReason.body(), /审批意见不能超过 2000 个字符/);
    assert.equal(calls.length, 2);
  } finally {
    restore();
  }
});

function sseResponse(text: string): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }
  );
}

test('agent stream route proxies upstream server-sent events and surfaces errors', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{ url: string; auth: string; accept: string }> = [];
  const payload =
    'event: update\ndata: {"taskId":"task_live","state":"RUNNING","lastEventLabel":"调用工具"}\n\nevent: done\ndata: {"ok":true}\n\n';
  const restore = withAgentGateway((url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      auth: headers.get('authorization') ?? '',
      accept: headers.get('accept') ?? '',
    });
    return sseResponse(payload);
  });
  try {
    const output = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/tasks/stream?taskId=task_live',
      cookie
    );
    assert.equal(output.status(), 200);
    assert.match(
      output.headers.get('content-type') ?? '',
      /text\/event-stream/
    );
    assert.match(output.body(), /event: update/);
    assert.match(output.body(), /"lastEventLabel":"调用工具"/);
    assert.match(output.body(), /event: done/);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'http://127.0.0.1:18081/api/tasks/task_live/stream'
    );
    assert.equal(calls[0].auth, 'Bearer java-token');
    assert.equal(calls[0].accept, 'text/event-stream');
  } finally {
    restore();
  }

  const restoreError = withAgentGateway(
    () =>
      new Response(
        JSON.stringify({ error: { message: '无权访问该任务' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
  );
  try {
    const denied = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/tasks/stream?taskId=task_live',
      cookie
    );
    assert.equal(denied.status(), 403);
    assert.match(denied.body(), /无权访问该任务/);

    const badTask = await handle(
      fixture,
      'GET',
      '/api/inloe/agents/tasks/stream?taskId=../bad',
      cookie
    );
    assert.equal(badTask.status(), 400);
    assert.match(badTask.body(), /任务编号格式无效/);
  } finally {
    restoreError();
  }
});

test('app public base URL falls back to platform web origin when env is unset', () => {
  const originalBase = process.env.INLOE_APP_PUBLIC_BASE_URL;
  delete process.env.INLOE_APP_PUBLIC_BASE_URL;
  try {
    assert.equal(
      resolvePublicBaseUrl({
        authUrl: 'http://127.0.0.1:18081',
        token: 'java-token',
      }),
      'http://127.0.0.1:18082'
    );
    assert.equal(
      resolvePublicBaseUrl({
        authUrl: 'http://localhost:18081/',
        token: 'java-token',
      }),
      'http://localhost:18082'
    );
    assert.equal(
      resolvePublicBaseUrl({
        authUrl: 'https://inloe.example.com/api',
        token: 'java-token',
      }),
      'https://inloe.example.com'
    );
    assert.equal(
      resolvePublicBaseUrl({
        authUrl: 'http://127.0.0.1:18081',
        token: 'java-token',
        publicBaseUrl: 'http://127.0.0.1:19001/',
      }),
      'http://127.0.0.1:19001'
    );
  } finally {
    if (originalBase === undefined) delete process.env.INLOE_APP_PUBLIC_BASE_URL;
    else process.env.INLOE_APP_PUBLIC_BASE_URL = originalBase;
  }
});

test('app list route proxies Java /api/apps with bearer token and decorates openUrl', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const originalBase = process.env.INLOE_APP_PUBLIC_BASE_URL;
  process.env.INLOE_APP_PUBLIC_BASE_URL = 'http://127.0.0.1:18089/';
  const calls: Array<{ url: string; method?: string; auth: string }> = [];
  const restore = stubGatewayFetch((url, init) => {
    calls.push({
      url,
      method: init?.method,
      auth: new Headers(init?.headers).get('authorization') ?? '',
    });
    return new Response(
      JSON.stringify({
        items: [
          { id: 4, slug: 'app-jin', name: '个人待办清单', url: '/apps/app-jin/' },
        ],
        total: 1,
        publicBaseUrl: 'http://127.0.0.1:18089',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(
      fixture,
      'GET',
      '/api/inloe/apps?keyword=%E5%BE%85%E5%8A%9E&mine=true',
      cookie
    );
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as {
      success: boolean;
      data: {
        total: number;
        items: Array<{ openUrl: string }>;
      };
    };
    assert.equal(payload.success, true);
    assert.equal(payload.data.total, 1);
    assert.equal(payload.data.items[0].openUrl, 'http://127.0.0.1:18089/apps/app-jin/');
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'http://127.0.0.1:18081/api/apps?keyword=%E5%BE%85%E5%8A%9E&mine=true'
    );
    assert.equal(calls[0].auth, 'Bearer java-token');
  } finally {
    restore();
    if (originalBase === undefined) delete process.env.INLOE_APP_PUBLIC_BASE_URL;
    else process.env.INLOE_APP_PUBLIC_BASE_URL = originalBase;
  }
});

test('app action route maps access updates and surfaces validation errors', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const calls: Array<{
    url: string;
    method?: string;
    body?: Record<string, unknown>;
  }> = [];
  const restore = stubGatewayFetch((url, init) => {
    calls.push({
      url,
      method: init?.method,
      body:
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    return new Response(
      JSON.stringify({ id: 4, accessMode: 'AUTH', accessRoles: ['ADMIN'] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/api/inloe/apps/action',
      cookie,
      {
        appId: 4,
        action: 'access',
        accessMode: 'AUTH',
        roles: ['ADMIN'],
        users: ['usr_1'],
      }
    );
    assert.equal(output.status(), 200);
    const payload = JSON.parse(output.body()) as { success: boolean };
    assert.equal(payload.success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:18081/api/apps/4/access');
    assert.equal(calls[0].method, 'PUT');
    assert.deepEqual(calls[0].body, {
      accessMode: 'AUTH',
      roles: ['ADMIN'],
      users: ['usr_1'],
    });

    const invalid = await handle(
      fixture,
      'POST',
      '/api/inloe/apps/action',
      cookie,
      { appId: '../bad', action: 'delete' }
    );
    assert.equal(invalid.status(), 400);
    assert.match(invalid.body(), /应用编号格式无效/);

    const badAction = await handle(
      fixture,
      'POST',
      '/api/inloe/apps/action',
      cookie,
      { appId: 4, action: 'drop-everything' }
    );
    assert.equal(badAction.status(), 400);
    assert.match(badAction.body(), /action 必须是/);
  } finally {
    restore();
  }
});

test('app detail and logs routes forward appId and tail limits', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, {});
  const urls: string[] = [];
  const restore = stubGatewayFetch((url) => {
    urls.push(url);
    if (url.includes('/logs')) {
      return new Response(JSON.stringify({ items: [{ line: 'hello' }], total: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ id: 4, name: '个人待办清单' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const detail = await handle(
      fixture,
      'GET',
      '/api/inloe/apps/detail?appId=4',
      cookie
    );
    assert.equal(detail.status(), 200);
    const logs = await handle(
      fixture,
      'GET',
      '/api/inloe/apps/logs?appId=4&tail=9999',
      cookie
    );
    assert.equal(logs.status(), 200);
    assert.deepEqual(urls, [
      'http://127.0.0.1:18081/api/apps/4',
      'http://127.0.0.1:18081/api/apps/4/logs?tail=500',
    ]);
  } finally {
    restore();
  }
});

test('app workshop task always forces approval and does not require a project', async () => {
  const fixture = setup();
  fixture.store.current.login.enabled = true;
  const cookie = agentSession(fixture, { projectId: '' });
  const bodies: Array<Record<string, unknown>> = [];
  const restore = withAgentGateway((url, init) => {
    if (url === 'http://127.0.0.1:18081/api/tasks') {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ taskId: 'task_app_1', state: 'QUEUED' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const output = await handle(
      fixture,
      'POST',
      '/api/inloe/agents/tasks',
      cookie,
      {
        agentProfile: 'inloe-app-builder',
        requirements: '做一个供应商满意度调研表单应用。',
        approvalRequired: false,
      }
    );
    assert.equal(output.status(), 200);
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].taskType, 'inloe-app-builder');
    assert.equal(bodies[0].agentProfile, 'inloe-app-builder');
    assert.equal('projectId' in bodies[0], false);
    assert.deepEqual(bodies[0].context, { approvalRequired: true });
  } finally {
    restore();
  }
});
