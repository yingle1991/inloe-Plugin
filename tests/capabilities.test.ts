import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchCapabilityCatalog } from '../src/capabilities';
import { GatewayError } from '../src/gateway';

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

test('capability catalog stays unconfigured without fetching', async () => {
  const restore = stubFetch(() => {
    throw new Error('fetch should not be called');
  });
  try {
    const catalog = await fetchCapabilityCatalog({});
    assert.deepEqual(catalog, {
      configured: false,
      gatewayUrl: null,
      profiles: [],
    });
  } finally {
    restore();
  }
});

test('capability catalog falls back to Java digital-employees API when gateway env is unset', async () => {
  let seenUrl = '';
  let seenAuth = '';
  const restore = stubFetch((url, init) => {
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
            taskType: 'app_builder',
            label: '应用工坊工程师',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const catalog = await fetchCapabilityCatalog(
      {},
      { authUrl: 'http://127.0.0.1:18081/', token: 'java-token' }
    );
    assert.equal(seenUrl, 'http://127.0.0.1:18081/api/digital-employees');
    assert.equal(seenAuth, 'Bearer java-token');
    assert.equal(catalog.configured, true);
    assert.equal(catalog.gatewayUrl, 'http://127.0.0.1:18081');
    assert.equal(catalog.profiles.length, 1);
    assert.equal(catalog.profiles[0].agentProfile, 'inloe-app-builder');
    assert.equal(catalog.profiles[0].family, 'app-workshop');
    assert.equal(catalog.profiles[0].domain, 'general');
  } finally {
    restore();
  }
});

test('capability catalog reads gateway profiles with default tenant and normalizes fields', async () => {
  let seenUrl = '';
  let seenTenant = '';
  const restore = stubFetch((url, init) => {
    seenUrl = url;
    seenTenant = new Headers(init?.headers).get('x-inloe-tenant') ?? '';
    return new Response(
      JSON.stringify({
        profiles: [
          {
            agentProfile: '  bid-ask  ',
            family: 'standard',
            toolAllowlist: ['inloe_kb_query'],
          },
          {
            agentProfile: 'sol-legal-contract-assistant',
            family: 'solution',
            domain: 'general',
            toolAllowlist: ['inloe_result_submit'],
            taskType: 'sol-legal-contract-assistant',
            label: '企业法律合同审查助手',
            capability: {
              manifestVersion: '1.0',
              id: 'sol-legal-contract-assistant',
              name: '企业法律合同审查助手',
              version: '1.0.0',
              family: 'solution',
              domain: 'general',
              summary: '审查合同条款风险、解释条款含义并起草法律文本要点。',
              autonomy: 'L2',
              approval: 'T0',
              inputs: {
                project: 'none',
                documents: [
                  { kind: 'other', required: false, label: '合同或法律文本（可选）' },
                ],
                text: {
                  required: true,
                  label: '问题或要求',
                  placeholder: '帮我审查这份采购合同有哪些风险。',
                },
              },
              acceptance: ['结果信封符合契约'],
              ui: { tags: ['法律', '合同审查'], entry: '/agents' },
            },
            templateId: 'legal_contract_assistant',
            industry: '法律 / 合同 / 合规',
            demoQuestions: ['帮我审查合同风险。', 42],
            knowledgeBase: {
              provider: 'qianfan',
              mode: 'only',
              knowledgebaseIds: ['kb-1', '', 7],
            },
            skills: [
              {
                skillId: '合同风险审查',
                dshName: 'legal-contract-review',
                name: '合同风险审查 Skill',
                description: '合同风险审查能力。',
              },
              { skillId: 'invalid' },
            ],
          },
          { family: 'standard' },
          null,
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  try {
    const catalog = await fetchCapabilityCatalog({
      INLOE_DSH_GATEWAY_URL: 'http://127.0.0.1:8090/',
    });
    assert.equal(seenUrl, 'http://127.0.0.1:8090/internal/agent/profiles');
    assert.equal(seenTenant, 'tenant_001');
    assert.equal(catalog.configured, true);
    assert.equal(catalog.gatewayUrl, 'http://127.0.0.1:8090');
    assert.equal(catalog.profiles.length, 2);
    assert.equal(catalog.profiles[0].agentProfile, 'bid-ask');
    assert.equal(catalog.profiles[0].family, 'standard');
    const solution = catalog.profiles[1];
    assert.equal(solution.family, 'solution');
    assert.equal(solution.domain, 'general');
    assert.equal(solution.capability?.id, 'sol-legal-contract-assistant');
    assert.equal(solution.capability?.autonomy, 'L2');
    assert.equal(solution.capability?.approval, 'T0');
    assert.equal(solution.capability?.inputs.project, 'none');
    assert.deepEqual(solution.capability?.inputs.documents, [
      { kind: 'other', required: false, label: '合同或法律文本（可选）' },
    ]);
    assert.equal(solution.capability?.inputs.text.required, true);
    assert.equal(
      solution.capability?.inputs.text.placeholder,
      '帮我审查这份采购合同有哪些风险。'
    );
    assert.deepEqual(solution.capability?.ui?.tags, ['法律', '合同审查']);
    assert.deepEqual(solution.demoQuestions, ['帮我审查合同风险。']);
    assert.deepEqual(solution.knowledgeBase, {
      provider: 'qianfan',
      mode: 'only',
      knowledgebaseIds: ['kb-1'],
    });
    assert.deepEqual(solution.skills, [
      {
        skillId: '合同风险审查',
        dshName: 'legal-contract-review',
        name: '合同风险审查 Skill',
        description: '合同风险审查能力。',
      },
    ]);
  } finally {
    restore();
  }
});

test('capability catalog uses configured tenant and rejects invalid gateway URL', async () => {
  let seenTenant = '';
  const restore = stubFetch((_url, init) => {
    seenTenant = new Headers(init?.headers).get('x-inloe-tenant') ?? '';
    return new Response(JSON.stringify({ profiles: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  try {
    const catalog = await fetchCapabilityCatalog({
      INLOE_DSH_GATEWAY_URL: 'http://127.0.0.1:8090',
      INLOE_DSH_TENANT_ID: 'tenant_002',
    });
    assert.equal(seenTenant, 'tenant_002');
    assert.deepEqual(catalog.profiles, []);
  } finally {
    restore();
  }
  await assert.rejects(
    () => fetchCapabilityCatalog({ INLOE_DSH_GATEWAY_URL: 'ftp://gateway' }),
    (error: unknown) => error instanceof GatewayError && error.status === 500
  );
});

test('capability catalog maps unreachable, invalid and incomplete gateway responses to 502', async () => {
  let restore = stubFetch(() => {
    throw new Error('network down');
  });
  try {
    await assert.rejects(
      () =>
        fetchCapabilityCatalog({
          INLOE_DSH_GATEWAY_URL: 'http://127.0.0.1:8090',
        }),
      (error: unknown) =>
        error instanceof GatewayError &&
        error.status === 502 &&
        /不可用/.test(error.message)
    );
  } finally {
    restore();
  }
  restore = stubFetch(() => new Response('not json', { status: 200 }));
  try {
    await assert.rejects(
      () =>
        fetchCapabilityCatalog({
          INLOE_DSH_GATEWAY_URL: 'http://127.0.0.1:8090',
        }),
      (error: unknown) =>
        error instanceof GatewayError &&
        error.status === 502 &&
        /无法解析/.test(error.message)
    );
  } finally {
    restore();
  }
  restore = stubFetch(
    () =>
      new Response(JSON.stringify({ error: { message: '网关错误' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  try {
    await assert.rejects(
      () =>
        fetchCapabilityCatalog({
          INLOE_DSH_GATEWAY_URL: 'http://127.0.0.1:8090',
        }),
      (error: unknown) =>
        error instanceof GatewayError &&
        error.status === 503 &&
        error.message === '网关错误'
    );
  } finally {
    restore();
  }
});
