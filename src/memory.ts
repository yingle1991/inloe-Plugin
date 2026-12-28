import type {
  GatewayClient,
  GatewayMemory,
  MemoryEntrySource,
} from './gateway';

const CACHE_TTL_MS = 60_000;
const MAX_BLOCK_CHARS = 2000;

interface CacheEntry {
  record: GatewayMemory;
  fetchedAt: number;
}

/**
 * 每用户上下文记忆缓存：按用户名保存从网关拉取的记忆，
 * systemPrompt 渲染时同步读取（60 秒内视为新鲜），避免每次装配都打网关。
 */
export class MemoryStore {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private readonly clientFactory: () => GatewayClient | undefined
  ) {}

  private client(): GatewayClient {
    const client = this.clientFactory();
    if (!client) throw new Error('Inloe 登录控制未启用或网关地址无效');
    return client;
  }

  invalidate(username: string): void {
    this.cache.delete(username);
  }

  /** 同步读取 60 秒内的缓存；缺失或过期返回 undefined。 */
  peek(username: string): GatewayMemory | undefined {
    const entry = this.cache.get(username);
    if (!entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS) return undefined;
    return entry.record;
  }

  /** 加载用户记忆：缓存新鲜直接返回，否则从网关拉取。 */
  async fetch(username: string, token: string): Promise<GatewayMemory> {
    const cached = this.peek(username);
    if (cached) return cached;
    return this.refresh(username, token);
  }

  /** 无条件从网关重取并更新缓存（供刷新循环与其他用户改动后的同步）。 */
  async refresh(username: string, token: string): Promise<GatewayMemory> {
    const record = await this.client().getMemory(token);
    this.cache.set(username, { record, fetchedAt: Date.now() });
    return record;
  }

  /** 缓存新鲜则跳过；否则从网关重取。失败静默，装配继续用旧缓存或空块。 */
  async refreshIfStale(username: string, token: string): Promise<void> {
    if (this.peek(username)) return;
    try {
      await this.refresh(username, token);
    } catch {
      // 网关抖动不视为错误，下一次刷新循环再试。
    }
  }

  async save(
    username: string,
    token: string,
    enabled: boolean,
    entries: Array<{ id?: string; text: string; source?: MemoryEntrySource }>
  ): Promise<GatewayMemory> {
    const record = await this.client().setMemory(token, enabled, entries);
    this.cache.set(username, { record, fetchedAt: Date.now() });
    return record;
  }

  async clear(username: string, token: string): Promise<GatewayMemory> {
    const record = await this.client().clearMemory(token);
    this.cache.set(username, { record, fetchedAt: Date.now() });
    return record;
  }

  /** 渲染注入 systemPrompt 的记忆块；未启用、为空或缓存缺失时返回空串。 */
  render(username: string): string {
    const record = this.peek(username);
    if (!record || !record.enabled || record.entries.length === 0) return '';
    const header = '以下是用户要求你长期记住并遵守的偏好与事实（用户记忆）：';
    const budget = MAX_BLOCK_CHARS - header.length;
    const lines: string[] = [];
    let used = 0;
    for (const entry of record.entries) {
      const line = `- ${entry.text}`;
      if (used > 0 && used + line.length > budget) {
        lines.push('…（记忆过长，其余已省略）');
        break;
      }
      lines.push(line);
      used += line.length;
    }
    return `${header}\n${lines.join('\n')}`;
  }
}
