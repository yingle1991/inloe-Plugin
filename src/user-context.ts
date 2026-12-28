import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';

const storage = new AsyncLocalStorage<string>();

/** systemPrompt 装配时读取当前 HTTP 请求所属的 Inloe 登录用户。 */
export function currentUsername(): string | undefined {
  return storage.getStore();
}

/** 在指定 Inloe 用户的上下文中执行同步/异步逻辑（WS 流式 RPC 等无 HTTP 上下文场景）。 */
export function runAsUser<T>(username: string, fn: () => T): T {
  return storage.run(username, fn);
}

type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse
) => void | Promise<void>;

type ResourceHandler = (...args: unknown[]) => unknown;

interface RouteEntry {
  kind: 'exact' | 'prefix';
  path: string;
  handler?: RouteHandler;
  resource?: unknown;
}

export interface WebServerSurface {
  register(route: RouteEntry): () => void;
  registerFallback(fallback: RouteHandler | { resource?: unknown }): () => void;
  exact?: Map<string, RouteEntry>;
  prefixes?: Map<string, RouteEntry>;
  fallback?: RouteHandler | { resource?: unknown };
}

const wrappedOriginals = new WeakMap<RouteHandler, RouteHandler>();
const wrappedResources = new WeakMap<ResourceHandler, ResourceHandler>();

/**
 * 把 Inloe 登录用户带入 webServer 请求执行链（AsyncLocalStorage）：
 * DSH 的 agent 循环在路由 handler 的异步链内完成 systemPrompt 装配，
 * 因此包装既有 exact/prefixes 路由表并接管 register/registerFallback，
 * 即可让 systemPrompt 段在装配时按请求读取当前用户。
 * 静态资源 fallback 的 resource(request, peer) 同样带入，使首页渲染阶段
 * 也能读到当前用户（多用户隔离下按用户计算初始权限快照）。
 * 返回恢复函数（供 effect 清理）。
 */
export function installUserContext(
  webServer: WebServerSurface,
  resolveUsername: (req: IncomingMessage) => string | undefined
): () => void {
  const wrap = (handler: RouteHandler): RouteHandler => {
    const wrapped: RouteHandler = (req, res) => {
      const username = resolveUsername(req);
      if (username === undefined) return handler(req, res);
      return storage.run(username, () => handler(req, res));
    };
    wrappedOriginals.set(wrapped, handler);
    return wrapped;
  };

  const wrapResource = (resource: ResourceHandler): ResourceHandler => {
    const wrapped: ResourceHandler = function (this: unknown, ...args: unknown[]) {
      const username = resolveUsername(args[0] as IncomingMessage);
      if (username === undefined) return resource.apply(this, args);
      return storage.run(username, () => resource.apply(this, args));
    };
    wrappedResources.set(wrapped, resource);
    return wrapped;
  };

  const wrapFallback = (
    fallback: RouteHandler | { resource?: unknown }
  ): RouteHandler | { resource?: unknown } => {
    if (typeof fallback === 'function') return wrap(fallback);
    if (
      fallback &&
      typeof fallback === 'object' &&
      typeof (fallback as { resource?: unknown }).resource === 'function'
    ) {
      return {
        ...fallback,
        resource: wrapResource(
          (fallback as { resource: ResourceHandler }).resource
        ),
      };
    }
    return fallback;
  };

  const unwrapFallback = (
    fallback: RouteHandler | { resource?: unknown }
  ): RouteHandler | { resource?: unknown } => {
    if (typeof fallback === 'function') {
      return wrappedOriginals.get(fallback) ?? fallback;
    }
    if (
      fallback &&
      typeof fallback === 'object' &&
      typeof (fallback as { resource?: unknown }).resource === 'function'
    ) {
      const resource = (fallback as { resource: ResourceHandler }).resource;
      const original = wrappedResources.get(resource);
      if (original) return { ...fallback, resource: original };
    }
    return fallback;
  };

  const originalRegister = webServer.register.bind(webServer);
  const originalRegisterFallback = webServer.registerFallback.bind(webServer);

  for (const table of [webServer.exact, webServer.prefixes]) {
    if (!table) continue;
    for (const [path, route] of [...table]) {
      if (!route.handler) continue;
      table.set(path, { ...route, handler: wrap(route.handler) });
    }
  }
  if (webServer.fallback) {
    webServer.fallback = wrapFallback(webServer.fallback);
  }

  webServer.register = (route: RouteEntry): (() => void) => {
    if (route.handler) {
      return originalRegister({ ...route, handler: wrap(route.handler) });
    }
    return originalRegister(route);
  };
  webServer.registerFallback = (
    fallback: RouteHandler | { resource?: unknown }
  ): (() => void) => {
    return originalRegisterFallback(wrapFallback(fallback));
  };

  return () => {
    for (const table of [webServer.exact, webServer.prefixes]) {
      if (!table) continue;
      for (const [path, route] of [...table]) {
        if (!route.handler) continue;
        const original = wrappedOriginals.get(route.handler);
        if (original) table.set(path, { ...route, handler: original });
      }
    }
    if (webServer.fallback) {
      webServer.fallback = unwrapFallback(webServer.fallback);
    }
    webServer.register = originalRegister;
    webServer.registerFallback = originalRegisterFallback;
  };
}
