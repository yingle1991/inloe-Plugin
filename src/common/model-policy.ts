/** 受管模型白名单与默认模型：服务端与客户端共用的纯逻辑。 */

export interface ModelPolicySection {
  managed: boolean;
  settings: Array<{ ns: string; patch: Record<string, unknown> }>;
}

/** 单个服务商允许的模型；models 为 null 表示该服务商的模型由运行时目录决定（如 deepseek-official）。 */
export interface ManagedProviderPolicy {
  models: string[] | null;
}

export interface ModelPolicy {
  /** 是否存在受管模型配置；false 时不限制任何模型。 */
  active: boolean;
  /** 允许出现在模型选择器里的服务商及其模型白名单。 */
  providers: Record<string, ManagedProviderPolicy>;
  /** 首选默认模型（解析 agent-default-model 或首个服务商首个模型）。 */
  defaultSelection: { provider: string; model: string } | null;
}

export const EMPTY_MODEL_POLICY: ModelPolicy = {
  active: false,
  providers: {},
  defaultSelection: null,
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 从受管配置段派生模型策略。只认 managed=true 的段：
 * - llm-pi-ai.providers ⇒ 各服务商及其 models 白名单；
 * - llm-deepseek（含 apiKeyEnv 等） ⇒ 允许内置 deepseek-official 路由；
 * - agent-default-model ⇒ 默认模型。
 */
export function policyFromSections(
  sections: ModelPolicySection[]
): ModelPolicy {
  const providers: Record<string, ManagedProviderPolicy> = {};
  let defaultSelection: { provider: string; model: string } | null = null;

  for (const section of sections) {
    if (!section.managed) continue;
    for (const entry of section.settings) {
      const patch = asRecord(entry.patch);
      if (!patch) continue;
      if (entry.ns === 'llm-pi-ai') {
        const rawProviders = asRecord(patch.providers);
        if (!rawProviders) continue;
        for (const [providerId, value] of Object.entries(rawProviders)) {
          if (!providerId) continue;
          const profile = asRecord(value) ?? {};
          const models = Array.isArray(profile.models) ? profile.models : [];
          const ids: string[] = [];
          for (const model of models) {
            const item = asRecord(model);
            const id =
              (typeof item?.id === 'string' && item.id) ||
              (typeof item?.name === 'string' && item.name) ||
              (typeof model === 'string' ? model : '');
            if (id && !ids.includes(id)) ids.push(id);
          }
          providers[providerId] = { models: ids };
        }
      } else if (entry.ns === 'llm-deepseek') {
        if (typeof patch.apiKeyEnv === 'string' || typeof patch.baseURL === 'string') {
          providers['deepseek-official'] = { models: null };
        }
      } else if (entry.ns === 'agent-default-model') {
        const provider = typeof patch.provider === 'string' ? patch.provider : '';
        const model = typeof patch.model === 'string' ? patch.model : '';
        if (provider && model) defaultSelection = { provider, model };
      }
    }
  }

  const active = Object.keys(providers).length > 0;
  if (active && !defaultSelection) {
    for (const [providerId, entry] of Object.entries(providers)) {
      if (entry.models && entry.models.length > 0) {
        defaultSelection = { provider: providerId, model: entry.models[0]! };
        break;
      }
    }
  }
  return {
    active,
    providers: active ? providers : {},
    defaultSelection: active ? defaultSelection : null,
  };
}

export function providerAllowed(policy: ModelPolicy, provider: string): boolean {
  return !policy.active || Object.hasOwn(policy.providers, provider);
}

export function modelAllowed(
  policy: ModelPolicy,
  provider: string,
  model: string
): boolean {
  if (!policy.active) return true;
  const entry = policy.providers[provider];
  if (!entry) return false;
  return entry.models === null || entry.models.includes(model);
}
