import { GatewayError } from './gateway';

export interface DigitalEmployeeSkill {
  skillId: string;
  name: string;
  description: string;
  dshName?: string;
}

export interface DigitalEmployeeKnowledgeBase {
  provider: string;
  mode: string;
  knowledgebaseIds: string[];
}

export interface CapabilityManifestDocumentInput {
  kind: string;
  required: boolean;
  label: string;
}

export interface CapabilityManifest {
  manifestVersion?: string;
  id: string;
  name: string;
  version?: string;
  family?: string;
  domain?: string;
  summary?: string;
  roles?: string[];
  autonomy?: string;
  approval?: string;
  inputs: {
    project: 'required' | 'optional' | 'none';
    documents: CapabilityManifestDocumentInput[];
    text: { required: boolean; label: string; placeholder?: string };
  };
  steps?: Array<{ id?: string; title?: string; uses?: string[] }>;
  outputs?: unknown;
  acceptance?: string[];
  ui?: { card?: string; tags?: string[]; entry?: string };
  [key: string]: unknown;
}

export interface DigitalEmployeeCapability {
  agentProfile: string;
  family: 'bbmg' | 'solution' | 'app-workshop' | 'standard';
  domain?: 'procurement' | 'general';
  toolAllowlist: string[];
  taskType: string | null;
  label: string | null;
  capability?: CapabilityManifest;
  schemaVersion?: string;
  promptVersion?: string;
  app?: string;
  templateId?: string;
  industry?: string;
  difficulty?: string;
  role?: string;
  description?: string;
  demoQuestions?: string[];
  skills?: DigitalEmployeeSkill[];
  knowledgeBase?: DigitalEmployeeKnowledgeBase;
}

export interface CapabilityCatalog {
  configured: boolean;
  gatewayUrl: string | null;
  profiles: DigitalEmployeeCapability[];
}

export interface CatalogFallbackOptions {
  authUrl?: string;
  token?: string;
}

function normalizeManifest(raw: unknown): CapabilityManifest | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return undefined;
  if (typeof item.name !== 'string' || !item.name.trim()) return undefined;
  const rawInputs =
    item.inputs && typeof item.inputs === 'object' && !Array.isArray(item.inputs)
      ? (item.inputs as Record<string, unknown>)
      : null;
  if (!rawInputs) return undefined;
  const project =
    rawInputs.project === 'required' ||
    rawInputs.project === 'optional' ||
    rawInputs.project === 'none'
      ? rawInputs.project
      : 'none';
  const documents = Array.isArray(rawInputs.documents)
    ? rawInputs.documents.flatMap((rawDoc) => {
        if (!rawDoc || typeof rawDoc !== 'object') return [];
        const doc = rawDoc as Record<string, unknown>;
        if (typeof doc.kind !== 'string' || !doc.kind.trim()) return [];
        return [
          {
            kind: doc.kind.trim(),
            required: doc.required === true,
            label:
              typeof doc.label === 'string' && doc.label.trim()
                ? doc.label.trim()
                : doc.kind.trim(),
          },
        ];
      })
    : [];
  const rawText =
    rawInputs.text && typeof rawInputs.text === 'object'
      ? (rawInputs.text as Record<string, unknown>)
      : {};
  const text: CapabilityManifest['inputs']['text'] = {
    required: rawText.required === true,
    label:
      typeof rawText.label === 'string' && rawText.label.trim()
        ? rawText.label.trim()
        : '补充说明',
  };
  if (typeof rawText.placeholder === 'string' && rawText.placeholder.trim()) {
    text.placeholder = rawText.placeholder;
  }
  const manifest: CapabilityManifest = {
    ...item,
    id: item.id.trim(),
    name: item.name.trim(),
    inputs: { project, documents, text },
  };
  if (typeof item.manifestVersion === 'string') {
    manifest.manifestVersion = item.manifestVersion;
  }
  if (typeof item.version === 'string') manifest.version = item.version;
  if (typeof item.family === 'string') manifest.family = item.family;
  if (typeof item.domain === 'string') manifest.domain = item.domain;
  if (typeof item.summary === 'string') manifest.summary = item.summary;
  if (Array.isArray(item.roles)) {
    manifest.roles = item.roles.filter(
      (role): role is string => typeof role === 'string'
    );
  }
  if (typeof item.autonomy === 'string') manifest.autonomy = item.autonomy;
  if (typeof item.approval === 'string') manifest.approval = item.approval;
  if (Array.isArray(item.acceptance)) {
    manifest.acceptance = item.acceptance.filter(
      (entry): entry is string => typeof entry === 'string'
    );
  }
  if (item.ui && typeof item.ui === 'object' && !Array.isArray(item.ui)) {
    const rawUi = item.ui as Record<string, unknown>;
    const ui: NonNullable<CapabilityManifest['ui']> = {};
    if (typeof rawUi.card === 'string') ui.card = rawUi.card;
    if (typeof rawUi.entry === 'string') ui.entry = rawUi.entry;
    if (Array.isArray(rawUi.tags)) {
      ui.tags = rawUi.tags.filter(
        (tag): tag is string => typeof tag === 'string'
      );
    }
    manifest.ui = ui;
  }
  return manifest;
}

