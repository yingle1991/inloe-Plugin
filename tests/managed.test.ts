import assert from 'node:assert/strict';
import test from 'node:test';

import type { Context } from '@deepseek-ai/cordis';

import { ManagedService, maskPatch, maskSecret } from '../src/managed';
import {
  modelAllowed,
  policyFromSections,
  providerAllowed,
} from '../src/common/model-policy';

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

interface ServiceMock {
  calls: string[];
  set(ref: string, value: string): Promise<void>;
  unset(ref: string): Promise<void>;
  update(ns: string, patch: Record<string, unknown>): Promise<void>;
  replace?(ns: string, patch: Record<string, unknown>): Promise<void>;
}

function managedContext(services?: {
  settings?: ServiceMock;
  credentials?: ServiceMock;
}): Context {
  const map: Record<string, unknown> = {};
  if (services?.settings) map['settings'] = services.settings;
  if (services?.credentials) map['credentials'] = services.credentials;
  return {
    get(name: string) {
      if (name in map) return map[name];
      throw new Error(`service ${name} not found`);
    },
  } as unknown as Context;
}

const MANAGED_PAYLOAD = {
  ok: true,
  app: 'inloe',
  sections: {
    models: {
      managed: true,
      label: '模型配置',
      settings: [
        {
          ns: 'llm-deepseek',
          patch: { baseURL: 'https://api.deepseek.com', maxTokens: 8192 },
        },
      ],
      credentials: [{ ref: 'DEEPSEEK_API_KEY', value: 'sk-test-secret-value' }],
      hidden_sections: ['models'],
    },
    tools: { managed: false },
  },
};

test('refresh with no managed sections marks managed=false', async () => {
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify({ ok: true, app: 'inloe', sections: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const service = new ManagedService(managedContext());
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.deepEqual(service.current(), {
      managed: false,
      applied: false,
      sections: [],
    });
  } finally {
    restore();
  }
});

test('refresh applies credentials then settings and dedupes identical payloads', async () => {
  const calls: string[] = [];
  const credentials: ServiceMock = {
    calls,
    async set(ref, value) {
      calls.push(`set:${ref}:${value}`);
    },
    async unset(ref) {
      calls.push(`unset:${ref}`);
    },
    async update() {},
  };
  const settings: ServiceMock = {
    calls,
    async set() {},
    async unset() {},
    async update(ns, patch) {
      calls.push(`update:${ns}:${JSON.stringify(patch)}`);
    },
  };
  let requests = 0;
  const restore = stubGatewayFetch(() => {
    requests += 1;
    return new Response(JSON.stringify(MANAGED_PAYLOAD), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const service = new ManagedService(
      managedContext({ settings, credentials })
    );
    await service.refresh('token', 'http://127.0.0.1:8710');
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.equal(requests, 2);
    assert.equal(calls.length, 2, 'second refresh must not re-apply');
    assert.match(calls[0]!, /^set:DEEPSEEK_API_KEY:sk-test-secret-value$/);
    assert.match(calls[1]!, /^update:llm-deepseek:/);
    const state = service.current();
    assert.equal(state.managed, true);
    assert.equal(state.applied, true);
    assert.equal(state.sections[0]?.hiddenSections[0], 'models');
  } finally {
    restore();
  }
});

test('refresh without DSH services marks applied=false without throwing', async () => {
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify(MANAGED_PAYLOAD), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const service = new ManagedService(managedContext());
    await service.refresh('token', 'http://127.0.0.1:8710');
    const state = service.current();
    assert.equal(state.managed, true);
    assert.equal(state.applied, false);
  } finally {
    restore();
  }
});

test('refresh skips invalid credential refs and still applies settings', async () => {
  const calls: string[] = [];
  const settings: ServiceMock = {
    calls,
    async set() {},
    async unset() {},
    async update(ns) {
      calls.push(`update:${ns}`);
    },
  };
  const credentials: ServiceMock = {
    calls,
    async set(ref) {
      calls.push(`set:${ref}`);
    },
    async unset(ref) {
      calls.push(`unset:${ref}`);
    },
    async update() {},
  };
  const payload = structuredClone(MANAGED_PAYLOAD);
  (payload.sections.models.credentials as unknown[]).push({
    ref: 'bad ref!',
    value: 'x',
  });
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const service = new ManagedService(
      managedContext({ settings, credentials })
    );
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.deepEqual(calls, ['set:DEEPSEEK_API_KEY', 'update:llm-deepseek']);
    assert.equal(service.current().applied, true);
  } finally {
    restore();
  }
});

test('refresh revokes credentials removed from the managed payload', async () => {
  const calls: string[] = [];
  const settings: ServiceMock = {
    calls,
    async set() {},
    async unset() {},
    async update() {},
  };
  const credentials: ServiceMock = {
    calls,
    async set(ref) {
      calls.push(`set:${ref}`);
    },
    async unset(ref) {
      calls.push(`unset:${ref}`);
    },
    async update() {},
  };
  const payload = structuredClone(MANAGED_PAYLOAD);
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const service = new ManagedService(
      managedContext({ settings, credentials })
    );
    await service.refresh('token', 'http://127.0.0.1:8710');
    // 下线受管凭据后应回收旧 ref
    payload.sections.models.credentials = [];
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.deepEqual(calls, ['set:DEEPSEEK_API_KEY', 'unset:DEEPSEEK_API_KEY']);
    assert.equal(service.current().applied, true);
    // 全部下线（managed=false）也应回收并复位
    payload.sections = {} as typeof payload.sections;
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.deepEqual(service.current(), {
      managed: false,
      applied: false,
      sections: [],
    });
  } finally {
    restore();
  }
});

