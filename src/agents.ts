import { randomUUID } from 'node:crypto';

import {
  fetchCapabilityCatalog,
  type CapabilityCatalog,
  type CatalogFallbackOptions,
  type DigitalEmployeeCapability,
} from './capabilities';

const STANDARD_TASK_TYPES: Record<string, string> = {
  'bid-analysis': 'BID_DOCUMENT_ANALYSIS',
  'credit-match': 'BID_DOCUMENT_ANALYSIS',
  'tech-plan': 'BID_DOCUMENT_ANALYSIS',
  'price-analysis': 'BID_DOCUMENT_ANALYSIS',
  'bid-domain-review': 'bid-domain-review',
  'bid-ask': 'bid-ask',
};

const CREATE_TIMEOUT_MS = 20_000;
const TASK_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DOC_KIND_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

export class AgentTaskError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export interface AgentTaskSession {
  tenantId?: string;
  projectId?: string;
}

export interface AgentTaskCreateRequest {
  agentProfile?: unknown;
  requirements?: unknown;
  projectId?: unknown;
  clientRequestId?: unknown;
  approvalRequired?: unknown;
}

export interface AgentTaskCreateResult {
  taskId: string;
  state: string;
  replayed?: boolean;
  eventsUrl?: string | null;
  [key: string]: unknown;
}

export interface AgentTaskEvent {
  taskId?: string;
  eventId?: string;
  seq?: number;
  type?: string;
  label?: string;
  detail?: string;
  payload?: unknown;
  at?: string | null;
  turn?: number | string;
  step?: number | string;
}

export interface AgentApproval {
  approvalId: string;
  tool?: string;
  level?: string;
  reason?: string;
  requestedAt?: string | null;
  resolved?: boolean;
  decision?: string;
  reviewerId?: string;
  resolvedAt?: string | null;
}

export interface AgentTaskDetail {
  taskId: string;
  state: string;
  result?: unknown;
  errorCode?: string | null;
  events?: AgentTaskEvent[];
  approvals?: AgentApproval[];
  degraded?: boolean;
  degradedReason?: string | null;
  approvalsAvailable?: boolean;
  approvalRequired?: boolean;
  toolCallCount?: number;
  [key: string]: unknown;
}

export interface AgentProject {
  projectId: string;
  name?: string;
  code?: string;
  buyer?: string;
  bidderRole?: string;
  deadline?: string | null;
  stage?: string;
  stageLabel?: string;
  note?: string;
  createdAt?: string;
  documentCount?: number;
  clauseCount?: number;
  findingCount?: number;
  [key: string]: unknown;
}

export interface AgentProjectList {
  items: AgentProject[];
  total: number;
}

interface JavaClientOptions {
  authUrl: string;
  token: string;
  session?: AgentTaskSession;
  env?: NodeJS.ProcessEnv;
}

function isGeneralProfile(profile: DigitalEmployeeCapability): boolean {
  return (
    profile.family === 'solution' ||
    profile.family === 'app-workshop' ||
    profile.domain === 'general' ||
    profile.agentProfile.startsWith('sol-') ||
    profile.agentProfile === 'inloe-app-builder'
  );
}

function requiresApproval(profile: DigitalEmployeeCapability): boolean {
  return (
    profile.family === 'app-workshop' ||
    profile.agentProfile === 'inloe-app-builder'
  );
}

export function taskTypeFor(profile: DigitalEmployeeCapability): string {
  return (
    profile.taskType ||
    STANDARD_TASK_TYPES[profile.agentProfile] ||
    profile.agentProfile
  );
}

function baseUrlOf(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AgentTaskError('认证服务地址格式无效', 500);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AgentTaskError('认证服务地址仅支持 HTTP 或 HTTPS', 500);
  }
  return parsed.href.replace(/\/+$/, '');
}

function nonEmptyString(
  value: unknown,
  name: string,
  maxLength: number
): string {
  if (typeof value !== 'string') {
    throw new AgentTaskError(`${name}格式无效`, 400);
  }
  const text = value.trim();
  if (!text) throw new AgentTaskError(`${name}不能为空`, 400);
  if (text.length > maxLength) {
    throw new AgentTaskError(`${name}不能超过 ${maxLength} 个字符`, 400);
  }
  return text;
}

export function validateTaskId(value: unknown): string {
  if (typeof value !== 'string' || !TASK_ID_PATTERN.test(value.trim())) {
    throw new AgentTaskError('任务编号格式无效', 400);
  }
  return value.trim();
}

function javaErrorMessage(payload: unknown, status: number): string {
  const record =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};
  const detail =
    record.error && typeof record.error === 'object'
      ? (record.error as { message?: unknown }).message
      : record.error;
  if (typeof detail === 'string' && detail.trim()) return detail.trim();
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  return `数字员工服务拒绝了请求（${status}）`;
}

