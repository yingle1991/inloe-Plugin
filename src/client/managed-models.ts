import {
  EMPTY_MODEL_POLICY,
  modelAllowed,
  policyFromSections,
  type ModelPolicy,
} from '../common/model-policy';
import { fetchManaged, type ManagedState } from './api';

interface ModelSelectionLike {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

interface ModelDirectoryStateLike {
  current: ModelSelectionLike | null;
  routable: boolean | null;
  groups: Array<{
    id: string;
    name: string;
    models: Array<{ id: string; name: string; [key: string]: unknown }>;
    [key: string]: unknown;
  }>;
  failures: unknown[];
  status: string;
  pending: ModelSelectionLike | null;
  error: string | null;
  [key: string]: unknown;
}

interface DirectoryStoreLike {
  getSnapshot(): ModelDirectoryStateLike;
  subscribe(listener: () => void): () => void;
}

interface ModelDirectoryLike {
  store: DirectoryStoreLike;
  load(): Promise<ModelDirectoryStateLike>;
  select(selection: ModelSelectionLike): Promise<unknown>;
  dispose?: () => void;
}

interface ModelDirectoriesLike {
  directoryFor(sessionId: unknown): ModelDirectoryLike;
}

let policy: ModelPolicy = EMPTY_MODEL_POLICY;
const policyListeners = new Set<() => void>();

export function currentModelPolicy(): ModelPolicy {
  return policy;
}

function setModelPolicy(next: ModelPolicy): void {
  if (JSON.stringify(next) === JSON.stringify(policy)) return;
  policy = next;
  for (const listener of [...policyListeners]) {
    try {
      listener();
    } catch {
      // 单个订阅者异常不影响其他面板刷新
    }
  }
}

export function updateModelPolicyFromState(state: ManagedState | null): void {
  setModelPolicy(state ? policyFromSections(state.sections) : EMPTY_MODEL_POLICY);
}

export function refreshModelPolicy(): Promise<void> {
  return fetchManaged()
    .then((state) => updateModelPolicyFromState(state))
    .catch(() => undefined);
}

function mapState(
  state: ModelDirectoryStateLike,
  currentPolicy: ModelPolicy
): ModelDirectoryStateLike {
  if (!currentPolicy.active || !state || !Array.isArray(state.groups)) {
    return state;
  }
  const groups = state.groups
    .map((group) => {
      const entry = currentPolicy.providers[group.id];
      if (!entry) return null;
      const models =
        entry.models === null
          ? group.models
          : group.models.filter((model) => entry.models!.includes(model.id));
      return models.length > 0 ? { ...group, models } : null;
    })
    .filter((group): group is NonNullable<typeof group> => group !== null);
  const currentRaw = state.current;
  const current =
    currentRaw && modelAllowed(currentPolicy, currentRaw.provider, currentRaw.model)
      ? currentRaw
      : currentPolicy.defaultSelection
        ? { ...currentPolicy.defaultSelection }
        : null;
  const routable =
    state.routable === null
      ? null
      : current !== null &&
        groups.some(
          (group) =>
            group.id === current.provider &&
            group.models.some((model) => model.id === current.model)
        );
  return { ...state, current, routable, groups };
}

function wrapDirectory(original: ModelDirectoryLike): ModelDirectoryLike {
  const listeners = new Set<() => void>();
  let lastOriginalState: ModelDirectoryStateLike | null = null;
  let lastPolicy: ModelPolicy | null = null;
  let lastMapped: ModelDirectoryStateLike | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let retryTarget = '';
  let disposed = false;

  const mapped = (): ModelDirectoryStateLike => {
    const state = original.store.getSnapshot();
    if (state === lastOriginalState && policy === lastPolicy && lastMapped) {
      return lastMapped;
    }
    lastOriginalState = state;
    lastPolicy = policy;
    lastMapped = mapState(state, policy);
    return lastMapped;
  };

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // 忽略单个监听器异常
      }
    }
  };

  /** 老会话若仍选着未受管模型，自动切回控制台默认模型（只对已就绪会话重试有限次数）。 */
  const ensureManagedSelection = () => {
    if (disposed) return;
    const active = policy;
    if (!active.active || !active.defaultSelection) {
      retryCount = 0;
      return;
    }
    const state = original.store.getSnapshot();
    if (!state || state.status !== 'ready' || state.pending) return;
    const currentSelection = state.current;
    if (
      currentSelection &&
      modelAllowed(active, currentSelection.provider, currentSelection.model)
    ) {
      retryCount = 0;
      return;
    }
    const target = active.defaultSelection;
    const targetKey = `${target.provider}/${target.model}`;
    if (targetKey !== retryTarget) {
      retryTarget = targetKey;
      retryCount = 0;
    }
    if (retryTimer !== null || retryCount >= 5) return;
    const delay = retryCount === 0 ? 0 : 1500;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (disposed) return;
      const latest = policy;
      if (!latest.active || !latest.defaultSelection) return;
      const snapshot = original.store.getSnapshot();
      if (!snapshot || snapshot.status !== 'ready' || snapshot.pending) {
        ensureManagedSelection();
        return;
      }
      const now = snapshot.current;
      if (now && modelAllowed(latest, now.provider, now.model)) {
        retryCount = 0;
        return;
      }
      retryCount += 1;
      Promise.resolve(original.select({ ...latest.defaultSelection })).then(
        (result) => {
          const failed =
            !!result &&
            typeof result === 'object' &&
            (result as { ok?: boolean }).ok === false;
          if (failed) ensureManagedSelection();
        },
        () => {
          ensureManagedSelection();
        }
      );
    }, delay);
  };

  const onOriginalChange = () => {
    mapped();
    notify();
    ensureManagedSelection();
  };
  const unsubscribeOriginal = original.store.subscribe(onOriginalChange);

  const onPolicyChange = () => {
    mapped();
    notify();
    ensureManagedSelection();
  };
  policyListeners.add(onPolicyChange);

  const wrappedStore: DirectoryStoreLike = {
    getSnapshot: mapped,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    unsubscribeOriginal();
    policyListeners.delete(onPolicyChange);
  };
  // 会话作用域销毁时框架调用原 directory.dispose()，这里一并解除白名单订阅。
  const originalDispose = original.dispose?.bind(original);
  try {
    original.dispose = () => {
      cleanup();
      originalDispose?.();
    };
  } catch {
    // 原对象不可写时忽略，退化为弱引用回收
  }

  const wrapper: ModelDirectoryLike = {
    store: wrappedStore,
    load: async () => {
      await original.load();
      mapped();
      notify();
      ensureManagedSelection();
      return mapped();
    },
    select: async (selection) => {
      const active = policy;
      if (
        active.active &&
        !modelAllowed(active, selection.provider, selection.model)
      ) {
        return {
          ok: false,
          error: {
            code: 'inloe/managed-model',
            message: '模型由管理员统一配置，当前已锁定为受管模型，无法切换其他模型',
          },
        };
      }
      return original.select(selection);
    },
    dispose: () => {
      cleanup();
      originalDispose?.();
    },
  };

  ensureManagedSelection();
  return wrapper;
}

