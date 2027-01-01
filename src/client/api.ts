import type {
  InloeContext,
  InloeSettings,
  SettingsUpdate,
  SidebarSettings,
} from '../config';

interface ResponseEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface SessionState {
  enabled: boolean;
  username: string | null;
  name: string | null;
  dept: string | null;
  role: string | null;
  tenantId: string | null;
  projectId: string | null;
  permissions: string[];
  expiresAt: number | null;
}

export interface PluginStatus {
  installed: boolean;
  version: string | null;
  profile: string | null;
  config: {
    url?: string;
    sessionFile?: string;
    retryDelayMs?: string;
    maxAttempts?: string;
  } | null;
}

export interface SkillStatus {
  name: string;
  root: string;
  activePath: string;
  installed: boolean;
  enabled: boolean;
  linked: boolean;
  linkTarget: string | null;
  broken: boolean;
}

export interface HealthStatus {
  url: string;
  ok: boolean;
  status?: string;
  latencyMs?: number;
  error?: string;
}

export interface SessionFileStatus {
  exists: boolean;
  username: string | null;
  name: string | null;
  role: string | null;
  dept: string | null;
  expiresAt: number | null;
  expired: boolean | null;
}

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

export interface AgentTaskCreateInput {
  agentProfile: string;
  requirements: string;
  projectId?: string;
  clientRequestId?: string;
  approvalRequired?: boolean;
}

export interface AgentTaskCreateResult {
  taskId: string;
  state: string;
  replayed?: boolean;
  eventsUrl?: string | null;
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
  projectId?: string | null;
  domain?: string;
  taskType?: string;
  agentProfile?: string;
  errorCode?: string | null;
  result?: unknown;
  events?: AgentTaskEvent[];
  approvals?: AgentApproval[];
  approvalsAvailable?: boolean;
  approvalRequired?: boolean;
  toolCallCount?: number;
  degraded?: boolean;
  degradedReason?: string | null;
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
}

export interface AgentProjectList {
  items: AgentProject[];
  total: number;
}

export interface AgentProjectCreateInput {
  name: string;
  code?: string;
  buyer?: string;
  stage?: string;
  note?: string;
  bidderRole?: 'TENDERER' | 'BIDDER';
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

export interface AgentApprovalInput {
  taskId: string;
  approvalId: string;
  decision: 'approve' | 'reject';
  reason?: string;
}

export interface AgentTaskLiveSnapshot {
  taskId: string;
  state: string;
  toolCallCount?: number;
  lastEventId?: string;
  lastEventSeq?: string;
  lastEventLabel?: string;
  lastEventDetail?: string;
  events?: AgentTaskEvent[];
  errorCode?: string | null;
  resultAvailable?: boolean;
}

export interface InloeAppSummary {
  id: number;
  slug: string;
  name: string;
  description?: string;
  status: string;
  accessMode: 'PUBLIC' | 'AUTH' | string;
  accessRoles?: string[];
  accessUsers?: string[];
  currentVersion?: number;
  deployedVersion?: number | null;
  url?: string;
  openUrl?: string;
  canManage?: boolean;
  ownerUserId?: string;
  createdAt?: string;
  updatedAt?: string;
  liveStatus?: string;
  lastError?: string | null;
  manifest?: Record<string, unknown> | null;
  versions?: InloeAppVersion[];
  bindings?: Array<{ agentProfile: string }>;
  error?: { code?: string; message?: string };
}

export interface InloeAppVersion {
  version: number;
  files?: string[];
  note?: string;
  fileCount?: number;
  totalBytes?: number;
  createdAt?: string;
  deployed?: boolean;
}

export interface InloeAppList {
  items: InloeAppSummary[];
  total: number;
  publicBaseUrl: string;
}

export interface InloeAppActionInput {
  appId: number;
  action: 'deploy' | 'rollback' | 'access' | 'stop' | 'restart' | 'delete';
  version?: number;
  accessMode?: 'PUBLIC' | 'AUTH';
  roles?: string[];
  users?: string[];
}

export interface InloeAppLogs {
  items: Array<{ line: string }>;
  total: number;
}

export interface GatewayOpsStatus {
  plugin: PluginStatus;
  skill: SkillStatus;
  health: HealthStatus;
  sessionFile: SessionFileStatus;
}

export interface SkillActionResult {
  action: 'enable' | 'disable' | 'sync';
  ok: boolean;
  message: string;
  skill: SkillStatus;
}

export interface MemoryState {
  enabled: boolean;
  entries: Array<{
    id: string;
    text: string;
    source?: 'manual' | 'auto';
    createdAt?: string;
    updatedAt?: string;
  }>;
}

export interface ManagedSectionView {
  managed: boolean;
  label: string;
  settings: Array<{ ns: string; patch: Record<string, unknown> }>;
  credentials: Array<{ ref: string; masked: string }>;
  hiddenSections: string[];
}

export interface ManagedState {
  managed: boolean;
  applied: boolean;
  sections: ManagedSectionView[];
}

let onUnauthorized: (() => void) | null = null;

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function parseEnvelope<T>(response: Response): Promise<T> {
  const result = (await response.json()) as ResponseEnvelope<T>;
  if (!response.ok || !result.success) {
    if (response.status === 401) {
      if (onUnauthorized) onUnauthorized();
      else window.location.reload();
    }
    throw new Error(result.error ?? `请求失败（${response.status}）`);
  }
  return result.data as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body
      ? { 'Content-Type': 'application/json', ...init.headers }
      : init?.headers,
    cache: 'no-store',
  });
  return parseEnvelope<T>(response);
}