async function requestJava<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { Accept: 'application/json', ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AgentTaskError('数字员工服务不可用，请稍后重试', 502);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) {
      throw new AgentTaskError(
        `数字员工服务拒绝了请求（${response.status}）`,
        response.status
      );
    }
    throw new AgentTaskError('数字员工服务返回了无法解析的应答', 502);
  }
  if (!response.ok) {
    throw new AgentTaskError(
      javaErrorMessage(payload, response.status),
      response.status
    );
  }
  const record =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};
  return record as T;
}

async function findProfile(
  agentProfile: string,
  env: NodeJS.ProcessEnv,
  fallback: CatalogFallbackOptions
): Promise<DigitalEmployeeCapability> {
  let catalog: CapabilityCatalog;
  try {
    catalog = await fetchCapabilityCatalog(env, fallback);
  } catch (error) {
    throw new AgentTaskError(
      error instanceof Error ? error.message : '数字员工能力目录不可用',
      502
    );
  }
  if (!catalog.configured) {
    throw new AgentTaskError(
      '未配置 INLOE_DSH_GATEWAY_URL，未接入数字员工能力目录',
      503
    );
  }
  const profile = catalog.profiles.find(
    (item) => item.agentProfile === agentProfile
  );
  if (!profile) {
    throw new AgentTaskError(`未找到数字员工：${agentProfile}`, 400);
  }
  return profile;
}

export async function createAgentTask(
  input: AgentTaskCreateRequest,
  options: JavaClientOptions
): Promise<AgentTaskCreateResult> {
  const agentProfile = nonEmptyString(input.agentProfile, '数字员工标识', 64);
  const requirements = nonEmptyString(input.requirements, '任务描述', 20000);
  if (
    input.approvalRequired !== undefined &&
    typeof input.approvalRequired !== 'boolean'
  ) {
    throw new AgentTaskError('approvalRequired 必须是布尔值', 400);
  }
  const env = options.env ?? process.env;
  const profile = await findProfile(agentProfile, env, {
    authUrl: options.authUrl,
    token: options.token,
  });
  const general = isGeneralProfile(profile);

  let projectId: string | undefined;
  if (!general) {
    const fromRequest =
      typeof input.projectId === 'string' ? input.projectId.trim() : '';
    const fromSession = options.session?.projectId?.trim() ?? '';
    projectId = fromRequest || fromSession;
    if (!projectId) {
      throw new AgentTaskError('该数字员工需要招采项目编号', 400);
    }
    if (projectId.length > 26) {
      throw new AgentTaskError('项目编号不能超过 26 个字符', 400);
    }
  }

  const tenantId =
    options.session?.tenantId?.trim() ||
    (env.INLOE_DSH_TENANT_ID ?? 'tenant_001').trim() ||
    'tenant_001';
  const clientRequestId =
    input.clientRequestId === undefined
      ? `inloe-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
      : nonEmptyString(input.clientRequestId, '请求编号', 64);

  const payload: Record<string, unknown> = {
    tenantId,
    ...(projectId ? { projectId } : {}),
    taskType: taskTypeFor(profile),
    agentProfile: profile.agentProfile,
    clientRequestId,
    input: { requirements },
    context: {
      approvalRequired:
        requiresApproval(profile) || input.approvalRequired === true,
    },
  };
  const raw = await requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/tasks`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    CREATE_TIMEOUT_MS
  );
  const taskId =
    typeof raw.taskId === 'string' ? raw.taskId.trim() : '';
  if (!taskId) {
    throw new AgentTaskError('数字员工服务返回的任务缺少 taskId', 502);
  }
  return {
    ...raw,
    taskId,
    state: typeof raw.state === 'string' ? raw.state : 'QUEUED',
  };
}