function normalizeProfile(raw: unknown): DigitalEmployeeCapability | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const agentProfile =
    typeof item.agentProfile === 'string' ? item.agentProfile.trim() : '';
  if (!agentProfile) return null;
  const family =
    item.family === 'bbmg'
      ? 'bbmg'
      : item.family === 'solution'
        ? 'solution'
        : item.family === 'app-workshop'
          ? 'app-workshop'
          : 'standard';
  const toolAllowlist = Array.isArray(item.toolAllowlist)
    ? item.toolAllowlist.filter(
        (tool): tool is string => typeof tool === 'string'
      )
    : [];
  const capability: DigitalEmployeeCapability = {
    agentProfile,
    family,
    toolAllowlist,
    taskType: typeof item.taskType === 'string' ? item.taskType : null,
    label: typeof item.label === 'string' ? item.label : null,
  };
  if (item.domain === 'procurement' || item.domain === 'general') {
    capability.domain = item.domain;
  }
  const manifest = normalizeManifest(item.capability);
  if (manifest) capability.capability = manifest;
  if (typeof item.schemaVersion === 'string') {
    capability.schemaVersion = item.schemaVersion;
  }
  if (typeof item.promptVersion === 'string') {
    capability.promptVersion = item.promptVersion;
  }
  if (typeof item.app === 'string') capability.app = item.app;
  for (const key of [
    'templateId',
    'industry',
    'difficulty',
    'role',
    'description',
  ] as const) {
    if (typeof item[key] === 'string') capability[key] = item[key] as string;
  }
  if (Array.isArray(item.demoQuestions)) {
    capability.demoQuestions = item.demoQuestions.filter(
      (question): question is string => typeof question === 'string'
    );
  }
  if (Array.isArray(item.skills)) {
    capability.skills = item.skills.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const skill = raw as Record<string, unknown>;
      if (
        typeof skill.skillId !== 'string' ||
        typeof skill.name !== 'string' ||
        typeof skill.description !== 'string'
      ) {
        return [];
      }
      const normalized: DigitalEmployeeSkill = {
        skillId: skill.skillId,
        name: skill.name,
        description: skill.description,
      };
      if (typeof skill.dshName === 'string' && skill.dshName) {
        normalized.dshName = skill.dshName;
      }
      return [normalized];
    });
  }
  if (item.knowledgeBase && typeof item.knowledgeBase === 'object') {
    const rawKb = item.knowledgeBase as Record<string, unknown>;
    if (
      typeof rawKb.provider === 'string' &&
      typeof rawKb.mode === 'string' &&
      Array.isArray(rawKb.knowledgebaseIds)
    ) {
      capability.knowledgeBase = {
        provider: rawKb.provider,
        mode: rawKb.mode,
        knowledgebaseIds: rawKb.knowledgebaseIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        ),
      };
    }
  }
  return capability;
}

function parseCatalogBaseUrl(rawUrl: string, label: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
    return parsed.href.replace(/\/+$/, '');
  } catch {
    throw new GatewayError(`${label} 格式无效`, 500);
  }
}

/**
 * 复用 INLOE-DSH 网关注册的数字员工目录（标准员工、BBMG 九个、行业方案 sol-* 十个），
 * 不在插件侧重复维护能力清单。优先直连 INLOE_DSH_GATEWAY_URL，未配置时回退到
 * Java 已鉴权的 /api/digital-employees 目录。
 */
export async function fetchCapabilityCatalog(
  env: NodeJS.ProcessEnv = process.env,
  fallback: CatalogFallbackOptions = {}
): Promise<CapabilityCatalog> {
  const rawUrl = (env.INLOE_DSH_GATEWAY_URL ?? '').trim();
  const tenantId =
    (env.INLOE_DSH_TENANT_ID ?? 'tenant_001').trim() || 'tenant_001';
  let endpoint = '';
  let sourceUrl = '';
  let headers: Record<string, string>;
  let unavailableMessage = 'INLOE-DSH 网关不可用，请稍后重试';
  let rejectPrefix = 'INLOE-DSH 网关拒绝了请求';
  let missingProfilesMessage = 'INLOE-DSH 网关能力目录响应缺少 profiles';
  if (rawUrl) {
    const baseUrl = parseCatalogBaseUrl(rawUrl, 'INLOE_DSH_GATEWAY_URL');
    endpoint = `${baseUrl}/internal/agent/profiles`;
    sourceUrl = baseUrl;
    headers = { accept: 'application/json', 'x-inloe-tenant': tenantId };
  } else if (fallback.authUrl && fallback.token) {
    const baseUrl = parseCatalogBaseUrl(fallback.authUrl, '认证服务地址');
    endpoint = `${baseUrl}/api/digital-employees`;
    sourceUrl = baseUrl;
    headers = {
      accept: 'application/json',
      authorization: `Bearer ${fallback.token}`,
    };
    unavailableMessage = '数字员工能力目录不可用，请稍后重试';
    rejectPrefix = '数字员工能力目录服务拒绝了请求';
    missingProfilesMessage = '数字员工能力目录响应缺少 profiles';
  } else {
    return { configured: false, gatewayUrl: null, profiles: [] };
  }
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers,
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new GatewayError(unavailableMessage, 502);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GatewayError('INLOE-DSH 网关返回了无法解析的应答', 502);
  }
  const record =
    payload && typeof payload === 'object'
      ? (payload as { profiles?: unknown; error?: unknown })
      : {};
  if (!response.ok) {
    const error = record.error as { message?: unknown } | string | undefined;
    const message =
      typeof error === 'string'
        ? error
        : typeof error?.message === 'string'
          ? error.message
          : `${rejectPrefix}（${response.status}）`;
    throw new GatewayError(message, response.status);
  }
  if (!Array.isArray(record.profiles)) {
    throw new GatewayError(missingProfilesMessage, 502);
  }
  const profiles = record.profiles
    .map(normalizeProfile)
    .filter((item): item is DigitalEmployeeCapability => item !== null);
  return { configured: true, gatewayUrl: sourceUrl, profiles };
}
