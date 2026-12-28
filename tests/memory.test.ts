import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';

import { GatewayClient } from '../src/gateway';
import { MemoryStore } from '../src/memory';
import {
  currentUsername,
  installUserContext,
  type WebServerSurface,
} from '../src/user-context';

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

const GATEWAY_MEMORY = {
  enabled: true,
  entries: [
    { id: '1', text: '我是技术负责人', created_at: '', updated_at: '' },
    { id: '2', text: '回复要简洁', created_at: '', updated_at: '' },
  ],
};

test('MemoryStore renders cached memory and respects enable/disable', async () => {
  let calls = 0;
  const store = new MemoryStore(
    () => new GatewayClient('http://127.0.0.1:8710')
  );
  const restore = stubFetch((url, init) => {
    calls += 1;
    if (url.endsWith('/memory/v1/set')) {
      const body = JSON.parse(String(init?.body)) as {
        enabled: boolean;
        entries: Array<{ id?: string; text: string }>;
      };
      return new Response(
        JSON.stringify({
          enabled: body.enabled,
          entries: body.entries.map((entry) => ({
            id: entry.id ?? 'x',
            text: entry.text,
            created_at: '',
            updated_at: '',
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify(GATEWAY_MEMORY), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    assert.equal(store.render('nobody'), '');
    await store.fetch('alice', 'tok');
    const block = store.render('alice');
    assert.match(block, /用户记忆/);
    assert.match(block, /- 我是技术负责人/);
    assert.match(block, /- 回复要简洁/);
    await store.fetch('alice', 'tok');
    assert.equal(calls, 1, '新鲜缓存不应再次请求网关');
    await store.save('alice', 'tok', false, GATEWAY_MEMORY.entries);
    assert.equal(store.render('alice'), '');
  } finally {
    restore();
  }
});

test('MemoryStore truncates oversized memory blocks', async () => {
  const store = new MemoryStore(
    () => new GatewayClient('http://127.0.0.1:8710')
  );
  const restore = stubFetch(
    () =>
      new Response(
        JSON.stringify({
          enabled: true,
          entries: Array.from({ length: 50 }, (_, i) => ({
            id: String(i),
            text: `条目${i}：${'很长的内容'.repeat(40)}`,
            created_at: '',
            updated_at: '',
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );
  try {
    await store.fetch('bob', 'tok');
    const block = store.render('bob');
    assert.ok(block.length <= 2200, `block too long: ${block.length}`);
    assert.match(block, /其余已省略/);
  } finally {
    restore();
  }
});

test('installUserContext wraps existing and future routes with ALS username', async () => {
  const seen: Array<string | undefined> = [];
  type Handler = (
    req: IncomingMessage,
    res: ServerResponse
  ) => void | Promise<void>;
  type RouteShape = { kind: 'exact'; path: string; handler: Handler };
  const existing: RouteShape = {
    kind: 'exact',
    path: '/existing',
    handler: async () => {
      seen.push(currentUsername());
    },
  };
  const exact = new Map<string, RouteShape>();
  exact.set('/existing', existing);
  const webServer = {
    exact,
    prefixes: new Map<string, RouteShape>(),
    register: (route: RouteShape) => {
      exact.set(route.path, route);
      return () => undefined;
    },
    registerFallback: () => () => undefined,
  } as unknown as WebServerSurface;

  const resolve = (req: IncomingMessage): string | undefined =>
    req.headers['x-user'] as string | undefined;
  const restore = installUserContext(webServer, resolve);
  const req = (user?: string) =>
    ({ headers: user ? { 'x-user': user } : {} }) as IncomingMessage;
  const res = {} as ServerResponse;
  try {
    const wrappedExisting = exact.get('/existing');
    assert.ok(wrappedExisting);
    await wrappedExisting.handler(req('alice'), res);
    assert.deepEqual<Array<string | undefined>>(seen, ['alice']);

    const route: RouteShape = {
      kind: 'exact',
      path: '/new',
      handler: async () => {
        seen.push(currentUsername());
      },
    };
    webServer.register(route);
    const wrappedNew = exact.get('/new');
    assert.ok(wrappedNew);
    await wrappedNew.handler(req('bob'), res);
    await wrappedNew.handler(req(), res);
    assert.deepEqual<Array<string | undefined>>(seen, [
      'alice',
      'bob',
      undefined,
    ]);
  } finally {
    restore();
    const restored = exact.get('/existing');
    assert.ok(restored);
    assert.equal(
      restored.handler,
      existing.handler,
      '恢复后应还原原始 handler'
    );
  }
});