export async function getAgentTask(
  taskId: string,
  options: Omit<JavaClientOptions, 'session'>
): Promise<AgentTaskDetail> {
  const safeTaskId = validateTaskId(taskId);
  const raw = await requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/tasks/${encodeURIComponent(safeTaskId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.token}` },
    },
    TASK_TIMEOUT_MS
  );
  return {
    ...raw,
    taskId: typeof raw.taskId === 'string' ? raw.taskId : safeTaskId,
    state: typeof raw.state === 'string' ? raw.state : 'UNKNOWN',
  };
}

export async function cancelAgentTask(
  taskId: string,
  options: Omit<JavaClientOptions, 'session'>
): Promise<Record<string, unknown>> {
  const safeTaskId = validateTaskId(taskId);
  return requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/tasks/${encodeURIComponent(safeTaskId)}/cancel`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${options.token}` },
    },
    TASK_TIMEOUT_MS
  );
}

export async function listAgentProjects(
  keyword: unknown,
  options: Omit<JavaClientOptions, 'session'>
): Promise<AgentProjectList> {
  let query = '';
  if (keyword !== undefined && keyword !== null) {
    if (typeof keyword !== 'string') {
      throw new AgentTaskError('项目关键词格式无效', 400);
    }
    const text = keyword.trim();
    if (text.length > 64) {
      throw new AgentTaskError('项目关键词不能超过 64 个字符', 400);
    }
    if (text) query = `&keyword=${encodeURIComponent(text)}`;
  }
  const raw = await requestJava<{ items?: unknown; total?: unknown }>(
    `${baseUrlOf(options.authUrl)}/api/projects?limit=200${query}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.token}` },
    },
    TASK_TIMEOUT_MS
  );
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .filter(
      (item): item is Record<string, unknown> =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { projectId?: unknown }).projectId === 'string' &&
        !!(item as { projectId: string }).projectId.trim()
    )
    .map((item) => ({
      ...item,
      projectId: String(item.projectId).trim(),
    })) as AgentProject[];
  return {
    items,
    total:
      typeof raw.total === 'number' && Number.isFinite(raw.total)
        ? raw.total
        : items.length,
  };
}

function validateProjectId(value: unknown): string {
  if (typeof value !== 'string' || !PROJECT_ID_PATTERN.test(value.trim())) {
    throw new AgentTaskError('项目编号格式无效', 400);
  }
  return value.trim();
}

function validateDocKind(value: unknown): string {
  if (value === undefined || value === null || value === '') return 'tender';
  if (typeof value !== 'string' || !DOC_KIND_PATTERN.test(value.trim())) {
    throw new AgentTaskError('文件类型格式无效', 400);
  }
  return value.trim();
}

export interface AgentProjectDocument {
  documentId: string;
  projectId?: string;
  kind?: string;
  filename?: string;
  subject?: string | null;
  version?: string | null;
  parseStatus?: string;
  blockCount?: number;
  parseError?: string | null;
  status?: string;
  [key: string]: unknown;
}

export interface AgentProjectDocumentList {
  items: AgentProjectDocument[];
  total: number;
}

function normalizeProjectDocuments(
  raw: unknown
): AgentProjectDocumentList {
  const record =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const items = (Array.isArray(record.items) ? record.items : [])
    .filter(
      (item): item is Record<string, unknown> =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { documentId?: unknown }).documentId === 'string' &&
        !!(item as { documentId: string }).documentId.trim()
    )
    .map((item) => ({
      ...item,
      documentId: String(item.documentId).trim(),
    })) as AgentProjectDocument[];
  return {
    items,
    total:
      typeof record.total === 'number' && Number.isFinite(record.total)
        ? record.total
        : items.length,
  };
}

export async function createAgentProject(
  input: Record<string, unknown>,
  options: Omit<JavaClientOptions, 'session'>
): Promise<AgentProject> {
  const name = nonEmptyString(input.name, '项目名称', 255);
  const payload: Record<string, unknown> = { name };
  for (const [key, label, maxLength] of [
    ['code', '项目编号', 64],
    ['buyer', '采购单位', 255],
    ['stage', '项目阶段', 32],
    ['note', '备注', 1000],
  ] as const) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      throw new AgentTaskError(`${label}格式无效`, 400);
    }
    const text = value.trim();
    if (text.length > maxLength) {
      throw new AgentTaskError(`${label}不能超过 ${maxLength} 个字符`, 400);
    }
    if (text) payload[key] = text;
  }
  const bidderRole =
    typeof input.bidderRole === 'string' && input.bidderRole.trim()
      ? input.bidderRole.trim()
      : 'TENDERER';
  if (bidderRole !== 'TENDERER' && bidderRole !== 'BIDDER') {
    throw new AgentTaskError('项目角色须为 TENDERER 或 BIDDER', 400);
  }
  payload.bidderRole = bidderRole;
  const raw = await requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/projects`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    CREATE_TIMEOUT_MS
  );
  const projectId =
    typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  if (!projectId) {
    throw new AgentTaskError('数字员工服务返回的项目缺少 projectId', 502);
  }
  return { ...raw, projectId } as AgentProject;
}