export function installManagedModelPolicy(ctx: unknown): void {
  const context = ctx as {
    inject?: (names: string[], callback: (scope: unknown) => void) => void;
    get?: (name: string) => unknown;
  };
  let installed = false;
  const attach = (scope: unknown) => {
    if (installed) return;
    const resolver = ((scope as { get?: (name: string) => unknown })?.get?.(
      'modelDirectories'
    ) ?? (scope as { modelDirectories?: unknown })?.modelDirectories) as
      | ModelDirectoriesLike
      | undefined;
    if (!resolver || typeof resolver.directoryFor !== 'function') return;
    installed = true;
    // 保留 Cordis 的调用方上下文：原方法内部经 this.ctx 访问 remote.session 等注入，
    // 若绑定到本插件的 resolver 代理会因缺少注入而抛 "cannot get property without inject"。
    const originalDirectoryFor = resolver.directoryFor;
    const cache = new WeakMap<object, ModelDirectoryLike>();
    try {
      resolver.directoryFor = function (
        this: unknown,
        sessionId: unknown
      ): ModelDirectoryLike {
        const directory = originalDirectoryFor.call(this, sessionId);
        if (!directory || typeof directory !== 'object') return directory;
        const existing = cache.get(directory);
        if (existing) return existing;
        const wrapper = wrapDirectory(directory);
        cache.set(directory, wrapper);
        return wrapper;
      };
    } catch (error) {
      console.warn(
        `[Inloe] 模型目录受管过滤挂载失败：${(error as Error).message}`
      );
    }
  };
  if (typeof context.inject === 'function') {
    context.inject(['modelDirectories'], attach);
  } else {
    attach(context);
  }
}