async function requestForm<T>(path: string, form: FormData): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    body: form,
    cache: 'no-store',
  });
  return parseEnvelope<T>(response);
}

export interface LoginMeta {
  login: { enabled: boolean; title: string; subtitle: string };
  /** 后端是否接管未登录页面；false 时前端必须自己出登录遮罩。 */
  pageGate: boolean;
}

export function fetchLoginMeta(): Promise<LoginMeta> {
  return request<LoginMeta>('/inloe/auth/meta');
}

export function login(
  username: string,
  password: string
): Promise<{ redirectUrl: string }> {
  return request<{ redirectUrl: string }>('/inloe/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function fetchContext(): Promise<InloeContext> {
  return request<InloeContext>('/api/inloe/context');
}

export function fetchSession(): Promise<SessionState> {
  return request<SessionState>('/api/inloe/auth/session');
}

export function fetchSettings(): Promise<InloeSettings> {
  return request<InloeSettings>('/api/inloe/settings');
}

export function saveSettings(settings: SettingsUpdate): Promise<InloeSettings> {
  return request<InloeSettings>('/api/inloe/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export function fetchBranding(): Promise<SidebarSettings> {
  return request<SidebarSettings>('/api/inloe/branding');
}

export function saveBranding(
  sidebar: SidebarSettings
): Promise<SidebarSettings> {
  return request<SidebarSettings>('/api/inloe/branding', {
    method: 'PUT',
    body: JSON.stringify({ sidebar }),
  });
}

export function logout(): Promise<{ loggedOut: boolean }> {
  return request<{ loggedOut: boolean }>('/api/inloe/auth/logout', {
    method: 'POST',
  });
}

export function fetchGatewayOpsStatus(): Promise<GatewayOpsStatus> {
  return request<GatewayOpsStatus>('/api/inloe/gateway/status');
}

export function fetchCapabilities(): Promise<CapabilityCatalog> {
  return request<CapabilityCatalog>('/api/inloe/capabilities');
}

export function createAgentTask(
  input: AgentTaskCreateInput
): Promise<AgentTaskCreateResult> {
  return request<AgentTaskCreateResult>('/api/inloe/agents/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getAgentTask(taskId: string): Promise<AgentTaskDetail> {
  return request<AgentTaskDetail>(
    `/api/inloe/agents/tasks?taskId=${encodeURIComponent(taskId)}`
  );
}

export function cancelAgentTask(
  taskId: string
): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/inloe/agents/tasks/cancel', {
    method: 'POST',
    body: JSON.stringify({ taskId }),
  });
}

export function fetchAgentProjects(
  keyword?: string
): Promise<AgentProjectList> {
  const query = keyword?.trim()
    ? `?keyword=${encodeURIComponent(keyword.trim())}`
    : '';
  return request<AgentProjectList>(`/api/inloe/agents/projects${query}`);
}

export function createAgentProject(
  input: AgentProjectCreateInput
): Promise<AgentProject> {
  return request<AgentProject>(
    '/api/inloe/agents/projects',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
}

export function fetchAgentProjectDocuments(
  projectId: string,
  kind = 'tender'
): Promise<AgentProjectDocumentList> {
  const params = new URLSearchParams({ projectId, kind });
  return request<AgentProjectDocumentList>(
    `/api/inloe/agents/projects/documents?${params.toString()}`
  );
}

export function uploadAgentProjectDocument(
  projectId: string,
  file: File,
  options: { kind?: string; subject?: string; version?: string } = {}
): Promise<AgentProjectDocument> {
  const params = new URLSearchParams({
    projectId,
    kind: options.kind || 'tender',
  });
  if (options.subject?.trim()) params.set('subject', options.subject.trim());
  if (options.version?.trim()) params.set('version', options.version.trim());
  const form = new FormData();
  form.append('file', file, file.name);
  return requestForm<AgentProjectDocument>(
    `/api/inloe/agents/projects/documents?${params.toString()}`,
    form
  );
}

export function approveAgentTask(
  input: AgentApprovalInput
): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/inloe/agents/tasks/approve', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface ThinkingEntry {
  turn?: number | string;
  step?: number | string;
  text?: string;
}

