import type { Context } from '@deepseek-ai/cordis';

import type { SessionManager } from './auth';
import type { MemoryEntrySource } from './gateway';
import type { MemoryStore } from './memory';
import type { SettingsStore } from './store';
import { currentUsername } from './user-context';

const MIN_INTERVAL_MS = 5 * 60_000;
const DEBOUNCE_MS = 15_000;
const MAX_PENDING_TURNS = 12;
const MAX_USER_CHARS = 1500;
const MAX_ANSWER_CHARS = 4000;
const MAX_AUTO_ENTRIES = 20;
const MAX_ENTRY_CHARS = 200;
const HARD_MAX_ENTRY_CHARS = 500;
const MAX_TOTAL_ENTRIES = 50;
const MAX_OUTPUT_TOKENS = 1024;
const LLM_TIMEOUT_MS = 120_000;

/** 与网关/会话事件解耦的结构化形状（Inloe 不依赖 dsh-session/dsh-llm 包）。 */
interface SessionLike {
  id?: string;
}

interface ContentBlockLike {
  type?: string;
  text?: string;
}

interface SessionEventLike {
  type?: string;
  data?: Record<string, unknown>;
}

interface MessageLike {
  content?: ContentBlockLike[];
  source?: { kind?: string; provider?: string; model?: string };
}

interface TurnState {
  username: string;
  userText: string;
  answer: string;
  provider: string;
  model: string;
}

interface CapturedTurn {
  userText: string;
  answer: string;
  provider: string;
  model: string;
}

interface UserBuffer {
  turns: CapturedTurn[];
  lastFlushAt: number;
  flushing: boolean;
  timer?: NodeJS.Timeout;
}

const AUTO_MEMORY_SYSTEM = [
  '你是会话记忆汇总器：根据用户与助手的对话，维护「自动记忆」列表，只收录用户稳定、长期有效的事实与偏好（身份角色、职责、技术栈、项目约定、沟通与工作偏好、长期目标等）。',
  '规则：',
  `1. 一次性任务、临时问题、具体问答内容、代码细节不收录；只写对话中新出现或变化的稳定事实。`,
  '2. 绝不收录任何凭据、密钥、令牌、密码、手机号、身份证号等敏感数据。',
  `3. 输出 JSON 数组（字符串），每项不超过 ${MAX_ENTRY_CHARS} 字，最多 ${MAX_AUTO_ENTRIES} 项，用对话所用语言书写。`,
  '4. 输入包含现有自动记忆：保留仍然有效的条目（可以改写得更准确），删除已过时或被对话推翻的条目，合并重复项。',
  '5. 手动记忆保持不变且不要重复其内容；若无值得长期记住的新信息，输出 []。',
  '只输出 JSON 数组本身，不要任何解释、Markdown 代码块围栏或前后缀。',
].join('\n');

function textOf(blocks: readonly ContentBlockLike[] | undefined): string {
  if (!blocks) return '';
  return blocks
    .filter(
      (block): block is ContentBlockLike & { text: string } =>
        !!block && block.type === 'text' && typeof block.text === 'string'
    )
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** 从模型输出中取出 JSON 字符串数组；解析失败返回 undefined。 */
export function parseAutoEntries(output: string): string[] | undefined {
  const trimmed = output.trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf('[');
  const end = trimmed.lastIndexOf(']');
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (!Array.isArray(parsed)) continue;
      const entries = parsed.filter(
        (item): item is string =>
          typeof item === 'string' && item.trim().length > 0
      );
      return entries;
    } catch {
      // 继续尝试下一个候选
    }
  }
  return undefined;
}

/**
 * 每用户自动记忆汇总器：
 * 监听 `session/event` 折叠完整对话轮次（人类消息 + 助手回复 + 模型路由），
 * 按用户聚批、限频，异步调用 DSH LLM 提炼稳定事实，合并进网关记忆并保存。
 */
export class AutoMemory {
  private readonly turns = new Map<string, TurnState>();
  private readonly buffers = new Map<string, UserBuffer>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly minIntervalMs: number;
  private readonly debounceMs: number;
  private readonly username: () => string | undefined;

  constructor(
    private readonly ctx: Context,
    private readonly store: SettingsStore,
    private readonly sessions: SessionManager,
    private readonly memoryStore: MemoryStore,
    options: {
      minIntervalMs?: number;
      debounceMs?: number;
      username?: () => string | undefined;
    } = {}
  ) {
    this.minIntervalMs = options.minIntervalMs ?? MIN_INTERVAL_MS;
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    this.username = options.username ?? currentUsername;
  }

