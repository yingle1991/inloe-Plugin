import path from 'node:path';

import type { Context } from '@deepseek-ai/cordis';

import { installAccessControl, pageGateEnabled } from './access-control';
import { SessionManager } from './auth';
import { AutoMemory } from './auto-memory';
import { GatewayClient, refreshGatewaySessions } from './gateway';
import {
  clearGatewaySession,
  defaultGatewaySessionPath,
  persistGatewaySession,
  readGatewaySession,
} from './gateway-session';
import { installIsolation } from './isolation';
import { ManagedService } from './managed';
import { providerAllowed } from './common/model-policy';
import { MemoryStore } from './memory';
import { PackagesService } from './packages';
import { registerRoutes } from './routes';
import { SettingsStore } from './store';
import { currentUsername, installUserContext } from './user-context';

export const name = 'inloe';
export const inject = ['webServer', 'connection', 'systemPrompt', 'llm'];

/** Host-side options (set through the profile patch, not the web settings page). */
export interface Config {
  /**
   * Persist the gateway login token to `gatewaySessionFile` for local tools.
   * Enable only on single-user desktop installs; a shared web deployment would
   * identify every user as whoever logged in last.
   */
  persistGatewayToken?: boolean;
  /** Override the handoff path; defaults to `$DSH_HOME/zc-gateway.session.json`. */
  gatewaySessionFile?: string;
}

export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const store = await SettingsStore.open();
  const sessions = new SessionManager();
  // 共享 web 部署开启多用户隔离后，落盘网关令牌会让所有用户共用最后登录者，强制关闭。
  const persistGatewayToken =
    config.persistGatewayToken === true && !pageGateEnabled();
  const gatewaySessionFile = config.gatewaySessionFile?.trim()
    ? path.resolve(config.gatewaySessionFile.trim())
    : defaultGatewaySessionPath();
  const memoryStore = new MemoryStore(() => {
    if (!store.current.login.enabled) return undefined;
    try {
      return new GatewayClient(store.current.login.gatewayUrl);
    } catch {
      return undefined;
    }
  });

  installAccessControl(ctx, store, sessions);
  ctx.effect(
    () =>
      installUserContext(ctx.webServer, (req) => {
        if (!store.current.login.enabled) return undefined;
        return sessions.read(req)?.username;
      }),
    'inloe: user context'
  );
  const disposeMemorySection = ctx.systemPrompt.section({
    name: 'inloe:user-memory',
    order: -500,
    // 用户记忆是任意文本，禁用变量插值，保留字面内容。
    interpolate: false,
    text: () => {
      const username = currentUsername();
      if (!username) return '';
      return memoryStore.render(username);
    },
  });
  ctx.effect(() => disposeMemorySection, 'inloe: user memory section');
  const autoMemory = new AutoMemory(ctx, store, sessions, memoryStore);
  ctx.effect(() => autoMemory.install(), 'inloe: auto memory summarizer');
  const managed = new ManagedService(ctx);
  // 受管模型：模型选择器只暴露控制台下发的服务商，内置 DeepSeek 等未受管
  // 路由保留在注册表里（旧会话仍可回退）但不进入模型目录。
  const llmService = (ctx as unknown as {
    get?: (name: string) => unknown;
  }).get?.('llm') as
    | { listProviders?: () => unknown; listModels?: (provider: string) => Promise<unknown> }
    | undefined;
  if (llmService && typeof llmService.listProviders === 'function') {
    try {
      const originalListProviders = llmService.listProviders.bind(llmService);
      llmService.listProviders = () => {
        const providers = originalListProviders();
        const policy = managed.modelPolicy();
        if (!policy.active || !Array.isArray(providers)) return providers;
        return providers.filter((provider) => {
          const id =
            provider && typeof provider === 'object'
              ? (provider as { id?: unknown }).id
              : undefined;
          return typeof id === 'string' && providerAllowed(policy, id);
        });
      };
    } catch (error) {
      console.warn(
        `[Inloe] 模型目录白名单挂载失败：${(error as Error).message}`
      );
    }
  }
  const packages = new PackagesService(ctx);
  const isolation = await installIsolation(ctx, { store, sessions });
  registerRoutes(
    ctx,
    store,
    sessions,
    ctx.connection,
    memoryStore,
    {
      persistGatewayToken,
      gatewaySessionFile,
    },
    managed,
    packages
  );
  if (persistGatewayToken) {
    void readGatewaySession(gatewaySessionFile).then((record) => {
      if (!record || record.expiresAt <= Date.now() / 1000) return;
      void managed.refresh(record.token, record.url).catch((error) => {
        console.warn(
          `[Inloe] 启动时拉取受管配置失败：${(error as Error).message}`
        );
      });
      void packages.refresh(record.token, record.url).catch((error) => {
        console.warn(
          `[Inloe] 启动时同步扩展目录失败：${(error as Error).message}`
        );
      });
    });
  }
  ctx.effect(() => () => sessions.clear(), 'inloe: sessions');
  ctx.effect(() => {
    const timer = setInterval(
      () =>
        void refreshGatewaySessions(
          store,
          sessions,
          persistGatewayToken
            ? () =>
                clearGatewaySession(gatewaySessionFile).catch(() => undefined)
            : undefined,
          persistGatewayToken
            ? (session) => {
                if (!session.gatewayToken) return;
                return persistGatewaySession(gatewaySessionFile, {
                  url: new URL(store.current.login.gatewayUrl).origin,
                  token: session.gatewayToken,
                  expiresAt: session.expiresAt / 1000,
                  identity: {
                    username: session.username,
                    userId: session.userId,
                    name: session.name,
                    dept: session.dept,
                    role: session.role,
                  },
                  permissions: session.permissions ?? [],
                }).catch((error) => {
                  console.warn(
                    `[Inloe] 登录会话落盘更新失败：${(error as Error).message}`
                  );
                });
              }
            : undefined
        ).then(async () => {
          for (const { session } of sessions.entries()) {
            if (!session.gatewayToken) continue;
            await memoryStore.refreshIfStale(
              session.username,
              session.gatewayToken
            );
          }
          try {
            isolation.reconcilePeers();
            void isolation.refreshCatalog();
          } catch (error) {
            console.warn(
              `[Inloe] 隔离状态刷新失败：${(error as Error).message}`
            );
          }
          const token = isolation.managementToken();
          if (token) {
            const gatewayUrl = store.current.login.gatewayUrl;
            await managed.refresh(token, gatewayUrl).catch(() => undefined);
            await packages.refresh(token, gatewayUrl).catch(() => undefined);
          }
        }),
      30 * 1000
    );
    return () => clearInterval(timer);
  }, 'inloe: gateway refresh');
  console.log(
    `[Inloe] 登录控制与左侧栏插件已加载${persistGatewayToken ? '（登录会话落盘：开）' : ''}${pageGateEnabled() ? '（多用户隔离：就绪）' : ''}`
  );
}
