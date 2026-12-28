import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installManagedModelPolicy,
  updateModelPolicyFromState,
} from '../src/client/managed-models';

interface Snapshot {
  current: { provider: string; model: string } | null;
  routable: boolean | null;
  groups: Array<{
    id: string;
    name: string;
    models: Array<{ id: string; name: string }>;
  }>;
  failures: unknown[];
  status: string;
  pending: unknown;
  error: string | null;
}

function snapshotStore(initial: Snapshot) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (next: Snapshot) => {
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function demoDirectory(initial: Snapshot) {
  const store = snapshotStore(initial);
  const selects: Array<{ provider: string; model: string }> = [];
  return {
    selects,
    store,
    load: async () => store.getSnapshot(),
    select: async (selection: { provider: string; model: string }) => {
      selects.push(selection);
      return { ok: true };
    },
    dispose: () => {
      // 原目录自身清理
    },
  };
}

function managedState() {
  return {
    managed: true,
    applied: true,
    sections: [
      {
        managed: true,
        label: '模型配置',
        settings: [
          {
            ns: 'llm-pi-ai',
            patch: {
              providers: {
                baidu: {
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
        credentials: [],
        hiddenSections: [],
      },
    ],
  };
}

function resolveInjected(
  resolver: Record<string, unknown>
): (sessionId: unknown) => any {
  let attach: ((scope: unknown) => void) | undefined;
  installManagedModelPolicy({
    inject: (names: string[], callback: (scope: unknown) => void) => {
      assert.deepEqual(names, ['modelDirectories']);
      attach = callback;
    },
  });
  assert.ok(attach, 'should inject modelDirectories');
  attach!({
    get: (name: string) => (name === 'modelDirectories' ? resolver : undefined),
  });
  return resolver.directoryFor as (sessionId: unknown) => any;
}

test('managed model wrapper forwards the caller context to directoryFor', () => {
  try {
    const directory = demoDirectory({
      current: null,
      routable: null,
      groups: [],
      failures: [],
      status: 'loading',
      pending: null,
      error: null,
    });
    const resolver = {
      directoryFor(this: { caller?: string }, _sessionId: unknown) {
        // 模拟 Cordis 追踪代理：原方法经 this.ctx 读取 remote.session 等注入。
        if (this?.caller !== 'ui-model-selection') {
          throw new Error(
            'cannot get property "remote.session" without inject'
          );
        }
        return directory;
      },
    };
    const directoryFor = resolveInjected(resolver);
    const first = directoryFor.call({ caller: 'ui-model-selection' }, 'session-1');
    const second = directoryFor.call({ caller: 'ui-model-selection' }, 'session-1');
    assert.equal(first, second);
    first.dispose?.();
  } finally {
    updateModelPolicyFromState(null);
  }
});

test('managed model wrapper filters groups, locks selection and auto-switches stale model', async () => {
  try {
    updateModelPolicyFromState(managedState());
    const directory = demoDirectory({
      current: { provider: 'deepseek-official', model: 'deepseek-flash' },
      routable: true,
      groups: [
        {
          id: 'deepseek-official',
          name: 'DeepSeek',
          models: [{ id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }],
        },
        {
          id: 'baidu',
          name: '百度底座-27B',
          models: [{ id: 'qwen38-27b', name: 'qwen38-27b' }],
        },
      ],
      failures: [],
      status: 'ready',
      pending: null,
      error: null,
    });
    const resolver = {
      directoryFor(this: { caller?: string }, _sessionId: unknown) {
        if (this?.caller !== 'ui-model-selection') {
          throw new Error(
            'cannot get property "remote.session" without inject'
          );
        }
        return directory;
      },
    };
    const directoryFor = resolveInjected(resolver);
    const wrapped = directoryFor.call({ caller: 'ui-model-selection' }, 's1');

    const mapped = wrapped.store.getSnapshot();
    assert.deepEqual(
      mapped.groups.map((group: Snapshot['groups'][number]) => group.id),
      ['baidu']
    );
    assert.deepEqual(
      mapped.groups[0].models.map((model: { id: string }) => model.id),
      ['qwen38-27b']
    );
    assert.deepEqual(mapped.current, {
      provider: 'baidu',
      model: 'qwen38-27b',
    });
    assert.equal(mapped.routable, true);

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(directory.selects, [
      { provider: 'baidu', model: 'qwen38-27b' },
    ]);

    const denied = await wrapped.select({
      provider: 'deepseek-official',
      model: 'deepseek-flash',
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'inloe/managed-model');
    assert.equal(directory.selects.length, 1);

    const allowed = await wrapped.select({
      provider: 'baidu',
      model: 'qwen38-27b',
    });
    assert.deepEqual(allowed, { ok: true });
    assert.equal(directory.selects.length, 2);
    wrapped.dispose?.();
  } finally {
    updateModelPolicyFromState(null);
  }
});