  install(): () => void {
    type SessionEventListener = (
      session: SessionLike,
      event: SessionEventLike
    ) => void;
    const on = this.ctx.on as unknown as (
      name: string,
      listener: SessionEventListener
    ) => () => void;
    const dispose = on('session/event', (session, event) => {
      this.handleEvent(session, event);
    });
    return () => {
      dispose();
      for (const timer of this.timers) clearTimeout(timer);
      this.timers.clear();
    };
  }

  private handleEvent(session: SessionLike, event: SessionEventLike): void {
    const sessionId = typeof session.id === 'string' ? session.id : '';
    switch (event.type) {
      case 'turn/start': {
        this.turns.set(sessionId, {
          username: this.username() ?? '',
          userText: '',
          answer: '',
          provider: '',
          model: '',
        });
        return;
      }
      case 'user/message': {
        const record = this.turns.get(sessionId);
        if (!record) return;
        const data = event.data;
        const message = data as MessageLike | undefined;
        if (message?.source?.kind !== 'user') return;
        record.userText = truncate(
          `${record.userText}\n${textOf(message.content)}`.trim(),
          MAX_USER_CHARS
        );
        return;
      }
      case 'assistant/message': {
        const record = this.turns.get(sessionId);
        if (!record) return;
        const data = event.data;
        const message = (data?.['message'] ?? data) as MessageLike | undefined;
        if (!message) return;
        record.answer = truncate(textOf(message.content), MAX_ANSWER_CHARS);
        const source = message.source;
        if (typeof source?.provider === 'string' && source.provider) {
          record.provider = source.provider;
        }
        if (typeof source?.model === 'string' && source.model) {
          record.model = source.model;
        }
        return;
      }
      case 'turn/end': {
        const record = this.turns.get(sessionId);
        if (record) this.turns.delete(sessionId);
        if (!record) return;
        const reason = event.data?.['reason'] as { kind?: string } | undefined;
        if (reason?.kind !== 'completed' && reason?.kind !== 'max-tokens') {
          return;
        }
        if (
          !record.username ||
          !record.userText.trim() ||
          !record.answer.trim() ||
          !record.provider ||
          !record.model
        ) {
          return;
        }
        this.enqueue(record.username, {
          userText: record.userText,
          answer: record.answer,
          provider: record.provider,
          model: record.model,
        });
        return;
      }
      /* v8 ignore next -- 其他事件类型与本次汇总无关 */
      default:
        return;
    }
  }

  private enqueue(username: string, turn: CapturedTurn): void {
    let buffer = this.buffers.get(username);
    if (!buffer) {
      buffer = { turns: [], lastFlushAt: 0, flushing: false };
      this.buffers.set(username, buffer);
    }
    buffer.turns.push(turn);
    while (buffer.turns.length > MAX_PENDING_TURNS) buffer.turns.shift();
    if (buffer.timer || buffer.flushing) return;
    const elapsed = Date.now() - buffer.lastFlushAt;
    const delay = Math.max(
      this.debounceMs,
      buffer.lastFlushAt === 0 ? 0 : this.minIntervalMs - elapsed
    );
    const timer = setTimeout(() => {
      buffer.timer = undefined;
      this.timers.delete(timer);
      void this.flush(username);
    }, delay);
    buffer.timer = timer;
    this.timers.add(timer);
  }