export function fetchAgentTaskThinking(
  taskId: string
): Promise<{ entries?: ThinkingEntry[]; [key: string]: unknown }> {
  return request<{ entries?: ThinkingEntry[]; [key: string]: unknown }>(
    `/api/inloe/agents/tasks/thinking?taskId=${encodeURIComponent(taskId)}`
  );
}

export function fetchApps(
  keyword?: string,
  mine = false
): Promise<InloeAppList> {
  const params = new URLSearchParams();
  if (keyword?.trim()) params.set('keyword', keyword.trim());
  if (mine) params.set('mine', 'true');
  const query = params.toString() ? `?${params.toString()}` : '';
  return request<InloeAppList>(`/api/inloe/apps${query}`);
}

export function fetchAppDetail(appId: number): Promise<InloeAppSummary> {
  return request<InloeAppSummary>(
    `/api/inloe/apps/detail?appId=${encodeURIComponent(String(appId))}`
  );
}

export function runAppAction(
  input: InloeAppActionInput
): Promise<InloeAppSummary> {
  return request<InloeAppSummary>('/api/inloe/apps/action', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchAppLogs(
  appId: number,
  tail = 200
): Promise<InloeAppLogs> {
  return request<InloeAppLogs>(
    `/api/inloe/apps/logs?appId=${encodeURIComponent(String(appId))}&tail=${encodeURIComponent(String(tail))}`
  );
}

export function updateSkill(
  action: 'enable' | 'disable' | 'sync'
): Promise<SkillActionResult> {
  return request<SkillActionResult>('/api/inloe/gateway/skill', {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}

export function fetchMemory(): Promise<MemoryState> {
  return request<MemoryState>('/api/inloe/memory');
}

export function saveMemory(
  enabled: boolean,
  entries: Array<{ id?: string; text: string }>
): Promise<MemoryState> {
  return request<MemoryState>('/api/inloe/memory', {
    method: 'PUT',
    body: JSON.stringify({ enabled, entries }),
  });
}

export function clearMemory(): Promise<MemoryState> {
  return request<MemoryState>('/api/inloe/memory', { method: 'DELETE' });
}

export function fetchManaged(): Promise<ManagedState> {
  return request<ManagedState>('/api/inloe/managed');
}

export type PackageKind = 'plugin' | 'skill';

export interface PackageView {
  kind: PackageKind;
  name: string;
  version: string | null;
  catalogVersion: string | null;
  description: string;
  managed: boolean;
  installed: boolean;
  enabled: boolean;
  inCatalog: boolean;
  removable: boolean;
  updateAvailable: boolean;
}

export interface PackageActionResult {
  kind: PackageKind;
  name: string;
  action: 'install' | 'remove' | 'toggle';
  ok: boolean;
  message: string;
  application: string;
}

export function fetchPackages(): Promise<{ packages: PackageView[] }> {
  return request<{ packages: PackageView[] }>('/api/inloe/packages');
}

export function refreshPackages(): Promise<{ packages: PackageView[] }> {
  return request<{ packages: PackageView[] }>('/api/inloe/packages/refresh', {
    method: 'POST',
  });
}

export function installPackage(
  kind: PackageKind,
  name: string
): Promise<PackageActionResult> {
  return request<PackageActionResult>('/api/inloe/packages/install', {
    method: 'POST',
    body: JSON.stringify({ kind, name }),
  });
}

export function removePackage(
  kind: PackageKind,
  name: string
): Promise<PackageActionResult> {
  return request<PackageActionResult>('/api/inloe/packages/remove', {
    method: 'POST',
    body: JSON.stringify({ kind, name }),
  });
}

export function togglePackage(
  kind: PackageKind,
  name: string,
  enabled: boolean
): Promise<PackageActionResult> {
  return request<PackageActionResult>('/api/inloe/packages/toggle', {
    method: 'POST',
    body: JSON.stringify({ kind, name, enabled }),
  });
}
