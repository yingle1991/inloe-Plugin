import assert from 'node:assert/strict';
import test from 'node:test';

import { SessionManager, type InloeSession } from '../src/auth';
import { DEFAULT_SETTINGS } from '../src/config';
import {
  GatewayClient,
  GatewayError,
  refreshGatewaySessions,
} from '../src/gateway';
import type { SettingsStore } from '../src/store';

function stubFetch(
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

function jsonResponse(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('gateway client maps login results and validates shapes', async () => {
  const restore = stubFetch((url, init) => {
    assert.equal(url, 'http://127.0.0.1:8710/auth/v1/login');
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body, { username: 'u', password: 'p', app: 'inloe' });
    return jsonResponse(
      {
        identity: {
          username: 'u',
          user_id: '1',
          name: 'N',
          dept: 'D',
          role: 'analyst',
        },
        permissions: ['admin'],
        session: { token: 't', expires_in: 60 },
      },
      200
    );
  });
  try {
    const client = new GatewayClient('http://127.0.0.1:8710/');
    assert.equal(client.baseUrl, 'http://127.0.0.1:8710');
    const result = await client.login('u', 'p');
    assert.equal(result.token, 't');
    assert.equal(result.expiresIn, 60);
    assert.deepEqual(result.permissions, ['admin']);
    assert.equal(result.identity.role, 'analyst');
    assert.equal(result.identity.userId, '1');
  } finally {
    restore();
  }
});

test('gateway errors carry status and hint', async () => {
  const restore = stubFetch(() =>
    jsonResponse(
      { ok: false, error: 'no_permission', hint: '该角色无权限' },
      403
    )
  );
  try {
    const client = new GatewayClient('http://127.0.0.1:8710');
    await assert.rejects(
      () => client.login('u', 'p'),
      (error: unknown) =>
        error instanceof GatewayError &&
        error.status === 403 &&
        error.message === '该角色无权限'
    );
  } finally {
    restore();
  }
});

test('auth service errors expose the Java message', async () => {
  const restore = stubFetch(() =>
    jsonResponse(
      {
        error: { code: 'ACCOUNT_DISABLED', message: '账号已停用' },
      },
      401
    )
  );
  try {
    const client = new GatewayClient('http://127.0.0.1:18081');
    await assert.rejects(
      () => client.login('u', 'p'),
      (error: unknown) =>
        error instanceof GatewayError &&
        error.status === 401 &&
        error.message === '账号已停用'
    );
  } finally {
    restore();
  }
});

test('network failures surface as gateway unavailable', async () => {
  const restore = stubFetch(() => {
    throw new Error('down');
  });
  try {
    const client = new GatewayClient('http://127.0.0.1:8710');
    await assert.rejects(
      () => client.login('u', 'p'),
      (error: unknown) => error instanceof GatewayError && error.status === 502
    );
  } finally {
    restore();
  }
});

test('refresh revokes sessions only when the auth service rejects them', async () => {
  const sessions = new SessionManager();
  const response = {
    setHeader() {},
  } as unknown as Parameters<SessionManager['issue']>[0];
  sessions.issue(
    response,
    { username: 'revoked', gatewayToken: 'revoked-token' },
    60
  );
  sessions.issue(
    response,
    { username: 'kept', gatewayToken: 'kept-token' },
    60
  );
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  store.current.login.enabled = true;

  let calls = 0;
  const restore = stubFetch((url, init) => {
    calls += 1;
    const token = String(JSON.parse(String(init?.body)).token ?? '');
    if (url === 'http://127.0.0.1:18081/api/auth/token/verify') {
      if (token === 'revoked-token') {
        return jsonResponse({ ok: false, error: 'disabled' }, 401);
      }
      if (token === 'kept-token') {
        return jsonResponse(
          {
            identity: { username: 'kept' },
            permissions: ['viewer'],
          },
          200
        );
      }
    }
    return jsonResponse({ ok: false, error: 'not_found' }, 404);
  });
  try {
    await refreshGatewaySessions(store, sessions);
    assert.equal(calls, 2);
    const usernames = sessions.entries().map((entry) => entry.session.username);
    assert.deepEqual(usernames, ['kept']);
  } finally {
    restore();
  }
});

test('refresh keeps sessions when the gateway is unreachable', async () => {
  const sessions = new SessionManager();
  const response = {
    setHeader() {},
  } as unknown as Parameters<SessionManager['issue']>[0];
  sessions.issue(response, { username: 'offline', gatewayToken: 'token' }, 60);
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  store.current.login.enabled = true;

  const restore = stubFetch(() => {
    throw new Error('down');
  });
  try {
    await refreshGatewaySessions(store, sessions);
    assert.equal(sessions.entries().length, 1);
  } finally {
    restore();
  }
});

test('refresh syncs changed identity and permissions into live sessions', async () => {
  const sessions = new SessionManager();
  const response = {
    setHeader() {},
  } as unknown as Parameters<SessionManager['issue']>[0];
  const issued = sessions.issue(
    response,
    {
      username: 'u',
      userId: '1',
      name: '旧名',
      dept: 'D',
      role: 'analyst',
      permissions: ['viewer'],
      gatewayToken: 'token',
    },
    60
  );
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  store.current.login.enabled = true;

  let updated: InloeSession | undefined;
  const restore = stubFetch(() =>
    jsonResponse(
      {
        identity: {
          username: 'u',
          user_id: '1',
          name: '新名',
          dept: 'D2',
          role: 'auditor',
        },
        permissions: ['admin'],
      },
      200
    )
  );
  try {
    await refreshGatewaySessions(store, sessions, undefined, (session) => {
      updated = session;
    });
    const [entry] = sessions.entries();
    assert.equal(entry.session.permissions?.join(','), 'admin');
    assert.equal(entry.session.name, '新名');
    assert.equal(entry.session.dept, 'D2');
    assert.equal(entry.session.role, 'auditor');
    assert.equal(entry.session.gatewayToken, 'token');
    assert.equal(updated?.expiresAt, issued.expiresAt);
  } finally {
    restore();
  }
});

test('refresh does not fire onUpdated when nothing changed', async () => {
  const sessions = new SessionManager();
  const response = {
    setHeader() {},
  } as unknown as Parameters<SessionManager['issue']>[0];
  sessions.issue(
    response,
    {
      username: 'u',
      userId: '1',
      name: 'N',
      dept: 'D',
      role: 'analyst',
      permissions: ['viewer'],
      gatewayToken: 'token',
    },
    60
  );
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  store.current.login.enabled = true;

  let calls = 0;
  const restore = stubFetch(() =>
    jsonResponse(
      {
        identity: {
          username: 'u',
          user_id: '1',
          name: 'N',
          dept: 'D',
          role: 'analyst',
        },
        permissions: ['viewer'],
      },
      200
    )
  );
  try {
    await refreshGatewaySessions(store, sessions, undefined, () => {
      calls += 1;
    });
    assert.equal(calls, 0);
  } finally {
    restore();
  }
});