  private async flush(username: string): Promise<void> {
    const buffer = this.buffers.get(username);
    if (!buffer || buffer.turns.length === 0) return;
    if (!this.store.current.login.enabled) {
      buffer.turns = [];
      return;
    }
    if (!this.store.current.memory.autoSummarize) {
      buffer.turns = [];
      return;
    }
    const token = this.sessions
      .entries()
      .find(({ session }) => session.username === username)
      ?.session.gatewayToken;
    if (!token) {
      buffer.turns = [];
      return;
    }
    buffer.flushing = true;
    const turns = buffer.turns.splice(0, buffer.turns.length);
    try {
      const record = await this.memoryStore.fetch(username, token);
      if (!record.enabled) return;
      const manual = record.entries.filter(
        (entry) => entry.source === 'manual'
      );
      const existingAuto = record.entries.filter(
        (entry) => entry.source === 'auto'
      );
      const autoCap = Math.min(
        MAX_TOTAL_ENTRIES - manual.length,
        MAX_AUTO_ENTRIES
      );
      if (autoCap <= 0) return;
      const last = turns[turns.length - 1];
      if (!last) return;
      const prompt = JSON.stringify({
        manual_memories: manual.map((entry) => entry.text),
        existing_auto_memories: existingAuto.map((entry) => entry.text),
        new_dialogues: turns.map((turn) => ({
          user: turn.userText,
          assistant: turn.answer,
        })),
      });
      const output = await this.summarize(last.provider, last.model, prompt);
      const autoTexts = this.sanitizeAutoEntries(
        output,
        manual.map((entry) => entry.text),
        autoCap
      );
      const existingByText = new Map(
        existingAuto.map((entry) => [entry.text, entry.id] as const)
      );
      const autoEntries: Array<{
        id?: string;
        text: string;
        source: MemoryEntrySource;
      }> = autoTexts.map((text) => {
        const id = existingByText.get(text);
        return { ...(id ? { id } : {}), text, source: 'auto' };
      });
      await this.memoryStore.save(username, token, record.enabled, [
        ...manual.map((entry) => ({
          id: entry.id,
          text: entry.text,
          source: 'manual' as const,
        })),
        ...autoEntries,
      ]);
      buffer.lastFlushAt = Date.now();
      console.log(
        `[Inloe] ${username} 自动记忆已更新（${autoEntries.length} 条自动条目）`
      );
    } catch (error) {
      console.warn(
        `[Inloe] ${username} 自动记忆汇总失败：${(error as Error).message}`
      );
    } finally {
      buffer.flushing = false;
      if (buffer.turns.length > 0) {
        // 汇总期间又产生了新轮次：到点后继续处理
        const timer = setTimeout(() => {
          buffer.timer = undefined;
          this.timers.delete(timer);
          void this.flush(username);
        }, this.debounceMs);
        buffer.timer = timer;
        this.timers.add(timer);
      }
    }
  }

  private sanitizeAutoEntries(
    parsed: string[] | undefined,
    manualTexts: string[],
    cap: number
  ): string[] {
    if (!parsed) return [];
    const manualSet = new Set(manualTexts.map((text) => text.toLowerCase()));
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of parsed) {
      const text = raw.trim();
      if (!text) continue;
      if (text.length > HARD_MAX_ENTRY_CHARS) continue;
      const key = text.toLowerCase();
      if (manualSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      result.push(text);
      if (result.length >= cap) break;
    }
    return result;
  }

  private async summarize(
    provider: string,
    model: string,
    prompt: string
  ): Promise<string[] | undefined> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    try {
      const call = await this.ctx.llm.prepareCall(
        { provider, model, maxTokens: MAX_OUTPUT_TOKENS },
        controller.signal,
        (controls, info) => {
          const effort = info.reasoning?.efforts?.[0]?.id;
          return {
            ...controls,
            ...(effort === undefined ? {} : { reasoningEffort: effort }),
          };
        }
      );
      const options = {
        ...call.config,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: prompt }],
          },
        ],
        system: AUTO_MEMORY_SYSTEM,
        signal: controller.signal,
      };
      const texts = new Map<number, string>();
      let finishKind: string | undefined;
      let toolCall = false;
      for await (const chunk of call.stream(options)) {
        switch (chunk.type) {
          case 'text-delta': {
            if (typeof chunk.index !== 'number') break;
            texts.set(
              chunk.index,
              `${texts.get(chunk.index) ?? ''}${chunk.text ?? ''}`
            );
            break;
          }
          case 'block-end': {
            const block = chunk.block;
            if (
              typeof chunk.index === 'number' &&
              block?.type === 'text' &&
              typeof block.text === 'string'
            ) {
              texts.set(chunk.index, block.text);
            }
            break;
          }
          case 'tool-call-delta': {
            toolCall = true;
            break;
          }
          case 'finish': {
            finishKind = chunk.reason?.kind;
            break;
          }
          /* v8 ignore next -- 其余流块与文本提取无关 */
          default:
            break;
        }
      }
      if (finishKind !== 'stop') {
        throw new Error(
          `汇总模型调用以 ${finishKind ?? '未知状态'} 结束，未取得文本输出`
        );
      }
      if (toolCall) {
        throw new Error('汇总模型输出了工具调用，未取得纯文本结果');
      }
      const output = [...texts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, text]) => text)
        .join('');
      return parseAutoEntries(output);
    } finally {
      clearTimeout(timeout);
    }
  }
}
