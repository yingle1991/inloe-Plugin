import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';

import type { Context } from '@deepseek-ai/cordis';

import { installAccessControl, pageGateEnabled } from '../src/access-control';
import { SessionManager } from '../src/auth';
import { DEFAULT_SETTINGS } from '../src/config';
import type { SettingsStore } from '../src/store';
import type { ConnectionService } from '../src/types';

function request(cookie?: string): IncomingMessage {
  return {
    method: 'GET',
    url: '/',
    headers: { host: 'localhost:3000', ...(cookie ? { cookie } : {}) },
  } as IncomingMessage;
}

function fetchRequest(cookie?: string): Request {
  return new Request('http://localhost:3000/', {
    headers: { host: 'localhost:3000', ...(cookie ? { cookie } : {}) },
  });
}

function response() {
  const headers = new Map<string, string>();
  let body = '';
  let status = 0;
  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    writeHead(code: number, values?: Record<string, string>) {
      status = code;
      for (const [name, value] of Object.entries(values ?? {})) {
        headers.set(name.toLowerCase(), value);
      }
      return res;
    },
    end(value?: string) {
      body = value ?? '';
      return res;
    },
  } as unknown as ServerResponse;
  return {
    res,
    headers,
    get body() {
      return body;
    },
    get status() {
      return status;
    },
  };
}

function setup(enabled: boolean) {
  let nativeStatus: number | undefined;
  let nativeIndexCalls = 0;
  let dispose: (() => void) | undefined;
  const connection: ConnectionService = {
    requestRejection: (_req) => nativeStatus,
    authorizeIndex: (_req, _res) => {
      nativeIndexCalls += 1;
      return true;
    },
    authenticatedUrl: (baseUrl: string) => `${baseUrl}?token=native-token`,
  };
  const ctx = {
    connection,
    effect: (callback: () => () => void) => {
      dispose = callback();
    },
  } as unknown as Context;
  const store = {
    current: structuredClone(DEFAULT_SETTINGS),
  } as SettingsStore;
  store.current.login.enabled = enabled;
  const sessions = new SessionManager();
  installAccessControl(ctx, store, sessions);
  return {
    connection,
    sessions,
    store,
    setNativeStatus(status: number | undefined) {
      nativeStatus = status;
    },
    nativeIndexCalls: () => nativeIndexCalls,
    dispose: () => dispose?.(),
  };
}

test('disabled login preserves native DSH authentication', () => {
  const fixture = setup(false);
  assert.equal(
    fixture.connection.authorizeIndex(request(), response().res),
    true
  );
  assert.equal(fixture.nativeIndexCalls(), 1);
  assert.equal(fixture.connection.requestRejection(request()), undefined);
});

test('enabled login serves Inloe page instead of DSH index', () => {
  const fixture = setup(true);
  const res = response();
  assert.equal(fixture.connection.authorizeIndex(request(), res.res), false);
  assert.equal(fixture.nativeIndexCalls(), 0);
  assert.equal(res.status, 200);
  assert.match(res.body, /登录 Inloe/);
  assert.match(res.body, /#0f1115/);
  assert.doesNotMatch(res.body, /635bff/i);
  assert.equal(fixture.connection.requestRejection(request()), 401);
});

test('valid Inloe session renews missing native session', () => {
  const fixture = setup(true);
  const loginResponse = response();
  fixture.sessions.issue(
    loginResponse.res,
    { username: 'admin', permissions: ['admin'] },
    12
  );
  const cookie = loginResponse.headers.get('set-cookie')?.split(';')[0];
  fixture.setNativeStatus(401);
  const res = response();
  assert.equal(
    fixture.connection.authorizeIndex(request(cookie), res.res),
    false
  );
  assert.equal(res.status, 303);
  assert.equal(
    res.headers.get('location'),
    'http://localhost:3000/?token=native-token'
  );
  fixture.setNativeStatus(undefined);
  assert.equal(fixture.connection.requestRejection(request(cookie)), undefined);
  assert.equal(
    fixture.connection.authorizeIndex(request(cookie), res.res),
    true
  );
});

test('Fetch index requests read Inloe cookies and renew native sessions', () => {
  const fixture = setup(true);
  const loginResponse = response();
  fixture.sessions.issue(
    loginResponse.res,
    { username: 'admin', permissions: ['admin'] },
    12
  );
  const cookie = loginResponse.headers.get('set-cookie')?.split(';')[0];
  fixture.setNativeStatus(401);
  const renewal = response();
  assert.equal(
    fixture.connection.authorizeIndex(fetchRequest(cookie), renewal.res),
    false
  );
  assert.equal(renewal.status, 303);
  assert.equal(
    renewal.headers.get('location'),
    'http://localhost:3000/?token=native-token'
  );
  fixture.setNativeStatus(undefined);
  assert.equal(
    fixture.connection.authorizeIndex(fetchRequest(cookie), response().res),
    true
  );
});

test('native trust rejections take precedence', () => {
  const fixture = setup(true);
  fixture.setNativeStatus(403);
  assert.equal(fixture.connection.requestRejection(request()), 403);
  const res = response();
  assert.equal(fixture.connection.authorizeIndex(request(), res.res), false);
  assert.equal(res.status, 403);
  assert.equal(fixture.nativeIndexCalls(), 0);
});

test('desktop profile leaves the page to the shell but still gates API', () => {
  const originalArgv = process.argv;
  process.argv = [...originalArgv, '--profile', 'desktop'];
  try {
    assert.equal(pageGateEnabled(), false);
    const fixture = setup(true);
    const res = response();
    assert.equal(fixture.connection.authorizeIndex(request(), res.res), true);
    assert.equal(fixture.nativeIndexCalls(), 1);
    assert.equal(res.body, '');
    assert.equal(fixture.connection.requestRejection(request()), 401);
    fixture.dispose();
  } finally {
    process.argv = originalArgv;
  }
  assert.equal(pageGateEnabled(), true);
});