test('maskSecret and maskPatch hide credential-like values', () => {
  assert.equal(maskSecret('short'), '*****');
  assert.equal(maskSecret('sk-1234567890abcdef'), 'sk-1********cdef');
  assert.deepEqual(
    maskPatch({
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-1234567890abcdef',
      password: 'p',
      count: 3,
    }),
    {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-1********cdef',
      password: '*',
      count: 3,
    }
  );
});

test('policyFromSections derives whitelist and default model from managed sections', () => {
  const policy = policyFromSections([
    { managed: false, settings: [{ ns: 'llm-pi-ai', patch: { providers: { ignored: {} } } }] },
    {
      managed: true,
      settings: [
        {
          ns: 'llm-pi-ai',
          patch: {
            providers: {
              baidu: {
                displayName: '百度底座-27B',
                models: [{ id: 'qwen38-27b', name: 'qwen38-27b' }],
              },
            },
          },
        },
        {
          ns: 'agent-default-model',
          patch: { provider: 'baidu', model: 'qwen38-27b' },
        },
      ],
    },
  ]);
  assert.equal(policy.active, true);
  assert.deepEqual(policy.defaultSelection, {
    provider: 'baidu',
    model: 'qwen38-27b',
  });
  assert.equal(providerAllowed(policy, 'baidu'), true);
  assert.equal(providerAllowed(policy, 'deepseek-official'), false);
  assert.equal(providerAllowed(policy, 'llm-product-manage'), false);
  assert.equal(modelAllowed(policy, 'baidu', 'qwen38-27b'), true);
  assert.equal(modelAllowed(policy, 'baidu', 'other-model'), false);
  assert.equal(modelAllowed(policy, 'deepseek-official', 'deepseek-flash'), false);
});

test('policyFromSections falls back to first provider model and supports deepseek wildcard', () => {
  const policy = policyFromSections([
    {
      managed: true,
      settings: [
        {
          ns: 'llm-pi-ai',
          patch: { providers: { baidu: { models: [{ id: 'qwen38-27b' }] } } },
        },
        {
          ns: 'llm-deepseek',
          patch: { apiKeyEnv: 'DEEPSEEK_API_KEY' },
        },
      ],
    },
  ]);
  assert.deepEqual(policy.defaultSelection, {
    provider: 'baidu',
    model: 'qwen38-27b',
  });
  assert.equal(modelAllowed(policy, 'deepseek-official', 'deepseek-flash'), true);
  assert.equal(policyFromSections([]).active, false);
  assert.equal(
    modelAllowed(policyFromSections([]), 'deepseek-official', 'deepseek-flash'),
    true
  );
});

test('refresh replaces llm-pi-ai section so legacy providers are cleared', async () => {
  const calls: string[] = [];
  const settings: ServiceMock = {
    calls,
    async set() {},
    async unset() {},
    async update(ns) {
      calls.push(`update:${ns}`);
    },
    async replace(ns) {
      calls.push(`replace:${ns}`);
    },
  };
  const credentials: ServiceMock = {
    calls,
    async set(ref) {
      calls.push(`set:${ref}`);
    },
    async unset(ref) {
      calls.push(`unset:${ref}`);
    },
    async update() {},
  };
  const payload = {
    ok: true,
    app: 'inloe',
    sections: {
      models: {
        managed: true,
        label: '模型配置',
        settings: [
          {
            ns: 'llm-pi-ai',
            patch: {
              providers: {
                baidu: {
                  displayName: '百度底座-27B',
                  models: [{ id: 'qwen38-27b', name: 'qwen38-27b' }],
                },
              },
            },
          },
          {
            ns: 'agent-default-model',
            patch: { provider: 'baidu', model: 'qwen38-27b' },
          },
        ],
        credentials: [{ ref: 'INLOE_PROVIDER_KEY_BAIDU', value: 'test-key' }],
        hidden_sections: [],
      },
    },
  };
  const restore = stubGatewayFetch(
    () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    const service = new ManagedService(
      managedContext({ settings, credentials })
    );
    await service.refresh('token', 'http://127.0.0.1:8710');
    assert.deepEqual(calls, [
      'set:INLOE_PROVIDER_KEY_BAIDU',
      'replace:llm-pi-ai',
      'update:agent-default-model',
    ]);
    const policy = service.modelPolicy();
    assert.deepEqual(policy.defaultSelection, {
      provider: 'baidu',
      model: 'qwen38-27b',
    });
    assert.equal(modelAllowed(policy, 'llm-product-manage', 'llm-product-manage'), false);
  } finally {
    restore();
  }
});
