import type { IncomingMessage } from 'node:http';

import type { Context } from '@deepseek-ai/cordis';

import { pageGateEnabled } from '../access-control';
import {
  AgentTaskError,
  approveAgentTask,
  cancelAgentTask,
  createAgentProject,
  createAgentTask,
  getAgentTask,
  getAgentTaskThinking,
  listAgentProjectDocuments,
  listAgentProjects,
  openAgentTaskStream,
  uploadAgentProjectDocument,
  validateTaskId,
  type AgentApprovalInput,
} from '../agents';
import {
  AppApiError,
  getInloeAppDetail,
  getInloeAppLogs,
  listInloeApps,
  runInloeAppAction,
  type AppActionInput,
} from '../apps';
import { fetchCapabilityCatalog } from '../capabilities';
import { LoginThrottle, type InloeSession, type SessionManager } from '../auth';
import { readBrandIcon } from '../brand-asset';
import {
  assertSameOrigin,
  defineRoute,
  HttpError,
  parseJsonBody,
  readRawBody,
  requestOrigin,
} from '../common/http';
import {
  parseSettingsUpdate,
  parseSidebarUpdate,
  publicSettings,
} from '../config';
import { GatewayClient, GatewayError } from '../gateway';
import { JavaAuthClient } from '../java-auth';
import { clearGatewaySession, persistGatewaySession } from '../gateway-session';
import { ManagedService, maskPatch, maskSecret } from '../managed';
import type { MemoryStore } from '../memory';
import {
  applySkillAction,
  collectGatewayOpsStatus,
  type SkillAction,
} from '../ops';
import { PackageError, type PackageKind, PackagesService } from '../packages';
import type { SettingsStore } from '../store';
import { detectProfile } from '../store';
import type { ConnectionService } from '../types';

const throttle = new LoginThrottle();

function isAdmin(session: InloeSession | undefined): boolean {
  return session?.permissions?.includes('admin') ?? false;
}

function mapGatewayError(error: unknown): HttpError {
  if (error instanceof GatewayError) {
    return new HttpError(error.message, error.status);
  }
  if (error instanceof HttpError) return error;
  return new HttpError('网关不可用，请稍后重试', 502);
}

function mapPackageError(error: unknown): HttpError {
  if (error instanceof PackageError) {
    return new HttpError(error.message, error.status);
  }
  return mapGatewayError(error);
}

function mapAgentError(error: unknown): HttpError {
  if (error instanceof AgentTaskError) {
    return new HttpError(error.message, error.status);
  }
  if (error instanceof HttpError) return error;
  return new HttpError('数字员工服务不可用，请稍后重试', 502);
}

function mapAppError(error: unknown): HttpError {
  if (error instanceof AppApiError) {
    return new HttpError(error.message, error.status);
  }
  if (error instanceof HttpError) return error;
  return new HttpError('应用工坊服务不可用，请稍后重试', 502);
}

function validateTarget(body: { kind?: unknown; name?: unknown }): {
  kind: PackageKind;
  name: string;
} {
  const { kind, name } = body;
  if (
    (kind !== 'plugin' && kind !== 'skill') ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 214
  ) {
    throw new HttpError('kind 必须是 plugin/skill 且 name 有效', 400);
  }
  return { kind, name: name.trim() };
}

async function parsePackageTarget(
  req: IncomingMessage
): Promise<{ kind: PackageKind; name: string }> {
  return validateTarget(
    await parseJsonBody<{ kind?: unknown; name?: unknown }>(req, 4 * 1024)
  );
}

/** Local handoff options; disabled by default so shared web installs stay per-user. */
export interface GatewaySessionOptions {
  persistGatewayToken: boolean;
  gatewaySessionFile: string;
}

