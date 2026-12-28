import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';

import { LoginThrottle, SessionManager } from '../src/auth';

function mockResponse() {
  const headers = new Map<string, string>();
  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
  } as unknown as ServerResponse;
  return { res, headers };
}

test('sessions carry gateway identity, expire and revoke', () => {
  const sessions = new SessionManager();
  const { res, headers } = mockResponse();
  const issued = sessions.issue(
    res,
    {
      username: 'smokeadmin',
      name: '管理员',
      dept: '数科',
      role: 'analyst',
      permissions: ['admin'],
      gatewayToken: 'gw-session-token',
    },
    1
  );
  const cookie = headers.get('set-cookie');
  assert.ok(cookie);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal(cookie.includes('gw-session-token'), false);
  const req = {
    headers: { cookie: cookie.split(';')[0] },
  } as IncomingMessage;
  assert.equal(sessions.read(req)?.username, 'smokeadmin');
  assert.equal(sessions.read(req)?.name, '管理员');
  assert.deepEqual(sessions.read(req)?.permissions, ['admin']);
  assert.equal(sessions.read(req)?.gatewayToken, 'gw-session-token');
  assert.equal(sessions.read(req)?.expiresAt, issued.expiresAt);
  sessions.revoke(req, res);
  assert.equal(sessions.read(req), undefined);
  assert.match(headers.get('set-cookie') ?? '', /Max-Age=0/);
});

test('session entries expose tokens for gateway refresh and deletion', () => {
  const sessions = new SessionManager();
  const { res } = mockResponse();
  sessions.issue(res, { username: 'a', gatewayToken: 'token-a' }, 60);
  sessions.issue(res, { username: 'b', gatewayToken: 'token-b' }, 60);
  const entries = sessions.entries();
  assert.equal(entries.length, 2);
  const first = entries[0];
  assert.ok(first.session.gatewayToken);
  sessions.deleteToken(first.token);
  assert.equal(sessions.entries().length, 1);
  sessions.clear();
  assert.equal(sessions.entries().length, 0);
});

test('native dsh-auth cookie binding lets forwarded requests pass the gate', () => {
  const sessions = new SessionManager();
  const { res } = mockResponse();
  const issued = sessions.issueToken(
    res,
    { username: 'desktop-user', permissions: ['admin'] },
    60
  );
  const loginReq = {
    headers: { cookie: 'dsh-auth-abc=value123; other=1' },
  } as IncomingMessage;
  sessions.bind(loginReq, issued.token);
  const forwarded = {
    headers: { cookie: 'dsh-auth-abc=value123' },
  } as IncomingMessage;
  assert.equal(sessions.read(forwarded)?.username, 'desktop-user');
  sessions.revoke(forwarded, res);
  assert.equal(sessions.read(forwarded), undefined);
  sessions.clear();
});

test('binding ignores unknown tokens and requests without native cookie', () => {
  const sessions = new SessionManager();
  const { res } = mockResponse();
  const issued = sessions.issueToken(res, { username: 'u' }, 60);
  sessions.bind({ headers: {} } as IncomingMessage, issued.token);
  assert.equal(sessions.read({ headers: {} } as IncomingMessage), undefined);
  sessions.bind(
    { headers: { cookie: 'dsh-auth-x=y' } } as IncomingMessage,
    'missing-token'
  );
  assert.equal(
    sessions.read({ headers: { cookie: 'dsh-auth-x=y' } } as IncomingMessage),
    undefined
  );
  sessions.clear();
});

test('login throttle blocks repeated failures and resets on success', () => {
  const throttle = new LoginThrottle();
  for (let index = 0; index < 5; index += 1) throttle.fail('local:admin');
  assert.ok(throttle.retryAfter('local:admin') > 0);
  throttle.reset('local:admin');
  assert.equal(throttle.retryAfter('local:admin'), 0);
});
