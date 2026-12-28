import assert from 'node:assert/strict';
import test from 'node:test';

import type { Context } from '@deepseek-ai/cordis';

import type { SessionManager } from '../src/auth';
import { AutoMemory, parseAutoEntries } from '../src/auto-memory';
import type { MemoryStore } from '../src/memory';
import type { SettingsStore } from '../src/store';
import type { LlmService } from '../src/types';

test('parseAutoEntries parses plain and fenced JSON arrays', () => {
  assert.deepEqual(parseAutoEntries('["负责招采平台","回复要简洁"]'), [
    '负责招采平台',
    '回复要简洁',
  ]);
  assert.deepEqual(parseAutoEntries('```json\n["a", "b"]\n```'), ['a', 'b']);
  assert.deepEqual(parseAutoEntries('说明：\n["x"]\n其他'), ['x']);
  assert.deepEqual(parseAutoEntries('[]'), []);
  assert.equal(parseAutoEntries('没有 JSON 输出'), undefined);
  assert.equal(parseAutoEntries('{"key": "value"}'), undefined);
});

interface SavedCall {
  username: string;
  token: string;
  enabled: boolean;
  entries: Array<{ id?: string; text: string; source?: string }>;
}

interface Harness {
  listener: (
    session: { id?: string },
    event: {
      type?: string;
      data?: Record<string, unknown>;
    }
  ) => void;
  saved: SavedCall[];
  llmCalls: Array<{ provider: string; model: string; prompt: string }>;
}

function buildHarness(options: {
  autoSummarize?: boolean;
  memoryEnabled?: boolean;
  username?: () => string | undefined;
}): Harness {
  const saved: SavedCall[] = [];
  const llmCalls: Array<{ provider: string; model: string; prompt: string }> =
    [];
  let listener: Harness['listener'] = () => undefined;

  const llm = {
    async prepareCall(
      config: { provider: string; model: string; maxTokens?: number },
      _signal?: AbortSignal,
      configure?: (
        controls: Record<string, unknown>,
        model: { reasoning?: { efforts?: Array<{ id?: string }> } }
      ) => Record<string, unknown> | undefined
    ) {
      const configured =
        configure?.({ ...config } as Record<string, unknown>, {
          reasoning: { efforts: [{ id: 'low' }] },
        }) ?? (config as unknown as Record<string, unknown>);
      return {
        config: {
          provider: config.provider,
          model: config.model,
          maxTokens: config.maxTokens,
          reasoningEffort: configured['reasoningEffort'],
        },
        async *stream(options: Record<string, unknown>) {
          const prompt = JSON.stringify(
            (
              options['messages'] as Array<{
                content: Array<{ type: string; text?: string }>;
              }>
            )[0]?.content[0]?.text ?? ''
          );
          llmCalls.push({
            provider: config.provider,
            model: config.model,
            prompt: options['system'] as string,
          });
          void prompt;
          yield {
            type: 'text-delta',
            index: 0,
            text: '["用户负责招采平台项目"]',
          };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      };
    },
  } as unknown as LlmService;

  const ctx = {
    on: (name: string, handler: unknown) => {
      assert.equal(name, 'session/event');
      listener = handler as Harness['listener'];
      return () => undefined;
    },
    llm,
  } as unknown as Context;

  const store = {
    current: {
      login: { enabled: true },
      memory: { autoSummarize: options.autoSummarize ?? true },
    },
  } as unknown as SettingsStore;

  const sessions = {
    entries: () => [
      { token: 't', session: { username: 'alice', gatewayToken: 'tok' } },
    ],
  } as unknown as SessionManager;

  const memoryStore = {
    async fetch() {
      return {
        enabled: options.memoryEnabled ?? true,
        entries: [
          {
            id: 'm1',
            text: '手动条目',
            source: 'manual',
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 'a1',
            text: '旧自动条目',
            source: 'auto',
            createdAt: '',
            updatedAt: '',
          },
        ],
      };
    },
    async save(
      username: string,
      token: string,
      enabled: boolean,
      entries: Array<{ id?: string; text: string; source?: string }>
    ) {
      saved.push({ username, token, enabled, entries });
      return { enabled, entries: [] };
    },
  } as unknown as MemoryStore;

  const auto = new AutoMemory(ctx, store, sessions, memoryStore, {
    minIntervalMs: 0,
    debounceMs: 5,
    username: options.username ?? (() => 'alice'),
  });
  auto.install();
  return { listener, saved, llmCalls };
}

function completedTurn(listener: Harness['listener'], text: string): void {
  listener({ id: 's1' }, { type: 'turn/start', data: { turn: 1 } });
  listener(
    { id: 's1' },
    {
      type: 'user/message',
      data: {
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      },
    }
  );
  listener(
    { id: 's1' },
    {
      type: 'assistant/message',
      data: {
        message: {
          content: [{ type: 'text', text: '好的，我来处理。' }],
          source: { kind: 'model', provider: 'prov', model: 'model-x' },
        },
      },
    }
  );
  listener(
    { id: 's1' },
    {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    }
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('AutoMemory flushes completed turns into auto memory entries', async () => {
  const { listener, saved, llmCalls } = buildHarness({});
  completedTurn(listener, '我在负责集团招采平台项目');
  await wait(60);
  assert.equal(llmCalls.length, 1);
  assert.equal(llmCalls[0]?.provider, 'prov');
  assert.equal(llmCalls[0]?.model, 'model-x');
  assert.equal(saved.length, 1);
  const entries = saved[0]!.entries;
  assert.deepEqual(
    entries.filter((entry) => entry.source === 'manual').map((e) => e.text),
    ['手动条目']
  );
  assert.deepEqual(
    entries.filter((entry) => entry.source === 'auto').map((e) => e.text),
    ['用户负责招采平台项目']
  );
  assert.equal(saved[0]?.enabled, true);
  assert.equal(saved[0]?.token, 'tok');
});

test('AutoMemory skips turns from injected or non-user sources', async () => {
  const { listener, saved } = buildHarness({});
  listener({ id: 's1' }, { type: 'turn/start', data: { turn: 1 } });
  listener(
    { id: 's1' },
    {
      type: 'user/message',
      data: {
        content: [{ type: 'text', text: '注入内容' }],
        source: { kind: 'agent-inject' },
      },
    }
  );
  listener(
    { id: 's1' },
    {
      type: 'assistant/message',
      data: {
        message: {
          content: [{ type: 'text', text: '好的。' }],
          source: { kind: 'model', provider: 'prov', model: 'model-x' },
        },
      },
    }
  );
  listener(
    { id: 's1' },
    {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    }
  );
  await wait(60);
  assert.equal(saved.length, 0);
});

test('AutoMemory respects the global switch and per-user memory switch', async () => {
  const disabled = buildHarness({ autoSummarize: false });
  completedTurn(disabled.listener, '我在负责集团招采平台项目');
  await wait(60);
  assert.equal(disabled.saved.length, 0);
  assert.equal(disabled.llmCalls.length, 0);

  const userOff = buildHarness({ memoryEnabled: false });
  completedTurn(userOff.listener, '我在负责集团招采平台项目');
  await wait(60);
  assert.equal(userOff.saved.length, 0);
});

test('AutoMemory drops turns without a logged-in username', async () => {
  const { listener, saved } = buildHarness({ username: () => undefined });
  completedTurn(listener, '我在负责集团招采平台项目');
  await wait(60);
  assert.equal(saved.length, 0);
});