export function registerRoutes(
  ctx: Context,
  store: SettingsStore,
  sessions: SessionManager,
  connection: ConnectionService,
  memoryStore: MemoryStore,
  options: GatewaySessionOptions = {
    persistGatewayToken: false,
    gatewaySessionFile: '',
  },
  managed: ManagedService = new ManagedService(ctx),
  packages: PackagesService = new PackagesService(ctx)
): void {
  const authorizeApi = (req: IncomingMessage): void => {
    const rejection = connection.requestRejection(req);
    if (rejection === undefined) return;
    throw new HttpError(
      rejection === 403 ? '请求主机不受信任' : '需要登录',
      rejection
    );
  };

  const requireAdmin = (req: IncomingMessage): void => {
    const session = sessions.read(req);
    if (store.current.login.enabled && !isAdmin(session)) {
      throw new HttpError('需要网关管理员权限', 403);
    }
  };

  // 左侧栏品牌/导航配置对已登录用户开放；登录控制与扩展管理仍仅管理员可管理。
  const requireSession = (req: IncomingMessage): void => {
    const session = sessions.read(req);
    if (store.current.login.enabled && !session) {
      throw new HttpError('需要登录', 401);
    }
  };

  const requireAgentSession = (req: IncomingMessage) => {
    const session = sessions.read(req);
    if (!session?.gatewayToken) {
      throw new HttpError(
        store.current.login.enabled
          ? '会话未关联网关，请重新登录'
          : '请先登录 Inloe 账号后使用数字员工',
        401
      );
    }
    return session;
  };

  defineRoute(ctx, {
    path: '/inloe/auth/login',
    method: 'POST',
    handler: async (req, res) => {
      if (connection.requestRejection(req) === 403) {
        throw new HttpError('请求主机不受信任', 403);
      }
      assertSameOrigin(req);
      const login = store.current.login;
      if (!login.enabled) {
        throw new HttpError('Inloe 登录控制未启用', 409);
      }
      const body = await parseJsonBody<{
        username?: unknown;
        password?: unknown;
      }>(req, 16 * 1024);
      if (
        typeof body.username !== 'string' ||
        typeof body.password !== 'string' ||
        body.username.length > 64 ||
        body.password.length > 128 ||
        !body.username ||
        !body.password
      ) {
        throw new HttpError('用户名或密码格式无效', 400);
      }
      const key = `${req.socket.remoteAddress ?? 'unknown'}:${body.username}`;
      const retryAfter = throttle.retryAfter(key);
      if (retryAfter > 0) {
        res.setHeader('Retry-After', retryAfter);
        throw new HttpError(`尝试次数过多，请 ${retryAfter} 秒后重试`, 429);
      }
      const auth = new JavaAuthClient(login.authUrl);
      let result;
      try {
        result = await auth.login(body.username, body.password);
      } catch (error) {
        if (error instanceof GatewayError && error.status === 401) {
          throttle.fail(key);
          throw new HttpError('用户名或密码错误', 401);
        }
        if (error instanceof GatewayError && error.status === 403) {
          throw new HttpError(error.message, 403);
        }
        if (error instanceof GatewayError && error.status === 429) {
          throw new HttpError('网关登录尝试次数过多，请稍后重试', 429);
        }
        throw new HttpError(
          error instanceof GatewayError
            ? error.message
            : '网关不可用，请稍后重试',
          502
        );
      }
      throttle.reset(key);
      const ttlSeconds = Math.min(
        login.sessionHours * 3600,
        Math.max(1, result.expiresIn)
      );
      const issued = sessions.issueToken(
        res,
        {
          ...result.identity,
          permissions: result.permissions,
          gatewayToken: result.token,
        },
        ttlSeconds
      );
      // 桌面壳剥离 Set-Cookie，会话改为绑定壳附加的 dsh-auth cookie，
      // 登录后所有经壳转发的请求自动携带该凭证并通过 Inloe 门。
      if (detectProfile() === 'desktop') {
        sessions.bind(req, issued.token);
      }
      if (options.persistGatewayToken) {
        try {
          await persistGatewaySession(options.gatewaySessionFile, {
            url: new URL(login.gatewayUrl).origin,
            token: result.token,
            expiresAt: Date.now() / 1000 + ttlSeconds,
            identity: { ...result.identity },
            permissions: result.permissions,
          });
        } catch (error) {
          console.warn(`[Inloe] 登录会话落盘失败：${(error as Error).message}`);
        }
      }
      return { redirectUrl: connection.authenticatedUrl(requestOrigin(req)) };
    },
  });

  defineRoute(ctx, {
    path: '/inloe/auth/meta',
    method: 'GET',
    handler: () => {
      const login = store.current.login;
      return {
        login: {
          enabled: login.enabled,
          title: login.title,
          subtitle: login.subtitle,
        },
        pageGate: pageGateEnabled(),
      };
    },
  });

  // 品牌图标同源直出：登录门和标签页 favicon 在未登录时也要取到，不依赖门户或外网可达。
  defineRoute(ctx, {
    path: '/inloe/brand/icon.png',
    method: 'GET',
    handler: async (_req, res) => {
      const icon = await readBrandIcon();
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(icon);
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/auth/session',
    method: 'GET',
    handler: (req) => {
      authorizeApi(req);
      const session = sessions.read(req);
      return {
        enabled: store.current.login.enabled,
        username: session?.username ?? null,
        name: session?.name ?? null,
        dept: session?.dept ?? null,
        role: session?.role ?? null,
        tenantId: session?.tenantId ?? null,
        projectId: session?.projectId ?? null,
        permissions: session?.permissions ?? [],
        expiresAt: session?.expiresAt ?? null,
      };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/context',
    method: 'GET',
    handler: (req) => {
      authorizeApi(req);
      const { login, sidebar } = store.current;
      return {
        login: {
          enabled: login.enabled,
          title: login.title,
          subtitle: login.subtitle,
        },
        sidebar,
      };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/auth/logout',
    method: 'POST',
    handler: async (req, res) => {
      authorizeApi(req);
      assertSameOrigin(req);
      const session = sessions.read(req);
      if (session?.gatewayToken) {
        new JavaAuthClient(store.current.login.authUrl)
          .logout(session.gatewayToken)
          .catch(() => undefined);
      }
      sessions.revoke(req, res);
      if (options.persistGatewayToken) {
        await clearGatewaySession(options.gatewaySessionFile).catch(
          () => undefined
        );
      }
      return { loggedOut: true };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/memory',
    method: ['GET', 'PUT', 'DELETE'],
    handler: async (req) => {
      authorizeApi(req);
      if (req.method !== 'GET') assertSameOrigin(req);
      const session = sessions.read(req);
      if (!session?.gatewayToken) {
        throw new HttpError('会话未关联网关，请重新登录', 401);
      }
      const { username, gatewayToken } = session;
      if (req.method === 'GET') {
        try {
          return await memoryStore.fetch(username, gatewayToken);
        } catch (error) {
          throw mapGatewayError(error);
        }
      }
      if (req.method === 'DELETE') {
        try {
          return await memoryStore.clear(username, gatewayToken);
        } catch (error) {
          throw mapGatewayError(error);
        }
      }
      const body = await parseJsonBody<{
        enabled?: unknown;
        entries?: unknown;
      }>(req, 64 * 1024);
      if (typeof body.enabled !== 'boolean') {
        throw new HttpError('enabled 必须是布尔值', 400);
      }
      if (!Array.isArray(body.entries)) {
        throw new HttpError('entries 必须是数组', 400);
      }
      const entries: Array<{ id?: string; text: string }> = [];
      for (const item of body.entries) {
        if (!item || typeof item !== 'object') {
          throw new HttpError('记忆条目格式无效', 400);
        }
        const entry = item as { id?: unknown; text?: unknown };
        const text = typeof entry.text === 'string' ? entry.text.trim() : '';
        if (!text) throw new HttpError('记忆条目内容不能为空', 400);
        if (text.length > 500)
          throw new HttpError('单条记忆不能超过 500 字', 400);
        const id = typeof entry.id === 'string' ? entry.id : undefined;
        entries.push(id ? { id, text } : { text });
      }
      if (entries.length > 50)
        throw new HttpError('记忆条目不能超过 50 条', 400);
      let current;
      try {
        current = await memoryStore.fetch(username, gatewayToken);
      } catch (error) {
        throw mapGatewayError(error);
      }
      // 面板保存保留既有条目的来源（自动汇总条目保持自动），新增条目为手动
      const sourceById = new Map(
        current.entries.map((entry) => [entry.id, entry.source] as const)
      );
      const sourced = entries.map((entry) => ({
        ...entry,
        source: entry.id ? (sourceById.get(entry.id) ?? 'manual') : 'manual',
      }));
      try {
        return await memoryStore.save(
          username,
          gatewayToken,
          body.enabled,
          sourced
        );
      } catch (error) {
        throw mapGatewayError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/capabilities',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      const session = sessions.read(req);
      try {
        return await fetchCapabilityCatalog(process.env, {
          authUrl: store.current.login.authUrl,
          token: session?.gatewayToken,
        });
      } catch (error) {
        throw mapGatewayError(error);
      }
    },
  });

  // 数字员工任务代理：插件后端换用登录令牌调用 Java /api/tasks，
  // 复用 TaskService 的授权、项目 ACL、清单快照、审计与文档桥接。
  defineRoute(ctx, {
    path: '/api/inloe/agents/tasks',
    method: ['GET', 'POST'],
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const { authUrl } = store.current.login;
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '', 'http://localhost');
          const taskId = validateTaskId(url.searchParams.get('taskId') ?? '');
          return await getAgentTask(taskId, {
            authUrl,
            token: session.gatewayToken!,
          });
        }
        assertSameOrigin(req);
        const body = await parseJsonBody<Record<string, unknown>>(req, 32 * 1024);
        return await createAgentTask(body, {
          authUrl,
          token: session.gatewayToken!,
          session: {
            tenantId: session.tenantId,
            projectId: session.projectId,
          },
        });
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/tasks/cancel',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      const session = requireAgentSession(req);
      try {
        const body = await parseJsonBody<{ taskId?: unknown }>(req, 4 * 1024);
        const taskId = validateTaskId(body.taskId);
        return await cancelAgentTask(taskId, {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/tasks/approve',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      const session = requireAgentSession(req);
      try {
        const body = await parseJsonBody<AgentApprovalInput>(req, 8 * 1024);
        return await approveAgentTask(body, {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/tasks/thinking',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      try {
        const url = new URL(req.url ?? '', 'http://localhost');
        const taskId = validateTaskId(url.searchParams.get('taskId') ?? '');
        return await getAgentTaskThinking(taskId, {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/projects',
    method: ['GET', 'POST'],
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const { authUrl } = store.current.login;
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '', 'http://localhost');
          const keyword = url.searchParams.get('keyword') ?? undefined;
          return await listAgentProjects(keyword, {
            authUrl,
            token: session.gatewayToken!,
          });
        }
        assertSameOrigin(req);
        const body = await parseJsonBody<Record<string, unknown>>(req, 8 * 1024);
        return await createAgentProject(body, {
          authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/projects/documents',
    method: ['GET', 'POST'],
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const { authUrl } = store.current.login;
      const url = new URL(req.url ?? '', 'http://localhost');
      try {
        if (req.method === 'GET') {
          return await listAgentProjectDocuments(
            url.searchParams.get('projectId') ?? '',
            url.searchParams.get('kind') ?? undefined,
            {
              authUrl,
              token: session.gatewayToken!,
            }
          );
        }
        assertSameOrigin(req);
        const contentType = req.headers['content-type'] ?? '';
        const body = await readRawBody(req);
        return await uploadAgentProjectDocument(
          url.searchParams.get('projectId') ?? '',
          {
            kind: url.searchParams.get('kind') ?? undefined,
            subject: url.searchParams.get('subject') ?? undefined,
            version: url.searchParams.get('version') ?? undefined,
            contentType,
            body,
          },
          {
            authUrl,
            token: session.gatewayToken!,
          }
        );
      } catch (error) {
        throw mapAgentError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/agents/tasks/stream',
    method: 'GET',
    handler: async (req, res) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const url = new URL(req.url ?? '', 'http://localhost');
      let taskId: string;
      try {
        taskId = validateTaskId(url.searchParams.get('taskId') ?? '');
      } catch (error) {
        throw mapAgentError(error);
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      res.on('close', abort);
      try {
        const upstream = await openAgentTaskStream(taskId, {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
          signal: controller.signal,
        });
        if (res.writableEnded || res.destroyed) {
          try {
            await upstream.body?.cancel();
          } catch {
            // 客户端已断开，忽略取消异常
          }
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff',
        });
        res.flushHeaders?.();
        const reader = upstream.body!.getReader();
        const cancelReader = () => {
          reader.cancel().catch(() => undefined);
        };
        res.on('close', cancelReader);
        try {
          while (
            !controller.signal.aborted &&
            !res.writableEnded &&
            !res.destroyed
          ) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) res.write(Buffer.from(value));
          }
        } catch {
          // 上游中断或客户端断开时安静收尾
        } finally {
          res.off('close', cancelReader);
          try {
            await reader.cancel();
          } catch {
            // 流已结束时忽略
          }
          if (!res.writableEnded && !res.destroyed) {
            try {
              res.end();
            } catch {
              // 连接已断开
            }
          }
        }
      } catch (error) {
        if (res.headersSent || res.writableEnded || res.destroyed) {
          if (!res.writableEnded && !res.destroyed) {
            try {
              res.end();
            } catch {
              // 连接已断开
            }
          }
          return;
        }
        throw mapAgentError(error);
      } finally {
        res.off('close', abort);
      }
    },
  });

  // 应用工坊代理：列表/详情/日志/动作均复用 Java /api/apps 的权限、审计与 K8s 部署逻辑。
  defineRoute(ctx, {
    path: '/api/inloe/apps',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const url = new URL(req.url ?? '', 'http://localhost');
      try {
        return await listInloeApps(
          {
            keyword: url.searchParams.get('keyword') ?? undefined,
            mine: url.searchParams.get('mine') === 'true',
          },
          {
            authUrl: store.current.login.authUrl,
            token: session.gatewayToken!,
          }
        );
      } catch (error) {
        throw mapAppError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/apps/detail',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const url = new URL(req.url ?? '', 'http://localhost');
      try {
        return await getInloeAppDetail(url.searchParams.get('appId'), {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAppError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/apps/logs',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      const session = requireAgentSession(req);
      const url = new URL(req.url ?? '', 'http://localhost');
      try {
        return await getInloeAppLogs(
          url.searchParams.get('appId'),
          url.searchParams.get('tail') ?? undefined,
          {
            authUrl: store.current.login.authUrl,
            token: session.gatewayToken!,
          }
        );
      } catch (error) {
        throw mapAppError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/apps/action',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      const session = requireAgentSession(req);
      try {
        const body = await parseJsonBody<AppActionInput>(req, 16 * 1024);
        return await runInloeAppAction(body, {
          authUrl: store.current.login.authUrl,
          token: session.gatewayToken!,
        });
      } catch (error) {
        throw mapAppError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/gateway/status',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      requireAdmin(req);
      return collectGatewayOpsStatus(store.current.login.gatewayUrl);
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/managed',
    method: 'GET',
    handler: (req) => {
      authorizeApi(req);
      const state = managed.current();
      return {
        managed: state.managed,
        applied: state.applied,
        sections: state.sections.map((section) => ({
          managed: section.managed,
          label: section.label,
          settings: section.settings.map((entry) => ({
            ns: entry.ns,
            patch: maskPatch(entry.patch),
          })),
          credentials: section.credentials.map((entry) => ({
            ref: entry.ref,
            masked: maskSecret(entry.value),
          })),
          hiddenSections: section.hiddenSections,
        })),
      };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/gateway/skill',
    method: 'POST',
    handler: async (req, res) => {
      authorizeApi(req);
      assertSameOrigin(req);
      requireAdmin(req);
      const body = await parseJsonBody<{ action?: unknown }>(req, 4 * 1024);
      const action = body.action;
      if (action !== 'enable' && action !== 'disable' && action !== 'sync') {
        throw new HttpError('action 必须是 enable / disable / sync', 400);
      }
      return applySkillAction(action as SkillAction);
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/packages',
    method: 'GET',
    handler: async (req) => {
      authorizeApi(req);
      requireAdmin(req);
      return { packages: await packages.list() };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/packages/refresh',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      requireAdmin(req);
      const session = sessions.read(req);
      if (!session?.gatewayToken) {
        throw new HttpError('会话未关联网关，请重新登录', 401);
      }
      try {
        await packages.refresh(
          session.gatewayToken,
          store.current.login.gatewayUrl
        );
      } catch (error) {
        throw mapPackageError(error);
      }
      return { packages: await packages.list() };
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/packages/install',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      requireAdmin(req);
      const session = sessions.read(req);
      if (!session?.gatewayToken) {
        throw new HttpError('会话未关联网关，请重新登录', 401);
      }
      const { kind, name } = await parsePackageTarget(req);
      try {
        return await packages.install(
          kind,
          name,
          session.gatewayToken,
          store.current.login.gatewayUrl
        );
      } catch (error) {
        throw mapPackageError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/packages/remove',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      requireAdmin(req);
      const { kind, name } = await parsePackageTarget(req);
      try {
        return await packages.remove(kind, name);
      } catch (error) {
        throw mapPackageError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/packages/toggle',
    method: 'POST',
    handler: async (req) => {
      authorizeApi(req);
      assertSameOrigin(req);
      requireAdmin(req);
      const body = await parseJsonBody<{
        kind?: unknown;
        name?: unknown;
        enabled?: unknown;
      }>(req, 4 * 1024);
      const { kind, name } = validateTarget(body);
      if (typeof body.enabled !== 'boolean') {
        throw new HttpError('enabled 必须是布尔值', 400);
      }
      try {
        return await packages.toggle(kind, name, body.enabled);
      } catch (error) {
        throw mapPackageError(error);
      }
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/branding',
    method: ['GET', 'PUT'],
    handler: async (req) => {
      authorizeApi(req);
      requireSession(req);
      if (req.method === 'GET') return structuredClone(store.current.sidebar);
      assertSameOrigin(req);
      requireAdmin(req);
      let sidebar: ReturnType<typeof parseSidebarUpdate>;
      try {
        const body = await parseJsonBody<{ sidebar?: unknown }>(
          req,
          64 * 1024
        );
        sidebar = parseSidebarUpdate(body.sidebar ?? body);
      } catch (error) {
        throw new HttpError(
          error instanceof Error ? error.message : '左侧栏配置格式无效',
          400
        );
      }
      const result = await store.update({
        login: store.current.login,
        sidebar,
        memory: store.current.memory,
      });
      return structuredClone(result.sidebar);
    },
  });

  defineRoute(ctx, {
    path: '/api/inloe/settings',
    method: ['GET', 'PUT'],
    handler: async (req, res) => {
      authorizeApi(req);
      if (req.method === 'GET') {
        requireAdmin(req);
        return publicSettings(store.current);
      }
      assertSameOrigin(req);
      requireAdmin(req);
      const patch = parseSettingsUpdate(
        await parseJsonBody<unknown>(req, 64 * 1024)
      );
      const result = await store.update(patch);
      if (!result.login.enabled) {
        sessions.clear();
        sessions.clearCookie(res);
        if (options.persistGatewayToken) {
          await clearGatewaySession(options.gatewaySessionFile).catch(
            () => undefined
          );
        }
      }
      return publicSettings(result);
    },
  });
}