export async function listAgentProjectDocuments(
  projectId: unknown,
  kind: unknown,
  options: Omit<JavaClientOptions, 'session'>
): Promise<AgentProjectDocumentList> {
  const safeProjectId = validateProjectId(projectId);
  const safeKind = validateDocKind(kind);
  const raw = await requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/projects/${encodeURIComponent(safeProjectId)}/documents?kind=${encodeURIComponent(safeKind)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.token}` },
    },
    TASK_TIMEOUT_MS
  );
  return normalizeProjectDocuments(raw);
}

export async function uploadAgentProjectDocument(
  projectId: unknown,
  input: {
    kind?: unknown;
    subject?: unknown;
    version?: unknown;
    contentType?: string;
    body: Buffer;
  },
  options: Omit<JavaClientOptions, 'session'>
): Promise<AgentProjectDocument> {
  const safeProjectId = validateProjectId(projectId);
  const kind = validateDocKind(input.kind);
  const params = new URLSearchParams({ kind });
  for (const [name, label, maxLength] of [
    ['subject', '投标人全称', 255],
    ['version', '文件版本', 64],
  ] as const) {
    const value = input[name as 'subject' | 'version'];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      throw new AgentTaskError(`${label}格式无效`, 400);
    }
    const text = value.trim();
    if (text.length > maxLength) {
      throw new AgentTaskError(`${label}不能超过 ${maxLength} 个字符`, 400);
    }
    if (text) params.set(name, text);
  }
  const contentType = (input.contentType ?? '').trim();
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new AgentTaskError('上传文件需使用 multipart/form-data', 400);
  }
  const raw = await requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/projects/${encodeURIComponent(safeProjectId)}/documents?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.token}`,
        'Content-Type': contentType,
      },
      body: new Uint8Array(input.body),
    },
    UPLOAD_TIMEOUT_MS
  );
  const documentId =
    typeof raw.documentId === 'string' ? raw.documentId.trim() : '';
  if (!documentId) {
    throw new AgentTaskError('数字员工服务返回的文件缺少 documentId', 502);
  }
  return { ...raw, documentId } as AgentProjectDocument;
}

export interface AgentApprovalInput {
  taskId?: unknown;
  approvalId?: unknown;
  decision?: unknown;
  reason?: unknown;
}

export async function approveAgentTask(
  input: AgentApprovalInput,
  options: Omit<JavaClientOptions, 'session'>
): Promise<Record<string, unknown>> {
  const safeTaskId = validateTaskId(input.taskId);
  const approvalId = nonEmptyString(input.approvalId, '审批编号', 64);
  if (input.decision !== 'approve' && input.decision !== 'reject') {
    throw new AgentTaskError('审批结论必须是 approve 或 reject', 400);
  }
  let reason: string | undefined;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== 'string') {
      throw new AgentTaskError('审批意见格式无效', 400);
    }
    const text = input.reason.trim();
    if (text.length > 2000) {
      throw new AgentTaskError('审批意见不能超过 2000 个字符', 400);
    }
    if (text) reason = text;
  }
  return requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/tasks/${encodeURIComponent(safeTaskId)}/approve`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        approvalId,
        decision: input.decision,
        ...(reason ? { reason } : {}),
      }),
    },
    TASK_TIMEOUT_MS
  );
}

export async function getAgentTaskThinking(
  taskId: string,
  options: Omit<JavaClientOptions, 'session'>
): Promise<Record<string, unknown>> {
  const safeTaskId = validateTaskId(taskId);
  return requestJava<Record<string, unknown>>(
    `${baseUrlOf(options.authUrl)}/api/tasks/${encodeURIComponent(safeTaskId)}/thinking`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.token}` },
    },
    TASK_TIMEOUT_MS
  );
}

export async function openAgentTaskStream(
  taskId: string,
  options: Omit<JavaClientOptions, 'session'> & { signal?: AbortSignal }
): Promise<Response> {
  const safeTaskId = validateTaskId(taskId);
  let response: Response;
  try {
    response = await fetch(
      `${baseUrlOf(options.authUrl)}/api/tasks/${encodeURIComponent(safeTaskId)}/stream`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${options.token}`,
          Accept: 'text/event-stream',
        },
        signal: options.signal,
      }
    );
  } catch {
    if (options.signal?.aborted) {
      throw new AgentTaskError('实时进度连接已取消', 499);
    }
    throw new AgentTaskError('数字员工服务不可用，请稍后重试', 502);
  }
  if (!response.ok) {
    let payload: unknown;
    try {
      const text = await response.text();
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = {};
    }
    throw new AgentTaskError(
      javaErrorMessage(payload, response.status),
      response.status
    );
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('text/event-stream')) {
    try {
      await response.body?.cancel();
    } catch {
      // 忽略取消流时的异常
    }
    throw new AgentTaskError('数字员工服务未返回实时事件流', 502);
  }
  if (!response.body) {
    throw new AgentTaskError('数字员工服务未返回实时事件流', 502);
  }
  return response;
}
