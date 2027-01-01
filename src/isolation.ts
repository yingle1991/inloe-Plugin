import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import type { Context } from '@deepseek-ai/cordis';

import { pageGateEnabled } from './access-control';
import type { InloeSession, SessionManager } from './auth';
import { dshHomePath } from './gateway-session';
import { OwnershipRegistry } from './ownership';
import type { SettingsStore } from './store';
import { currentUsername, runAsUser } from './user-context';

const INLOE_PRINCIPAL_KIND = 'inloe';
const CORDIS_ORIGINAL = Symbol.for('cordis.original');
const REMOTE_EVENT_RESULT_ENDPOINT = '$events/result';

type Disposer = () => void;
type AnyRecord = Record<string, unknown>;
type AnyFn = (...args: unknown[]) => unknown;

/** 转发到浏览器的事件名全集（与 DSH api/remotes 的声明一致）。 */
const FORWARDED_EVENT_NAMES = [
  'agent-preset/selected',
  'approval/request',
  'api-session/activity',
  'api-session/added',
  'api-session/error',
  'api-session/removed',
  'api-session/status',
  'commands/change',
  'deepseek-account/session-expired',
  'deepseek-account/model-sign-in-required',
  'credentials/record-updated',
  'credentials/reference-updated',
  'goal/activation-changed',
  'cordis/request-run',
  'cordis/request-run-resolved',
  'cordis/dynamic-package',
  'cordis/dynamic-retract',
  'cordis/inspect-query',
  'cordis/inspect-query-resolved',
  'llm/adapters-updated',
  'llm/models-updated',
  'permission-presets/catalog-changed',
  'plugin-manager/changed',
  'plugin-manager/install-log',
  'plugin-manager/install-state',
  'plugin-manager/update-state',
  'plugin-market/changed',
  'settings/document-updated',
  'schedule/changed',
  'user-questions/request',
] as const;

/** 携带 session 资源的事件名。 */
const SESSION_EVENT_NAMES = [
  'api-session/activity',
  'api-session/added',
  'api-session/error',
  'api-session/removed',
  'api-session/status',
] as const;

/** 所有静态 Remote 端点（与 DSH 客户端可调用端点全集一致，动态端点由 typert 补齐）。 */
const STATIC_ALL_ENDPOINT_ACTIONS = [
  'account/ackBonusNotified',
  'account/cancelSignIn',
  'account/getBalance',
  'account/getProfile',
  'account/getState',
  'account/getUnnotifiedBonuses',
  'account/hasRunningAccountTasks',
  'account/signOut',
  'account/startSignIn',
  'account/watch',
  'account/watchExpiry',
  'agentPresets/list',
  'agentPresets/read',
  'agentPresets/select',
  'claudeCodeMods/pressBand',
  'claudeCodeMods/watchBand',
  'commands/execute',
  'commands/list',
  'cotTranslation/limits',
  'cotTranslation/translate',
  'credentials/describe',
  'credentials/set',
  'credentials/unset',
  'cuaAccess/applicationIcons',
  'cuaAccess/applications',
  'cuaAccess/enablePersistentPtc',
  'cuaAccess/openSettings',
  'cuaAccess/ptcConfiguration',
  'cuaAccess/requestPermission',
  'cuaAccess/retryApproval',
  'cuaAccess/revoke',
  'cuaAccess/systemStatus',
  'directoryPicker/createDirectory',
  'directoryPicker/list',
  'directoryPicker/pick',
  'dynamicCordisRunner/getClientCode',
  'dynamicCordisRunner/inventory',
  'dynamicCordisRunner/invoke',
  'dynamicCordisRunner/reportClientGuardFailure',
  'dynamicCordisRunner/reportRenderFailure',
  'dynamicCordisRunner/resolveInspectQuery',
  'dynamicCordisRunner/resolveRequestRun',
  'dynamicCordisRunner/runHostHalf',
  'dynamicCordisRunner/settleUserRun',
  'dynamicCordisRunner/stopFromPanel',
  'dynamicCordisRunner/syncInspectManifest',
  'dynamicCordisRunner/undefineFromPanel',
  'fileReferences/list',
  'fileUploads/upload',
  'goals/clear',
  'goals/complete',
  'goals/create',
  'goals/edit',
  'goals/get',
  'goals/pause',
  'goals/resume',
  'job/follow',
  'job/kill',
  'job/list',
  'liveshareShares/audit',
  'liveshareShares/capabilities',
  'liveshareShares/create',
  'liveshareShares/identity',
  'liveshareShares/list',
  'liveshareShares/relay',
  'liveshareShares/setCapabilities',
  'liveshareShares/setRelay',
  'liveshareShares/stop',
  'liveshareShares/testPublish',
  'liveshareShares/testRelay',
  'liveshareShares/updatePermissions',
  'llm/discoverModels',
  'llm/listConfigurableProviders',
  'llm/listProviders',
  'messageFeedback/delete',
  'messageFeedback/list',
  'messageFeedback/put',
  'officeToPdf/generation',
  'officeToPdf/render',
  'permissionPresets/catalog',
  'pluginInventory/list',
  'pluginManager/cancelInstall',
  'pluginManager/inspect',
  'pluginManager/installBundle',
  'pluginManager/listBundles',
  'pluginManager/listPlugins',
  'pluginManager/listVersionExemptions',
  'pluginManager/listVersions',
  'pluginManager/readBundleDetail',
  'pluginManager/registries',
  'pluginManager/removeBundle',
  'pluginManager/setBundleEnabled',
  'pluginManager/setPluginEnabled',
  'pluginManager/setVersionExemption',
  'pluginManager/updateBundle',
  'pluginManager/waitForInstall',
  'pluginMarket/listIndexes',
  'pluginMarket/readEntryDetail',
  'pluginMarket/search',
  'pluginMarket/setIndexes',
  'pluginRegistryProbe/fastest',
  'productAnalytics/enabled',
  'productAnalytics/report',
  'productAnalytics/watchPolicy',
  'remoteAccess/follow',
  'schedule/catalog',
  'schedule/delete',
  'schedule/deleteInactive',
  'schedule/history',
  'schedule/list',
  'schedule/update',
  'session/attachment',
  'session/cancel',
  'session/canOpenWorkspacePath',
  'session/control',
  'session/create',
  'session/events',
  'session/follow',
  'session/fork',
  'session/initializeDefaultModel',
  'session/list',
  'session/modelCatalog',
  'session/observeEvent',
  'session/observeProjections',
  'session/observeState',
  'session/openWorkspacePath',
  'session/page',
  'session/projections',
  'session/prompt',
  'session/rename',
  'session/search',
  'session/selectModel',
  'session/state',
  'session/updateQueue',
  'session/wait',
  'session/workspacePathApplications',
  'sessionFeedback/record',
  'sessionReferenceResolver/candidates',
  'settings/describe',
  'settings/mutate',
  'settings/openSettingsDocument',
  'settings/replace',
  'settings/update',
  'skills/list',
  'speech/cancelPreparation',
  'speech/catalog',
  'speech/configure',
  'speech/follow',
  'speech/prepare',
  'speech/transcribe',
  'subagents/interruptByParent',
  'subagents/prompt',
  'terminal/attach',
  'terminal/close',
  'terminal/create',
  'terminal/environment',
  'terminal/list',
  'terminal/rename',
  'terminal/retain',
  'terminal/shells',
  'toolResults/watch',
  'userQuestions/answer',
  'userQuestions/attachWait',
  'workspace/archiveSession',
  'workspace/create',
  'workspace/delete',
  'workspace/follow',
  'workspace/initializeDefault',
  'workspace/insertBefore',
  'workspace/insertSessionBefore',
  'workspace/pinSession',
  'workspace/rename',
  'workspace/unarchiveSession',
  'workspace/unpinSession',
  'workspaceFiles/changes',
  'workspaceFiles/list',
  'workspaceFiles/read',
  'workspaceFiles/readBytes',
  'workspaceFiles/stat',
] as const;

/** 精确 Fetch 路由：按所属 session 的资源归属放行。 */
const EXACT_SESSION_ROUTES: Record<string, readonly string[]> = {
  '/api/session.export': ['GET', 'HEAD'],
  '/api/session.markdown': ['GET', 'HEAD'],
  '/api/changes.summary': ['GET'],
  '/api/changes.diff': ['GET'],
  '/api/changes.open': ['GET', 'POST'],
  '/api/present.open': ['GET', 'POST'],
  '/api/session/uploadFileBinary': ['POST'],
};

// ── 路径与标识工具 ────────────────────────────────────────────────

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 稳定且安全的目录名：清洗非法字符 + 用户名哈希后缀避免碰撞。 */
export function safeUserDirName(username: string): string {
  const hash = sha256Hex(username).slice(0, 8);
  const cleaned = username
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 40);
  return `${cleaned || 'user'}-${hash}`;
}

export function defaultPersonalBaseDir(): string {
  return path.join(homedir(), 'Documents', 'deepseek-harness');
}

export function personalWorkspaceDir(
  username: string,
  base: string = defaultPersonalBaseDir()
): string {
  return path.join(base, safeUserDirName(username));
}

export function isPathWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  if (relative === '') return true;
  if (relative === '..' || relative.startsWith(`..${path.sep}`)) return false;
  return !path.isAbsolute(relative);
}

export function canonicalPath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** 自底向上解析最近一个已存在的祖先（跟随符号链接），再拼回未创建的尾部。 */
export function canonicalizeTarget(target: string): string {
  const resolved = path.resolve(target);
  const tail: string[] = [];
  let current = resolved;
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

/** 取 Cordis traceable 代理背后的原始实例。 */
export function rawOf<T>(value: T): T {
  try {
    if (value && (typeof value === 'object' || typeof value === 'function')) {
      const original = (value as unknown as Record<symbol, unknown>)[
        CORDIS_ORIGINAL
      ];
      if (original && original !== value) return original as T;
    }
  } catch {
    /* ignore */
  }
  return value;
}

// ── 判定与错误工具 ────────────────────────────────────────────────

export function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is AnyRecord {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value: AnyRecord, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return (
    keys.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function hasOnlyKeys(
  value: AnyRecord,
  required: readonly string[],
  optional: readonly string[]
): boolean {
  const keys = Reflect.ownKeys(value);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every(
      (key) =>
        typeof key === 'string' &&
        (required.includes(key) || optional.includes(key))
    )
  );
}

function stringField(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) return undefined;
  const candidate = value[key];
  return typeof candidate === 'string' && candidate ? candidate : undefined;
}

export function isRemoteJsonValue(value: unknown): boolean {
  return visitJsonValue(value, new Set<object>());
}

function visitJsonValue(value: unknown, ancestors: Set<object>): boolean {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Object.is(value, -0);
  }
  if (typeof value !== 'object') return false;
  if (ancestors.has(value)) return false;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (
        Object.getPrototypeOf(value) !== Array.prototype ||
        Reflect.ownKeys(value).length !== value.length + 1
      ) {
        return false;
      }
      for (let index = 0; index < value.length; index += 1) {
        if (
          !Object.hasOwn(value, index) ||
          !visitJsonValue(value[index], ancestors)
        ) {
          return false;
        }
      }
      return true;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor?.enumerable !== true ||
        !visitJsonValue(
          Reflect.get(value, key),
          ancestors
        )
      ) {
        return false;
      }
    }
    return true;
  } finally {
    ancestors.delete(value);
  }
}

export interface RemoteEventRejection {
  name: string;
  message: string;
  code?: string;
  details?: unknown;
}

export type RemoteEventResult = {
  clientId: string;
  eventId: string;
  outcome:
    | { kind: 'next' }
    | { kind: 'result'; value?: unknown }
    | { kind: 'rejected'; error: RemoteEventRejection };
};

function parseRemoteEventRejection(value: unknown): RemoteEventRejection {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['name', 'message'], ['code', 'details']) ||
    typeof value.name !== 'string' ||
    value.name.length === 0 ||
    typeof value.message !== 'string' ||
    (Object.hasOwn(value, 'code') && typeof value.code !== 'string') ||
    (Object.hasOwn(value, 'details') && !isRemoteJsonValue(value.details))
  ) {
    throw new Error('api gateway: invalid Remote event rejection');
  }
  return {
    name: value.name,
    message: value.message,
    ...(typeof value.code === 'string' ? { code: value.code } : {}),
    ...(Object.hasOwn(value, 'details') ? { details: value.details } : {}),
  };
}

/** 复刻 DSH `parseRemoteEventResult` 的校验，保证错误信封与原生一致。 */
export function parseRemoteEventResult(value: unknown): RemoteEventResult {
  if (
    !isRecord(value) ||
    !exactKeys(value, ['clientId', 'eventId', 'outcome']) ||
    typeof value.clientId !== 'string' ||
    value.clientId.length === 0 ||
    typeof value.eventId !== 'string' ||
    value.eventId.length === 0 ||
    !isRecord(value.outcome)
  ) {
    throw new Error('api gateway: invalid Remote event result');
  }
  const outcome = value.outcome;
  if (outcome.kind === 'next' && exactKeys(outcome, ['kind'])) {
    return {
      clientId: value.clientId,
      eventId: value.eventId,
      outcome: { kind: 'next' },
    };
  }
  if (
    outcome.kind === 'result' &&
    (exactKeys(outcome, ['kind']) || exactKeys(outcome, ['kind', 'value'])) &&
    (!Object.hasOwn(outcome, 'value') || isRemoteJsonValue(outcome.value))
  ) {
    return {
      clientId: value.clientId,
      eventId: value.eventId,
      outcome: Object.hasOwn(outcome, 'value')
        ? { kind: 'result', value: outcome.value }
        : { kind: 'result' },
    };
  }
  if (outcome.kind === 'rejected' && exactKeys(outcome, ['kind', 'error'])) {
    return {
      clientId: value.clientId,
      eventId: value.eventId,
      outcome: {
        kind: 'rejected',
        error: parseRemoteEventRejection(outcome.error),
      },
    };
  }
  throw new Error('api gateway: invalid Remote event result');
}

export function parseRemoteEventResultPayload(
  payload: unknown
): RemoteEventResult {
  if (
    !isRecord(payload) ||
    !isPlainRecord(payload) ||
    Reflect.ownKeys(payload).length !== 1 ||
    !Object.hasOwn(payload, 'args')
  ) {
    throw new Error(
      'typert gateway: Remote event result requires exactly one plain-object args field'
    );
  }
  return parseRemoteEventResult(payload.args);
}

export interface RpcFailureResult {
  ok: false;
  error: { code: string; message: string; details: unknown };
}

export interface RpcSuccessResult {
  ok: true;
  value: undefined;
}

function gatewayFailure(
  code: string,
  endpoint: string,
  detail: string
): RpcFailureResult {
  return {
    ok: false,
    error: {
      code,
      message: `typert gateway: ${endpoint}: ${detail}`,
      details: { endpoint },
    },
  };
}

function internalFailure(message: string): RpcFailureResult {
  return {
    ok: false,
    error: { code: 'gateway/internal', message, details: {} },
  };
}

function failureFromError(error: unknown): RpcFailureResult {
  if (
    isRecord(error) &&
    (error as { isDSHRemoteError?: unknown }).isDSHRemoteError === true &&
    typeof error.code === 'string' &&
    typeof error.message === 'string'
  ) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        details: error.details ?? {},
      },
    };
  }
  return internalFailure(error instanceof Error ? error.message : String(error));
}

/** 构造与 DSH RemoteError 结构一致、可被网关原样转发的拒绝错误。 */
export function deniedRemoteError(action: string, reason: string): Error {
  const error = new Error(
    `remote access: ${action}: access denied (${reason})`
  ) as Error & {
    isDSHRemoteError?: boolean;
    code?: string;
    details?: unknown;
  };
  error.name = 'RemoteError';
  error.isDSHRemoteError = true;
  error.code = 'remote-access/denied';
  error.details = { action, reason };
  return error;
}

export function principalUsername(principal: unknown): string | undefined {
  if (!isRecord(principal)) return undefined;
  if (principal.kind !== INLOE_PRINCIPAL_KIND) return undefined;
  const username = principal.username;
  return typeof username === 'string' && username ? username : undefined;
}

// ── 访问策略 ──────────────────────────────────────────────────────

export interface PolicyConditionRequest {
  readonly action: string;
  readonly resource: { readonly kind: string; readonly id?: string };
  readonly args?: Readonly<AnyRecord>;
}

export type PolicyDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly reason: string };

export interface PolicyRole {
  readonly name: string;
  readonly resource: string;
  readonly actions: readonly string[];
}

export interface PolicyBinding {
  readonly role: PolicyRole;
  readonly resource: { readonly kind: string; readonly id?: string };
  readonly condition?: (request: PolicyConditionRequest) => PolicyDecision;
}

export interface InloeAccessPolicy {
  bindings(principal: unknown): readonly PolicyBinding[];
}

const ALLOW: PolicyDecision = { kind: 'allow' };
const deny = (reason: string): PolicyDecision => ({ kind: 'deny', reason });

const CONDITIONAL_GLOBAL_ACTIONS = new Set([
  'workspace/create',
  'directoryPicker/list',
  'directoryPicker/createDirectory',
  'subagents/prompt',
  'subagents/interruptByParent',
]);

const GLOBAL_ROLE: PolicyRole = {
  name: 'inloe:global',
  resource: 'global',
  actions: [
    'session/create',
    'session/list',
    'session/search',
    'session/control',
    'session/modelCatalog',
    'llm/listProviders',
    'llm/listConfigurableProviders',
    'commands/list',
    'workspace/follow',
    'workspace/initializeDefault',
    'agentPresets/list',
    'agentPresets/read',
    'permissionPresets/catalog',
    'remoteAccess/follow',
  ],
};

const WORKSPACE_CREATE_ROLE: PolicyRole = {
  name: 'inloe:workspace-create',
  resource: 'global',
  actions: ['workspace/create'],
};

const SUBAGENT_ROLE: PolicyRole = {
  name: 'inloe:subagent',
  resource: 'global',
  actions: ['subagents/prompt', 'subagents/interruptByParent'],
};

const DIRECTORY_PICKER_ROLE: PolicyRole = {
  name: 'inloe:directory-picker',
  resource: 'global',
  actions: ['directoryPicker/list', 'directoryPicker/createDirectory'],
};

const WORKSPACE_ROLE: PolicyRole = {
  name: 'inloe:workspace',
  resource: 'workspace',
  actions: [
    'workspace/follow',
    'workspace/rename',
    'workspace/delete',
    'workspace/insertBefore',
    'workspace/insertSessionBefore',
    'workspace/archiveSession',
    'workspace/unarchiveSession',
    'workspace/pinSession',
    'workspace/unpinSession',
    'session/create',
    'session/list',
    'session/control',
    'session/modelCatalog',
    'commands/list',
    ...SESSION_EVENT_NAMES.map((name) => `event:${name}`),
  ],
};

const SESSION_ROLE: PolicyRole = {
  name: 'inloe:session',
  resource: 'session',
  actions: [
    'session/create',
    'session/list',
    'session/search',
    'session/control',
    'session/selectModel',
    'session/modelCatalog',
    'session/rename',
    'session/fork',
    'session/prompt',
    'session/cancel',
    'session/updateQueue',
    'session/attachment',
    'session/page',
    'session/events',
    'session/observeEvent',
    'session/observeProjections',
    'session/observeState',
    'session/state',
    'session/wait',
    'session/follow',
    'session/projections',
    'workspace/follow',
    'workspace/archiveSession',
    'workspace/unarchiveSession',
    'workspace/pinSession',
    'workspace/unpinSession',
    'workspace/insertSessionBefore',
    'commands/list',
    'commands/execute',
    'skills/list',
    'fileUploads/upload',
    'fileReferences/list',
    'toolResults/watch',
    'messageFeedback/list',
    'messageFeedback/put',
    'messageFeedback/delete',
    'sessionFeedback/record',
    'goals/get',
    'goals/create',
    'goals/edit',
    'goals/pause',
    'goals/resume',
    'goals/complete',
    'goals/clear',
    'userQuestions/answer',
    'userQuestions/attachWait',
    'agentPresets/select',
    'workspaceFiles/changes',
    'workspaceFiles/list',
    'workspaceFiles/read',
    'workspaceFiles/readBytes',
    'workspaceFiles/stat',
    ...SESSION_EVENT_NAMES.map((name) => `event:${name}`),
  ],
};

function checkWorkspaceCreate(
  core: Isolation,
  username: string,
  request: PolicyConditionRequest
): PolicyDecision {
  const args = request.args;
  if (args === undefined) return deny('workspace-path-required');
  const payload = isRecord(args.request) ? args.request : args;
  const rawPath = payload.path;
  if (
    typeof rawPath !== 'string' ||
    !rawPath ||
    rawPath.includes('\0') ||
    !path.isAbsolute(rawPath)
  ) {
    return deny('workspace-path-not-allowed');
  }
  const target = canonicalizeTarget(rawPath);
  const existing = core.findWorkspaceByPath(target);
  if (existing) {
    const owner = core.ownership.ownerOfWorkspace(existing.id);
    if (owner === username) return ALLOW;
    return deny('workspace-path-not-allowed');
  }
  return isPathWithin(core.personalRoot(username), target)
    ? ALLOW
    : deny('workspace-path-not-allowed');
}

function isSingleDirectoryName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    !value.includes('\0') &&
    value !== '.' &&
    value !== '..' &&
    !/[/\\]/.test(value)
  );
}

function checkDirectoryPicker(
  core: Isolation,
  username: string,
  request: PolicyConditionRequest
): PolicyDecision {
  if (!core.hasDirectoryPicker()) return deny('directory-picker-unavailable');
  const args = request.args;
  if (!isRecord(args)) return deny('directory-path-required');
  const rawPath = args.path;
  if (request.action === 'directoryPicker/createDirectory') {
    if (
      typeof rawPath !== 'string' ||
      !rawPath ||
      rawPath.includes('\0') ||
      !path.isAbsolute(rawPath)
    ) {
      return deny('directory-path-not-allowed');
    }
    if (!isSingleDirectoryName(args.name)) {
      return deny('directory-name-not-allowed');
    }
    const root = core.personalRoot(username);
    const parent = canonicalizeTarget(rawPath);
    if (!isPathWithin(root, parent)) {
      return deny('directory-path-not-allowed');
    }
    const target = canonicalizeTarget(path.join(parent, args.name));
    return isPathWithin(root, target)
      ? ALLOW
      : deny('directory-path-not-allowed');
  }
  if (request.action === 'directoryPicker/list') {
    if (rawPath === undefined) return ALLOW;
    if (
      typeof rawPath !== 'string' ||
      !rawPath ||
      rawPath.includes('\0') ||
      !path.isAbsolute(rawPath)
    ) {
      return deny('directory-path-not-allowed');
    }
    const target = canonicalizeTarget(rawPath);
    return isPathWithin(core.personalRoot(username), target)
      ? ALLOW
      : deny('directory-path-not-allowed');
  }
  return deny('directory-action-not-allowed');
}

function checkSubagent(
  core: Isolation,
  username: string,
  request: PolicyConditionRequest
): PolicyDecision {
  const args = request.args;
  if (args === undefined) return deny('subagent-session-required');
  const payload = isRecord(args.request) ? args.request : args;
  const parent =
    stringField(payload, 'parentSessionId') ??
    stringField(args, 'parentSessionId');
  const child =
    stringField(payload, 'childSessionId') ??
    stringField(args, 'childSessionId');
  if (!parent || !child) return deny('subagent-session-required');
  if (core.ownership.ownerOfSession(parent) !== username) {
    return deny('session-not-allowed');
  }
  const childOwner = core.ownership.ownerOfSession(child);
  if (childOwner !== undefined && childOwner !== username) {
    return deny('session-not-allowed');
  }
  return ALLOW;
}

export function createInloePolicy(core: Isolation): InloeAccessPolicy {
  const globalResource = { kind: 'global' } as const;
  return {
    bindings(principal: unknown): readonly PolicyBinding[] {
      const username = principalUsername(principal);
      if (!username) return [];
      const bindings: PolicyBinding[] = [];
      const admin = core.isAdminUser(username);
      if (admin) {
        bindings.push({
          role: core.adminGlobalRole(),
          resource: globalResource,
        });
      } else {
        bindings.push({ role: GLOBAL_ROLE, resource: globalResource });
      }
      bindings.push({
        role: SUBAGENT_ROLE,
        resource: globalResource,
        condition: (request) => checkSubagent(core, username, request),
      });
      bindings.push({
        role: WORKSPACE_CREATE_ROLE,
        resource: globalResource,
        condition: (request) => checkWorkspaceCreate(core, username, request),
      });
      bindings.push({
        role: DIRECTORY_PICKER_ROLE,
        resource: globalResource,
        condition: (request) => checkDirectoryPicker(core, username, request),
      });
      const workspaceRole = admin
        ? core.adminWorkspaceRole()
        : WORKSPACE_ROLE;
      const sessionRole = admin ? core.adminSessionRole() : SESSION_ROLE;
      for (const { id, owner } of core.ownership.allWorkspaces()) {
        if (owner !== username) continue;
        bindings.push({
          role: workspaceRole,
          resource: { kind: 'workspace', id },
        });
      }
      for (const { id, owner } of core.ownership.allSessions()) {
        if (owner !== username) continue;
        bindings.push({
          role: sessionRole,
          resource: { kind: 'session', id },
        });
      }
      return bindings;
    },
  };
}

// ── 网关令牌服务（供 zc-gateway 按会话取用，不落盘）────────────────

/** 按发起 HTTP 请求的 Inloe 登录会话解析出的网关令牌与身份。 */
export interface InloeRequestToken {
  token: string;
  identity: {
    username: string;
    userId?: string;
    name?: string;
    dept?: string;
    role?: string;
    tenantId?: string;
    projectId?: string;
  };
}

export interface InloeGatewayTokens {
  tokenForSession(sessionId: string): string | undefined;
  anyActiveToken(): string | undefined;
  managementToken(): string | undefined;
  /** HTTP 路由类插件（招采洞察/投标工作台等）按当前请求的 Inloe 登录会话取该用户的网关令牌。 */
  tokenForRequest(request: unknown): InloeRequestToken | undefined;
  /**
   * 当前部署是否要求请求自带 Inloe 登录会话（共享 Web 且开启登录门时为 true）。
   * 为 true 时路由插件缺会话必须直接拒绝，绝不能回退到共享的落盘会话或服务令牌。
   */
  requiresRequestAuth(): boolean;
}

export interface InloeIsolationService {
  enabled(): boolean;
  currentUsername(): string | undefined;
  isAdminUser(username: string): boolean;
  personalRoot(username: string): string;
  allowedRoots(username: string): string[];
  ownerByCwd(cwd: unknown): string | undefined;
  ownerForPath(path: unknown): string | undefined;
  isPathAllowedForUser(username: string, target: unknown): boolean;
  knownUsers(): string[];
}

export function createTokenService(
  sessions: SessionManager,
  ownership: OwnershipRegistry,
  options: { loginRequired?: () => boolean } = {}
): InloeGatewayTokens {
  const active = (): Array<{ session: InloeSession }> => {
    try {
      return sessions
        .entries()
        .filter(({ session }) => typeof session.gatewayToken === 'string' && session.gatewayToken.length > 0);
    } catch {
      return [];
    }
  };
  const tokenOf = (entry: { session: InloeSession }): string =>
    entry.session.gatewayToken as string;
  const pickAny = (): string | undefined => {
    const entries = active();
    const admin = entries.find(
      ({ session }) => session.permissions?.includes('admin') === true
    );
    const chosen = admin ?? entries[0];
    return chosen ? tokenOf(chosen) : undefined;
  };
  return {
    tokenForSession(sessionId: string): string | undefined {
      if (typeof sessionId !== 'string' || !sessionId) return undefined;
      const owner = ownership.ownerOfSession(sessionId);
      if (!owner) return undefined;
      for (const entry of active()) {
        if (entry.session.username === owner) return tokenOf(entry);
      }
      return undefined;
    },
    anyActiveToken: pickAny,
    managementToken: pickAny,
    tokenForRequest(request: unknown): InloeRequestToken | undefined {
      let session: InloeSession | undefined;
      try {
        session = sessions.read(
          request as unknown as Parameters<SessionManager['read']>[0]
        );
      } catch {
        return undefined;
      }
      if (
        !session ||
        typeof session.gatewayToken !== 'string' ||
        session.gatewayToken.length === 0
      ) {
        return undefined;
      }
      const identity: InloeRequestToken['identity'] = {
        username: session.username,
      };
      if (session.userId) identity.userId = session.userId;
      if (session.name) identity.name = session.name;
      if (session.dept) identity.dept = session.dept;
      if (session.role) identity.role = session.role;
      if (session.tenantId) identity.tenantId = session.tenantId;
      if (session.projectId) identity.projectId = session.projectId;
      return { token: session.gatewayToken, identity };
    },
    requiresRequestAuth(): boolean {
      try {
        return options.loginRequired?.() === true;
      } catch {
        return false;
      }
    },
  };
}

// ── 服务内部使用的宽松结构类型 ────────────────────────────────────

export interface PeerLike {
  id?: string;
  principal?: unknown;
  interactions?: string;
  signal?: AbortSignal;
  dispose?: () => unknown;
}

export interface WorkspaceLike {
  id: string;
  path: string;
  title: string;
  sessionIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface ConnectionRawLike {
  browserPeer?: PeerLike;
  disposed?: boolean;
  fetchRoutes?: Map<string, { methods?: Iterable<string> | ReadonlySet<string> }>;
  admit?: AnyFn;
  admitConnection?: AnyFn;
  createPeer?: AnyFn;
  [key: string]: unknown;
}

interface RemoteAccessRawLike {
  registerPolicy?: AnyFn;
  invalidate?: AnyFn;
  [key: string]: unknown;
}

interface GatewayClientLike {
  peer?: PeerLike;
  signal?: AbortSignal;
  deliveries?: Map<string, unknown>;
  principal?: unknown;
}

interface PendingRemoteEventLike {
  id?: string;
  frame?: { type?: string; agentId?: unknown; event?: unknown };
  deliveries?: Set<unknown>;
}

interface GatewayRawLike {
  remoteEventClients?: Map<string, GatewayClientLike>;
  pendingRemoteEvents?: Map<string, PendingRemoteEventLike>;
  deliverRemoteEvent?: AnyFn;
  receiveRemoteEventResult?: AnyFn;
  dispatchRpc?: AnyFn;
  openWireStream?: AnyFn;
  openRemoteEvents?: AnyFn;
  startRemoteEvent?: AnyFn;
  [key: string]: unknown;
}

interface WorkspaceRegistryLike {
  list?: () => Iterable<unknown>;
  get?: (id: string) => unknown;
  create?: (path: string, title?: string) => Promise<unknown>;
  archivedSessionIds?: unknown;
  [key: string]: unknown;
}

interface SessionPersistenceLike {
  list?: (options?: unknown) => Promise<unknown>;
  stat?: (id: string, options?: unknown) => Promise<unknown>;
  [key: string]: unknown;
}

interface LiveSessionsLike {
  list?: () => unknown;
  get?: (id: string) => unknown;
  [key: string]: unknown;
}

interface TypertLike {
  local?: { list?: () => unknown };
  [key: string]: unknown;
}

interface WebServerRawLike {
  renderIndex?: AnyFn;
  [key: string]: unknown;
}

function normalizeWorkspace(value: unknown): WorkspaceLike | undefined {
  if (!isRecord(value)) return undefined;
  const id =
    typeof value.id === 'string' && value.id
      ? value.id
      : typeof value.workspaceId === 'string' && value.workspaceId
        ? value.workspaceId
        : undefined;
  if (!id) return undefined;
  const sessionIds = Array.isArray(value.sessionIds)
    ? value.sessionIds.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    id,
    path: typeof value.path === 'string' ? value.path : '',
    title: typeof value.title === 'string' ? value.title : '',
    sessionIds,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
  };
}

function snapshotSessionId(snapshot: unknown): string | undefined {
  if (!isRecord(snapshot)) return undefined;
  const header = isRecord(snapshot.header) ? snapshot.header : undefined;
  if (typeof header?.id === 'string' && header.id) return header.id;
  return typeof snapshot.id === 'string' && snapshot.id
    ? snapshot.id
    : undefined;
}

// ── 隔离核心状态 ──────────────────────────────────────────────────

export interface IsolationOptions {
  store: SettingsStore;
  sessions: SessionManager;
  ownership: OwnershipRegistry;
  personalBaseDir?: string;
  attachmentsDir?: string;
}

export class Isolation {
  readonly ownership: OwnershipRegistry;
  private readonly store: SettingsStore;
  private readonly sessions: SessionManager;
  private readonly baseDir: string;
  private readonly attachmentsDir: string;
  private readonly adminUsers = new Set<string>();
  private legacyOwner: string | undefined;
  private legacyWorkspaces = new Set<string>();
  private legacySessions = new Set<string>();
  private registryCollected = false;
  private persistenceCollected = false;
  private readonly knownPersistedSessions = new Set<string>();
  private readonly userPeers = new Map<string, PeerLike>();
  private createPeer: ((options: unknown) => unknown) | undefined;
  private connectionRaw: ConnectionRawLike | undefined;
  private remoteAccessRaw: RemoteAccessRawLike | undefined;
  private typertRaw: TypertLike | undefined;
  private registryRaw: WorkspaceRegistryLike | undefined;
  private persistenceRaw: SessionPersistenceLike | undefined;
  private liveSessions: LiveSessionsLike | undefined;
  private directoryPickerRaw: AnyRecord | undefined;
  private cachedAllActions: readonly string[] | undefined;
  private adminGlobal: PolicyRole | undefined;
  private adminWorkspace: PolicyRole | undefined;
  private adminSession: PolicyRole | undefined;
  private readonly tokens: InloeGatewayTokens;

  constructor(options: IsolationOptions) {
    this.store = options.store;
    this.sessions = options.sessions;
    this.ownership = options.ownership;
    this.baseDir = options.personalBaseDir ?? defaultPersonalBaseDir();
    this.attachmentsDir =
      options.attachmentsDir ??
      path.join(dshHomePath(), 'attachments', 'v1');
    this.tokens = createTokenService(options.sessions, options.ownership);
  }

  tokenForSession(sessionId: string): string | undefined {
    return this.tokens.tokenForSession(sessionId);
  }

  anyActiveToken(): string | undefined {
    return this.tokens.anyActiveToken();
  }

  managementToken(): string | undefined {
    return this.tokens.managementToken();
  }

  /** 共享部署（web profile）且启用了 Inloe 登录时启用多用户隔离。 */
  enabled(): boolean {
    return pageGateEnabled() && this.store.current.login.enabled;
  }

  isAdminSession(session: InloeSession | undefined): boolean {
    return (
      Array.isArray(session?.permissions) && session.permissions.includes('admin')
    );
  }

  readSession(request: unknown): InloeSession | undefined {
    if (!isRecord(request)) return undefined;
    try {
      return this.sessions.read(
        request as unknown as Parameters<SessionManager['read']>[0]
      );
    } catch {
      return undefined;
    }
  }

  // ── 服务与追踪字段 ──

  setConnection(raw: unknown, traceable?: unknown): void {
    if (!isRecord(raw)) return;
    this.connectionRaw = raw as ConnectionRawLike;
    const traceableCreatePeer =
      traceable &&
      (typeof traceable === 'object' || typeof traceable === 'function') &&
      typeof (traceable as { createPeer?: unknown }).createPeer === 'function'
        ? (traceable as { createPeer: (options: unknown) => unknown })
        : undefined;
    if (traceableCreatePeer) {
      this.createPeer = (options) => traceableCreatePeer.createPeer(options);
      return;
    }
    const rawCreatePeer = (raw as ConnectionRawLike).createPeer;
    this.createPeer =
      typeof rawCreatePeer === 'function'
        ? (options) => rawCreatePeer.call(raw, options)
        : undefined;
  }

  setRemoteAccess(raw: unknown): void {
    if (isRecord(raw)) this.remoteAccessRaw = raw as RemoteAccessRawLike;
  }

  setTypert(raw: unknown): void {
    if (isRecord(raw)) {
      this.typertRaw = raw as TypertLike;
      this.cachedAllActions = undefined;
      this.adminGlobal = undefined;
    }
  }

  setRegistry(raw: unknown): void {
    if (isRecord(raw)) this.registryRaw = raw as WorkspaceRegistryLike;
  }

  setPersistence(raw: unknown): void {
    if (isRecord(raw)) this.persistenceRaw = raw as SessionPersistenceLike;
  }

  setLiveSessions(raw: unknown): void {
    if (isRecord(raw)) this.liveSessions = raw as LiveSessionsLike;
  }

  setDirectoryPicker(raw: unknown): void {
    if (
      isRecord(raw) &&
      typeof raw.list === 'function' &&
      typeof raw.createDirectory === 'function'
    ) {
      this.directoryPickerRaw = raw as AnyRecord;
    }
  }

  hasDirectoryPicker(): boolean {
    return this.directoryPickerRaw !== undefined;
  }

  hasRegistry(): boolean {
    return (
      this.registryRaw !== undefined &&
      typeof this.registryRaw.create === 'function'
    );
  }

  // ── 管理员与历史数据认领 ──

  isAdminUser(username: string): boolean {
    if (!username) return false;
    if (this.adminUsers.has(username)) return true;
    let admin = false;
    try {
      for (const { session } of this.sessions.entries()) {
        if (session.username === username && this.isAdminSession(session)) {
          admin = true;
          break;
        }
      }
    } catch {
      /* ignore */
    }
    if (admin) this.noteAdmin(username);
    return admin;
  }

  /** 记录管理员；隔离启用后，未归属的历史资源由首位管理员认领。 */
  noteAdmin(username: string): void {
    if (!username) return;
    this.adminUsers.add(username);
    if (this.legacyOwner === undefined) this.legacyOwner = username;
    try {
      this.collectLegacyCandidatesSync();
      this.claimLegacy();
      if (!this.persistenceCollected) void this.refreshLegacyAsync();
    } catch (error) {
      console.warn(
        `[Inloe] 历史数据归属认领失败：${(error as Error).message}`
      );
    }
  }

  collectLegacyCandidatesSync(): void {
    if (this.registryCollected) return;
    const registry = this.registryRaw;
    if (!registry || typeof registry.list !== 'function') return;
    this.registryCollected = true;
    try {
      for (const workspace of registry.list()) {
        const ws = normalizeWorkspace(workspace);
        if (!ws) continue;
        if (this.ownership.ownerOfWorkspace(ws.id) === undefined) {
          this.legacyWorkspaces.add(ws.id);
        }
        for (const id of ws.sessionIds) {
          if (this.ownership.ownerOfSession(id) === undefined) {
            this.legacySessions.add(id);
          }
        }
      }
    } catch (error) {
      console.warn(
        `[Inloe] 工作区索引读取失败：${(error as Error).message}`
      );
    }
    try {
      const archived = registry.archivedSessionIds;
      const ids =
        archived instanceof Set || Array.isArray(archived)
          ? [...(archived as Iterable<unknown>)]
          : [];
      for (const id of ids) {
        if (
          typeof id === 'string' &&
          id &&
          this.ownership.ownerOfSession(id) === undefined
        ) {
          this.legacySessions.add(id);
        }
      }
    } catch {
      /* ignore */
    }
  }

  private claimLegacy(): boolean {
    const owner = this.legacyOwner;
    if (owner === undefined) return false;
    let changed = false;
    for (const id of [...this.legacyWorkspaces]) {
      this.legacyWorkspaces.delete(id);
      if (
        this.ownership.ownerOfWorkspace(id) === undefined &&
        this.ownership.recordWorkspace(id, owner)
      ) {
        changed = true;
      }
    }
    for (const id of [...this.legacySessions]) {
      this.legacySessions.delete(id);
      if (
        this.ownership.ownerOfSession(id) === undefined &&
        this.ownership.recordSession(id, owner)
      ) {
        changed = true;
      }
    }
    if (changed) {
      this.invalidate(owner);
      void this.ownership.flush();
    }
    return changed;
  }

  async refreshLegacyAsync(): Promise<void> {
    this.collectLegacyCandidatesSync();
    const persistence = this.persistenceRaw;
    if (persistence && typeof persistence.list === 'function') {
      try {
        const snapshots = await persistence.list();
        if (Array.isArray(snapshots)) {
          for (const snapshot of snapshots) {
            const id = snapshotSessionId(snapshot);
            if (!id) continue;
            this.knownPersistedSessions.add(id);
            if (
              !this.persistenceCollected &&
              this.ownership.ownerOfSession(id) === undefined
            ) {
              this.legacySessions.add(id);
            }
          }
        }
        this.persistenceCollected = true;
      } catch (error) {
        console.warn(
          `[Inloe] 会话索引读取失败：${(error as Error).message}`
        );
      }
    }
    this.claimLegacy();
  }

  /** 供定时任务刷新索引缓存（管理员绑定会随新落盘会话更新）。 */
  async refreshCatalog(): Promise<void> {
    await this.refreshLegacyAsync();
    if (this.legacyOwner) this.invalidate(this.legacyOwner);
  }

  invalidate(username?: string): void {
    try {
      const remoteAccess = this.remoteAccessRaw;
      if (!remoteAccess || typeof remoteAccess.invalidate !== 'function') return;
      if (username) {
        remoteAccess.invalidate({ kind: INLOE_PRINCIPAL_KIND, username });
      } else {
        remoteAccess.invalidate();
      }
    } catch (error) {
      console.warn(
        `[Inloe] 访问权限刷新失败：${(error as Error).message}`
      );
    }
  }

  // ── 用户 Peer ──

  getUserPeer(username: string): PeerLike | undefined {
    const existing = this.userPeers.get(username);
    if (existing && existing.signal?.aborted !== true) return existing;
    if (existing) {
      this.userPeers.delete(username);
      void this.disposePeer(existing);
    }
    if (!this.createPeer) return undefined;
    try {
      const created = this.createPeer({
        principal: { kind: INLOE_PRINCIPAL_KIND, username },
        interactions: 'answer',
      });
      if (!created || typeof created !== 'object') return undefined;
      const peer = created as PeerLike;
      this.userPeers.set(username, peer);
      return peer;
    } catch (error) {
      console.warn(
        `[Inloe] 创建用户隔离 Peer 失败：${(error as Error).message}`
      );
      return undefined;
    }
  }

  reconcilePeers(): void {
    const active = new Set<string>();
    try {
      for (const { session } of this.sessions.entries()) {
        if (!session.username) continue;
        active.add(session.username);
        if (this.isAdminSession(session)) {
          this.adminUsers.add(session.username);
          if (this.legacyOwner === undefined) {
            this.legacyOwner = session.username;
          }
        }
      }
    } catch {
      /* ignore */
    }
    if (this.legacyOwner) {
      try {
        this.collectLegacyCandidatesSync();
        if (this.claimLegacy()) {
          // claimLegacy 已触发失效
        }
      } catch {
        /* ignore */
      }
    }
    for (const [username, peer] of [...this.userPeers]) {
      const aborted = peer.signal?.aborted === true;
      if (active.has(username) && !aborted) continue;
      this.userPeers.delete(username);
      void this.disposePeer(peer);
    }
  }

  disposeAllPeers(): void {
    for (const peer of this.userPeers.values()) void this.disposePeer(peer);
    this.userPeers.clear();
  }

  private disposePeer(peer: PeerLike): Promise<void> {
    try {
      const result = peer.dispose?.();
      if (
        result &&
        typeof (result as Promise<void>).then === 'function'
      ) {
        return (result as Promise<void>).catch((error: unknown) => {
          console.warn(
            `[Inloe] 释放用户 Peer 失败：${(error as Error).message}`
          );
        });
      }
    } catch (error) {
      console.warn(
        `[Inloe] 释放用户 Peer 失败：${(error as Error).message}`
      );
    }
    return Promise.resolve();
  }

  // ── 工作区与路径 ──

  lookupWorkspace(id: string): WorkspaceLike | undefined {
    const registry = this.registryRaw;
    if (!registry || typeof registry.get !== 'function') return undefined;
    try {
      return normalizeWorkspace(registry.get(id));
    } catch {
      return undefined;
    }
  }

  findWorkspaceByPath(targetCanonical: string): WorkspaceLike | undefined {
    const registry = this.registryRaw;
    if (!registry || typeof registry.list !== 'function') return undefined;
    try {
      for (const workspace of registry.list()) {
        const ws = normalizeWorkspace(workspace);
        if (!ws) continue;
        if (canonicalizeTarget(ws.path) === targetCanonical) return ws;
      }
    } catch {
      /* ignore */
    }
    return undefined;
  }

  ownedWorkspaces(username: string): WorkspaceLike[] {
    const registry = this.registryRaw;
    if (!registry || typeof registry.list !== 'function') return [];
    const result: WorkspaceLike[] = [];
    try {
      for (const workspace of registry.list()) {
        const ws = normalizeWorkspace(workspace);
        if (!ws) continue;
        if (this.ownership.ownerOfWorkspace(ws.id) === username) {
          result.push(ws);
        }
      }
    } catch {
      /* ignore */
    }
    return result;
  }

  personalRoot(username: string): string {
    const base = canonicalizeTarget(path.resolve(this.baseDir));
    return path.join(base, safeUserDirName(username));
  }

  allowedRoots(username: string, includeAttachments = false): string[] {
    const roots = new Set<string>();
    for (const workspace of this.ownedWorkspaces(username)) {
      if (workspace.path) roots.add(canonicalizeTarget(workspace.path));
    }
    roots.add(this.personalRoot(username));
    if (includeAttachments) {
      roots.add(canonicalizeTarget(this.attachmentsDir));
    }
    return [...roots];
  }

  isPathAllowedForUser(username: string, target: unknown): boolean {
    if (
      typeof target !== 'string' ||
      !target ||
      target.includes('\0') ||
      !path.isAbsolute(target)
    ) {
      return false;
    }
    const canonical = canonicalizeTarget(path.resolve(target));
    return this.allowedRoots(username).some((root) =>
      isPathWithin(root, canonical)
    );
  }

  private isExactRouteAllowed(
    username: string,
    method: string,
    pathname: string,
    search: URLSearchParams
  ): boolean {
    if (pathname === '/api/file') {
      if (method !== 'GET' && method !== 'HEAD') return false;
      const rawPath = search.get('path');
      if (
        typeof rawPath !== 'string' ||
        !rawPath ||
        rawPath.includes('\0') ||
        !path.isAbsolute(rawPath)
      ) {
        return false;
      }
      let real: string;
      try {
        real = realpathSync(rawPath);
      } catch {
        return false;
      }
      return this.allowedRoots(username, true).some((root) =>
        isPathWithin(root, real)
      );
    }
    const methods = EXACT_SESSION_ROUTES[pathname];
    if (!methods || !methods.includes(method)) return false;
    const sessionId = search.get('sessionId');
    if (!sessionId) return false;
    return this.ownership.ownerOfSession(sessionId) === username;
  }

  findFetchRoute(
    pathname: string,
    method: string
  ): { methods?: Iterable<string> | ReadonlySet<string> } | undefined {
    const routes = this.connectionRaw?.fetchRoutes;
    if (!(routes instanceof Map)) return undefined;
    const route = routes.get(pathname);
    if (!route) return undefined;
    const methods = route.methods;
    if (!methods) return undefined;
    if (methods instanceof Set) return methods.has(method) ? route : undefined;
    if (Array.isArray(methods)) {
      return (methods as string[]).includes(method) ? route : undefined;
    }
    try {
      for (const candidate of methods) {
        if (candidate === method) return route;
      }
    } catch {
      /* ignore */
    }
    return undefined;
  }

  isRouteAllowed(
    username: string,
    method: string,
    pathname: string,
    search: URLSearchParams
  ): boolean {
    return this.isExactRouteAllowed(username, method, pathname, search);
  }

  knownUsers(): string[] {
    const users = new Set<string>();
    try {
      for (const { session } of this.sessions.entries()) {
        if (session.username) users.add(session.username);
      }
    } catch {
      /* ignore */
    }
    for (const username of this.adminUsers) users.add(username);
    for (const { owner } of this.ownership.allSessions()) users.add(owner);
    for (const { owner } of this.ownership.allWorkspaces()) users.add(owner);
    return [...users];
  }

  ownerByCwd(cwd: unknown): string | undefined {
    if (
      typeof cwd !== 'string' ||
      !cwd ||
      cwd.includes('\0') ||
      !path.isAbsolute(cwd)
    ) {
      return undefined;
    }
    const target = canonicalizeTarget(cwd);
    let bestOwner: string | undefined;
    let bestLength = -1;
    for (const username of this.knownUsers()) {
      for (const root of this.allowedRoots(username)) {
        if (!isPathWithin(root, target)) continue;
        if (root.length > bestLength) {
          bestLength = root.length;
          bestOwner = username;
        }
      }
    }
    return bestOwner;
  }

  userOwnsAgent(username: string, agentId: string): boolean {
    if (!username || typeof agentId !== 'string' || !agentId) return false;
    const owner = this.ownership.ownerOfSession(agentId);
    if (owner !== undefined) return owner === username;
    try {
      const live = this.liveSessions?.get?.(agentId);
      if (isRecord(live)) {
        const header = isRecord(live.header) ? live.header : undefined;
        const cwd =
          typeof header?.cwd === 'string'
            ? header.cwd
            : typeof live.cwd === 'string'
              ? live.cwd
              : undefined;
        const byCwd = this.ownerByCwd(cwd);
        if (byCwd !== undefined) return byCwd === username;
      }
    } catch {
      /* ignore */
    }
    return false;
  }

  async sessionExists(sessionId: string): Promise<boolean> {
    if (!sessionId) return false;
    try {
      if (this.liveSessions?.get?.(sessionId) !== undefined) return true;
    } catch {
      /* ignore */
    }
    const persistence = this.persistenceRaw;
    if (persistence && typeof persistence.stat === 'function') {
      try {
        return (await persistence.stat(sessionId)) !== undefined;
      } catch {
        return false;
      }
    }
    return false;
  }

  /** 为新隔离用户按其个人目录创建（或复用）专属工作区。 */
  async ensurePersonalWorkspace(username: string): Promise<WorkspaceLike> {
    const registry = this.registryRaw;
    if (!registry || typeof registry.create !== 'function') {
      throw deniedRemoteError(
        'workspace/initializeDefault',
        'workspace-registry-unavailable'
      );
    }
    const create = registry.create.bind(registry);
    const base = personalWorkspaceDir(username, this.baseDir);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const candidate =
        attempt === 0 ? base : `${base}-${randomUUID().slice(0, 8)}`;
      try {
        mkdirSync(candidate, { recursive: true, mode: 0o750 });
      } catch {
        /* registry.create 会校验目录，失败则换下一个候选名 */
      }
      try {
        const workspace = normalizeWorkspace(await create(candidate));
        if (!workspace) continue;
        const owner = this.ownership.ownerOfWorkspace(workspace.id);
        if (owner !== undefined && owner !== username) continue;
        if (owner === undefined) {
          this.ownership.recordWorkspace(workspace.id, username);
          this.invalidate(username);
          void this.ownership.flush();
        }
        return workspace;
      } catch {
        /* 目录已被其他用户登记等情况：换下一个候选名重试 */
      }
    }
    throw deniedRemoteError('workspace/initializeDefault', 'workspace-unavailable');
  }

  workspaceView(workspace: WorkspaceLike, username: string): AnyRecord {
    return {
      workspaceId: workspace.id,
      path: workspace.path,
      title: workspace.title,
      sessionIds: workspace.sessionIds.filter(
        (id) => this.ownership.ownerOfSession(id) === username
      ),
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
    };
  }

  adoptWorkspace(workspaceId: string, owner: string): void {
    if (!workspaceId || !owner) return;
    if (this.ownership.ownerOfWorkspace(workspaceId) !== undefined) return;
    if (this.ownership.recordWorkspace(workspaceId, owner)) {
      this.invalidate(owner);
      void this.ownership.flush();
    }
  }

  adoptSession(sessionId: string, owner: string): void {
    if (!sessionId || !owner) return;
    if (this.ownership.ownerOfSession(sessionId) !== undefined) return;
    if (this.ownership.recordSession(sessionId, owner)) {
      this.invalidate(owner);
      void this.ownership.flush();
    }
  }

  /** 新会话（含子代理、分叉）的归属记录。 */
  recordCreatedSession(session: unknown): void {
    if (!this.enabled()) return;
    if (!isRecord(session)) return;
    const header = isRecord(session.header) ? session.header : undefined;
    const id =
      typeof session.id === 'string' && session.id
        ? session.id
        : typeof header?.id === 'string' && header.id
          ? header.id
          : undefined;
    if (!id) return;
    if (this.ownership.ownerOfSession(id) !== undefined) return;
    const parentId =
      typeof header?.parentSession === 'string' && header.parentSession
        ? header.parentSession
        : undefined;
    const parentOwner = parentId
      ? this.ownership.ownerOfSession(parentId)
      : undefined;
    const cwd =
      typeof header?.cwd === 'string'
        ? header.cwd
        : typeof session.cwd === 'string'
          ? session.cwd
          : undefined;
    const owner = parentOwner ?? currentUsername() ?? this.ownerByCwd(cwd);
    if (!owner) return;
    if (this.ownership.recordSession(id, owner)) {
      this.invalidate(owner);
      void this.ownership.flush();
    }
  }

  flush(): Promise<void> {
    return this.ownership.flush();
  }

  // ── Remote 方法的调用方身份 ──

  controllerUsername(receiver: unknown): string | undefined {
    if (receiver && typeof receiver === 'object') {
      const ctx = (receiver as { ctx?: unknown }).ctx;
      if (isRecord(ctx) && ctx.invocation !== undefined) {
        const invocation = ctx.invocation;
        const principal =
          isRecord(invocation) && isRecord(invocation.peer)
            ? invocation.peer.principal
            : undefined;
        return principalUsername(principal);
      }
    }
    return currentUsername();
  }

  // ── 管理员策略角色 ──

  allEndpointActions(): readonly string[] {
    if (this.cachedAllActions) return this.cachedAllActions;
    const actions = new Set<string>(STATIC_ALL_ENDPOINT_ACTIONS);
    for (const name of FORWARDED_EVENT_NAMES) actions.add(`event:${name}`);
    try {
      const descriptors = this.typertRaw?.local?.list?.();
      if (Array.isArray(descriptors)) {
        for (const descriptor of descriptors) {
          if (!isRecord(descriptor)) continue;
          if (
            typeof descriptor.namespace === 'string' &&
            typeof descriptor.method === 'string'
          ) {
            actions.add(`${descriptor.namespace}/${descriptor.method}`);
          }
        }
      }
    } catch {
      /* ignore */
    }
    this.cachedAllActions = [...actions].sort();
    return this.cachedAllActions;
  }

  adminGlobalRole(): PolicyRole {
    this.adminGlobal ??= {
      name: 'inloe:admin-global',
      resource: 'global',
      actions: this.allEndpointActions().filter(
        (action) => !CONDITIONAL_GLOBAL_ACTIONS.has(action)
      ),
    };
    return this.adminGlobal;
  }

  adminWorkspaceRole(): PolicyRole {
    this.adminWorkspace ??= {
      name: 'inloe:admin-workspace',
      resource: 'workspace',
      actions: this.allEndpointActions(),
    };
    return this.adminWorkspace;
  }

  adminSessionRole(): PolicyRole {
    this.adminSession ??= {
      name: 'inloe:admin-session',
      resource: 'session',
      actions: this.allEndpointActions(),
    };
    return this.adminSession;
  }

  allWorkspacesForPolicy(): WorkspaceLike[] {
    const registry = this.registryRaw;
    if (!registry || typeof registry.list !== 'function') return [];
    const result: WorkspaceLike[] = [];
    const seen = new Set<string>();
    try {
      for (const workspace of registry.list()) {
        const ws = normalizeWorkspace(workspace);
        if (!ws || seen.has(ws.id)) continue;
        seen.add(ws.id);
        result.push(ws);
      }
    } catch {
      /* ignore */
    }
    return result;
  }

  allSessionsForPolicy(): string[] {
    const ids = new Set<string>();
    try {
      for (const { id } of this.ownership.allSessions()) ids.add(id);
    } catch {
      /* ignore */
    }
    try {
      for (const workspace of this.allWorkspacesForPolicy()) {
        for (const id of workspace.sessionIds) ids.add(id);
      }
    } catch {
      /* ignore */
    }
    try {
      const archived = this.registryRaw?.archivedSessionIds;
      if (archived instanceof Set || Array.isArray(archived)) {
        for (const id of archived as Iterable<unknown>) {
          if (typeof id === 'string' && id) ids.add(id);
        }
      }
    } catch {
      /* ignore */
    }
    try {
      const live = this.liveSessions?.list?.();
      if (Array.isArray(live)) {
        for (const session of live) {
          if (isRecord(session) && typeof session.id === 'string' && session.id) {
            ids.add(session.id);
          }
        }
      }
    } catch {
      /* ignore */
    }
    for (const id of this.knownPersistedSessions) ids.add(id);
    return [...ids];
  }
}

// ── 方法包装工具 ──────────────────────────────────────────────────

function patchMethod(
  target: object,
  name: string,
  makeWrapper: (original: AnyFn) => (...args: never[]) => unknown,
  disposers: Disposer[]
): void {
  const record = target as unknown as Record<string, unknown>;
  const original = record[name];
  if (typeof original !== 'function') return;
  const hadOwn = Object.hasOwn(target, name);
  const wrapper = makeWrapper(original as AnyFn);
  record[name] = wrapper;
  disposers.push(() => {
    if (record[name] !== wrapper) return;
    if (hadOwn) record[name] = original;
    else delete record[name];
  });
}

function requestUrl(request: unknown): URL | undefined {
  if (!isRecord(request)) return undefined;
  const value = request.url;
  if (typeof value !== 'string' || !value) return undefined;
  try {
    return new URL(value, 'http://inloe.invalid');
  } catch {
    return undefined;
  }
}

function requestMethod(request: unknown): string | undefined {
  if (!isRecord(request)) return undefined;
  const value = request.method;
  return typeof value === 'string' ? value.toUpperCase() : undefined;
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as Record<PropertyKey, unknown>)[Symbol.asyncIterator] ===
      'function'
  );
}

/** 让异步迭代器的每次 next/return/throw 都运行在用户上下文中（跨 WS 回调不丢 ALS）。 */
function wrapIterableWithUser(
  username: string,
  source: AsyncIterable<unknown>
): AsyncIterable<unknown> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<unknown> {
      const iterator = source[Symbol.asyncIterator]();
      return {
        next: (...args: [] | [unknown]) =>
          runAsUser(username, () => iterator.next(...args)) as Promise<
            IteratorResult<unknown>
          >,
        return: (value?: unknown) => {
          if (typeof iterator.return !== 'function') {
            return Promise.resolve({
              done: true as const,
              value,
            }) as Promise<IteratorResult<unknown>>;
          }
          return runAsUser(username, () =>
            iterator.return!(value)
          ) as Promise<IteratorResult<unknown>>;
        },
        throw: (error?: unknown) => {
          if (typeof iterator.throw !== 'function') {
            return Promise.reject(error) as Promise<IteratorResult<unknown>>;
          }
          return runAsUser(username, () =>
            iterator.throw!(error)
          ) as Promise<IteratorResult<unknown>>;
        },
      };
    },
  };
}

// ── 各服务的挂载补丁 ──────────────────────────────────────────────

function patchAdmit(
  raw: ConnectionRawLike,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'admit',
    (original) => {
      const originalAdmit = original as (request: unknown) => unknown;
      return function (request: unknown): unknown {
        const admission = originalAdmit.call(raw, request);
        if (!core.enabled()) return admission;
        if (!isRecord(admission) || 'rejection' in admission) return admission;
        try {
          if (raw.disposed === true) return { rejection: 401 };
          const session = core.readSession(request);
          if (!session?.username) return { rejection: 401 };
          const username = session.username;
          if (core.isAdminSession(session)) core.noteAdmin(username);
          const url = requestUrl(request);
          const method = requestMethod(request);
          if (!url || !method) return admission;
          const pathname = url.pathname;
          if (pathname !== '/api' && !pathname.startsWith('/api/')) {
            return admission;
          }
          const route = core.findFetchRoute(pathname, method);
          if (route) {
            if (
              core.isRouteAllowed(username, method, pathname, url.searchParams)
            ) {
              return raw.browserPeer !== undefined
                ? { peer: raw.browserPeer }
                : { rejection: 403 };
            }
            return { rejection: 403 };
          }
          const peer = core.getUserPeer(username);
          return peer ? { peer } : { rejection: 401 };
        } catch (error) {
          console.warn(
            `[Inloe] 请求准入判定失败：${(error as Error).message}`
          );
          return { rejection: 401 };
        }
      };
    },
    disposers
  );
}

function deliverIfOwned(
  raw: GatewayRawLike,
  core: Isolation,
  pending: unknown,
  client: unknown,
  username: string
): void {
  try {
    if (!isRecord(pending) || !isRecord(client)) return;
    const frame = pending.frame;
    if (!isRecord(frame) || frame.type !== 'waterfall') return;
    const agentId = frame.agentId;
    if (typeof agentId !== 'string' || !agentId) return;
    const id = pending.id;
    if (typeof id !== 'string' || !id) return;
    const deliveries = pending.deliveries;
    if (deliveries instanceof Set && deliveries.has(client)) return;
    const clientDeliveries = client.deliveries;
    if (clientDeliveries instanceof Map && clientDeliveries.has(id)) return;
    const signal = client.signal as { aborted?: boolean } | undefined;
    if (signal?.aborted === true) return;
    if (!core.userOwnsAgent(username, agentId)) return;
    const deliver = raw.deliverRemoteEvent;
    if (typeof deliver !== 'function') return;
    (deliver as (this: unknown, p: unknown, c: unknown) => void).call(
      raw,
      pending,
      client
    );
  } catch (error) {
    console.warn(`[Inloe] 转发事件投递失败：${(error as Error).message}`);
  }
}

function handleEventResult(
  raw: GatewayRawLike,
  payload: unknown,
  peer: PeerLike
): RpcSuccessResult | RpcFailureResult {
  try {
    if (peer?.signal?.aborted === true) {
      return gatewayFailure(
        'gateway/peer-disposed',
        REMOTE_EVENT_RESULT_ENDPOINT,
        'the calling Peer has been disposed'
      );
    }
    if (peer?.interactions !== 'answer') {
      return gatewayFailure(
        'gateway/interactions-forbidden',
        REMOTE_EVENT_RESULT_ENDPOINT,
        'forwarded Remote events require interactions=answer'
      );
    }
    const result = parseRemoteEventResultPayload(payload);
    const client = raw.remoteEventClients?.get(result.clientId);
    if (client === undefined) {
      return internalFailure(
        'typert gateway: Remote event result identifies no active event stream'
      );
    }
    if (client.peer !== peer) {
      return gatewayFailure(
        'gateway/interactions-forbidden',
        REMOTE_EVENT_RESULT_ENDPOINT,
        'Remote event result belongs to another Peer'
      );
    }
    const receive = raw.receiveRemoteEventResult;
    if (typeof receive !== 'function') {
      return internalFailure(
        'typert gateway: Remote event result handling is unavailable'
      );
    }
    (receive as (this: unknown, c: unknown, r: unknown) => void).call(
      raw,
      client,
      result
    );
    return { ok: true, value: undefined };
  } catch (error) {
    return failureFromError(error);
  }
}

function patchGatewayIsolation(
  raw: GatewayRawLike,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'dispatchRpc',
    (original) => {
      const originalDispatch = original as (
        endpoint: string,
        payload: unknown,
        signal: AbortSignal,
        peer: PeerLike
      ) => Promise<unknown>;
      return function (
        endpoint: string,
        payload: unknown,
        signal: AbortSignal,
        peer: PeerLike
      ): unknown {
        const username = principalUsername(peer?.principal);
        if (!username || !core.enabled() || typeof endpoint !== 'string') {
          return originalDispatch.call(raw, endpoint, payload, signal, peer);
        }
        return runAsUser(username, () => {
          if (endpoint === REMOTE_EVENT_RESULT_ENDPOINT) {
            try {
              return Promise.resolve(handleEventResult(raw, payload, peer));
            } catch (error) {
              return Promise.resolve(failureFromError(error));
            }
          }
          return originalDispatch.call(raw, endpoint, payload, signal, peer);
        });
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'deliverRemoteEvent',
    (original) => {
      const originalDeliver = original as (p: unknown, c: unknown) => unknown;
      return function (pending: unknown, client: unknown): unknown {
        if (core.enabled()) {
          try {
            if (isRecord(pending) && isRecord(client)) {
              const frame = pending.frame;
              const agentId = isRecord(frame) ? frame.agentId : undefined;
              const username = principalUsername(
                isRecord(client.peer) ? client.peer.principal : undefined
              );
              if (typeof agentId === 'string' && agentId && username) {
                if (!core.userOwnsAgent(username, agentId)) {
                  const deliveries = pending.deliveries;
                  if (
                    !(deliveries instanceof Set) ||
                    !deliveries.has(client)
                  ) {
                    return undefined;
                  }
                }
              }
            }
          } catch {
            /* fall through to original */
          }
        }
        return originalDeliver.call(raw, pending, client);
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'startRemoteEvent',
    (original) => {
      const originalStart = original as (source: unknown) => unknown;
      return function (source: unknown): unknown {
        if (!core.enabled()) return originalStart.call(raw, source);
        const pendingEvents = raw.pendingRemoteEvents;
        const before =
          pendingEvents instanceof Map
            ? new Set(pendingEvents.keys())
            : undefined;
        const result = originalStart.call(raw, source);
        try {
          const clients = raw.remoteEventClients;
          if (
            before &&
            pendingEvents instanceof Map &&
            clients instanceof Map
          ) {
            for (const [id, pending] of pendingEvents) {
              if (before.has(id)) continue;
              for (const client of clients.values()) {
                if (!isRecord(client)) continue;
                const username = principalUsername(
                  isRecord(client.peer) ? client.peer.principal : undefined
                );
                if (!username) continue;
                deliverIfOwned(raw, core, pending, client, username);
              }
            }
          }
        } catch (error) {
          console.warn(
            `[Inloe] 转发事件补投失败：${(error as Error).message}`
          );
        }
        return result;
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'openRemoteEvents',
    (original) => {
      const originalOpen = original as (
        payload: unknown,
        signal: AbortSignal,
        peer: PeerLike
      ) => AsyncGenerator<unknown>;
      return function (
        payload: unknown,
        signal: AbortSignal,
        peer: PeerLike
      ): unknown {
        const username = principalUsername(peer?.principal);
        if (!username || !core.enabled()) {
          return originalOpen.call(raw, payload, signal, peer);
        }
        const source = originalOpen.call(raw, payload, signal, peer);
        const generator = async function* (): AsyncGenerator<unknown> {
          let completed = false;
          try {
            for (;;) {
              const step = await runAsUser(username, () => source.next());
              if (step.done) {
                completed = true;
                return step.value;
              }
              const frame = step.value;
              if (
                isRecord(frame) &&
                frame.type === 'ready' &&
                typeof frame.clientId === 'string'
              ) {
                const client = raw.remoteEventClients?.get(frame.clientId);
                const pendingEvents = raw.pendingRemoteEvents;
                if (client && pendingEvents instanceof Map) {
                  for (const pending of [...pendingEvents.values()]) {
                    deliverIfOwned(raw, core, pending, client, username);
                  }
                }
              }
              yield frame;
            }
          } finally {
            if (!completed) {
              try {
                await runAsUser(username, () => source.return(undefined));
              } catch {
                /* ignore */
              }
            }
          }
        };
        return generator();
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'openWireStream',
    (original) => {
      const originalOpen = original as (
        endpoint: string,
        payload: unknown,
        uplink: unknown,
        peer: PeerLike,
        signal: AbortSignal,
        control: AbortController,
        uplinkWindow?: unknown
      ) => Promise<unknown>;
      return function (
        endpoint: string,
        payload: unknown,
        uplink: unknown,
        peer: PeerLike,
        signal: AbortSignal,
        control: AbortController,
        uplinkWindow?: unknown
      ): unknown {
        const username = principalUsername(peer?.principal);
        if (!username || !core.enabled()) {
          return originalOpen.call(
            raw,
            endpoint,
            payload,
            uplink,
            peer,
            signal,
            control,
            uplinkWindow
          );
        }
        return runAsUser(username, () =>
          originalOpen.call(
            raw,
            endpoint,
            payload,
            uplink,
            peer,
            signal,
            control,
            uplinkWindow
          )
        ).then((source) =>
          isAsyncIterable(source)
            ? wrapIterableWithUser(username, source)
            : source
        );
      };
    },
    disposers
  );
}

function createSessionForUser(
  core: Isolation,
  username: string,
  request: unknown,
  apply: (input: unknown) => Promise<unknown>
): Promise<unknown> {
  return runAsUser(username, async () => {
    const input: AnyRecord = { ...(request as AnyRecord) };
    const admin = core.isAdminUser(username);
    const workspaceId =
      typeof input.workspaceId === 'string' && input.workspaceId
        ? input.workspaceId
        : undefined;
    const cwd =
      typeof input.cwd === 'string' && input.cwd ? input.cwd : undefined;
    if (workspaceId) {
      const workspace = core.lookupWorkspace(workspaceId);
      if (workspace) {
        const owner = core.ownership.ownerOfWorkspace(workspace.id);
        if (owner === undefined) {
          if (!admin) {
            throw deniedRemoteError('session/create', 'workspace-not-allowed');
          }
          core.adoptWorkspace(workspace.id, username);
        } else if (owner !== username) {
          throw deniedRemoteError('session/create', 'workspace-not-allowed');
        }
      }
    } else if (cwd) {
      if (!core.isPathAllowedForUser(username, cwd)) {
        throw deniedRemoteError('session/create', 'workspace-path-not-allowed');
      }
    } else {
      const workspace = await core.ensurePersonalWorkspace(username);
      input.workspaceId = workspace.id;
    }

    const requestedSessionId =
      typeof input.sessionId === 'string' && input.sessionId
        ? input.sessionId
        : undefined;
    let preRecorded: string | undefined;
    if (requestedSessionId) {
      const owner = core.ownership.ownerOfSession(requestedSessionId);
      if (owner === undefined) {
        const exists = await core.sessionExists(requestedSessionId);
        if (exists) {
          if (!admin) {
            throw deniedRemoteError('session/create', 'session-not-allowed');
          }
          core.adoptSession(requestedSessionId, username);
        } else {
          core.adoptSession(requestedSessionId, username);
          preRecorded = requestedSessionId;
        }
      } else if (owner !== username) {
        throw deniedRemoteError('session/create', 'session-not-allowed');
      }
    }

    let result: unknown;
    try {
      result = await apply(input);
    } catch (error) {
      if (preRecorded) {
        try {
          if (
            core.ownership.ownerOfSession(preRecorded) === username &&
            !(await core.sessionExists(preRecorded))
          ) {
            if (core.ownership.removeSession(preRecorded)) {
              core.invalidate(username);
              void core.ownership.flush();
            }
          }
        } catch {
          /* ignore */
        }
      }
      throw error;
    }

    const createdId =
      isRecord(result) &&
      typeof result.sessionId === 'string' &&
      result.sessionId
        ? result.sessionId
        : undefined;
    if (createdId) {
      if (core.ownership.ownerOfSession(createdId) === undefined) {
        core.adoptSession(createdId, username);
      }
      if (
        preRecorded &&
        preRecorded !== createdId &&
        core.ownership.ownerOfSession(preRecorded) === username
      ) {
        if (core.ownership.removeSession(preRecorded)) {
          core.invalidate(username);
          void core.ownership.flush();
        }
      }
    }
    return result;
  });
}

function patchSessionController(
  raw: AnyRecord,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'create',
    (original) => {
      const originalCreate = original as (
        request: unknown,
        ...rest: unknown[]
      ) => Promise<unknown>;
      return function (
        this: unknown,
        request: unknown,
        ...rest: unknown[]
      ): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled() || !isRecord(request)) {
          return originalCreate.call(raw, request, ...rest);
        }
        return createSessionForUser(core, username, request, (input) =>
          originalCreate.call(raw, input, ...rest)
        );
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'fork',
    (original) => {
      const originalFork = original as (
        request: unknown,
        ...rest: unknown[]
      ) => Promise<unknown>;
      return function (
        this: unknown,
        request: unknown,
        ...rest: unknown[]
      ): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled() || !isRecord(request)) {
          return originalFork.call(raw, request, ...rest);
        }
        return runAsUser(username, async () => {
          const sessionId =
            typeof request.sessionId === 'string' && request.sessionId
              ? request.sessionId
              : undefined;
          if (sessionId) {
            const owner = core.ownership.ownerOfSession(sessionId);
            if (owner === undefined) {
              if (!core.isAdminUser(username)) {
                throw deniedRemoteError('session/fork', 'session-not-allowed');
              }
              core.adoptSession(sessionId, username);
            } else if (owner !== username) {
              throw deniedRemoteError('session/fork', 'session-not-allowed');
            }
          }
          const result = await originalFork.call(raw, request, ...rest);
          try {
            const childId =
              isRecord(result) &&
              typeof result.sessionId === 'string' &&
              result.sessionId
                ? result.sessionId
                : undefined;
            if (childId) core.adoptSession(childId, username);
          } catch {
            /* ignore */
          }
          return result;
        });
      };
    },
    disposers
  );
}

function patchWorkspaceController(
  raw: AnyRecord,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'create',
    (original) => {
      const originalCreate = original as (
        request: unknown,
        ...rest: unknown[]
      ) => Promise<unknown>;
      return function (
        this: unknown,
        request: unknown,
        ...rest: unknown[]
      ): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled() || !isRecord(request)) {
          return originalCreate.call(raw, request, ...rest);
        }
        return runAsUser(username, async () => {
          const rawPath = request.path;
          if (
            typeof rawPath === 'string' &&
            rawPath &&
            !rawPath.includes('\0') &&
            path.isAbsolute(rawPath)
          ) {
            const target = canonicalizeTarget(rawPath);
            const existing = core.findWorkspaceByPath(target);
            if (existing) {
              const owner = core.ownership.ownerOfWorkspace(existing.id);
              if (owner === undefined) {
                if (!core.isAdminUser(username)) {
                  throw deniedRemoteError(
                    'workspace/create',
                    'workspace-not-allowed'
                  );
                }
                core.adoptWorkspace(existing.id, username);
              } else if (owner !== username) {
                throw deniedRemoteError(
                  'workspace/create',
                  'workspace-not-allowed'
                );
              }
            } else if (
              !isPathWithin(core.personalRoot(username), target)
            ) {
              throw deniedRemoteError(
                'workspace/create',
                'workspace-path-not-allowed'
              );
            }
          }
          const result = await originalCreate.call(raw, request, ...rest);
          try {
            const workspace =
              isRecord(result) && isRecord(result.workspace)
                ? result.workspace
                : undefined;
            const workspaceId =
              workspace && typeof workspace.workspaceId === 'string'
                ? workspace.workspaceId
                : undefined;
            if (workspaceId) core.adoptWorkspace(workspaceId, username);
          } catch {
            /* ignore */
          }
          return result;
        });
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'initializeDefault',
    (original) => {
      const originalInit = original as (signal: unknown) => Promise<unknown>;
      return function (this: unknown, signal: unknown): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled()) {
          return originalInit.call(raw, signal);
        }
        return runAsUser(username, async () => {
          const owned = core.ownedWorkspaces(username);
          if (owned.length > 0) {
            return { workspace: core.workspaceView(owned[0], username) };
          }
          const workspace = await core.ensurePersonalWorkspace(username);
          return { workspace: core.workspaceView(workspace, username) };
        });
      };
    },
    disposers
  );
}

function ensurePersonalDirectory(
  core: Isolation,
  username: string,
  action: string
): string {
  const root = core.personalRoot(username);
  try {
    mkdirSync(root, { recursive: true, mode: 0o750 });
  } catch {
    /* 列目录/建目录会返回具体文件系统错误 */
  }
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    throw deniedRemoteError(action, 'directory-path-not-allowed');
  }
  if (real !== root) {
    throw deniedRemoteError(action, 'directory-path-not-allowed');
  }
  return root;
}

function sanitizeDirectoryListing(
  listing: unknown,
  root: string,
  action: string
): unknown {
  if (!isRecord(listing)) return listing;
  const listedPath =
    typeof listing.path === 'string' ? listing.path : undefined;
  if (
    !listedPath ||
    !path.isAbsolute(listedPath) ||
    listedPath.includes('\0')
  ) {
    throw deniedRemoteError(action, 'directory-path-not-allowed');
  }
  const canonicalListed = canonicalizeTarget(listedPath);
  if (!isPathWithin(root, canonicalListed)) {
    throw deniedRemoteError(action, 'directory-path-not-allowed');
  }
  const crumbs: AnyRecord[] = [];
  if (Array.isArray(listing.crumbs)) {
    for (const crumb of listing.crumbs) {
      if (!isRecord(crumb) || typeof crumb.path !== 'string') continue;
      const canonicalCrumb = canonicalizeTarget(crumb.path);
      if (!isPathWithin(root, canonicalCrumb)) continue;
      if (!isPathWithin(canonicalCrumb, canonicalListed)) continue;
      crumbs.push({ ...crumb, hidden: false });
    }
  }
  if (!crumbs[0] || crumbs[0].path !== root) {
    crumbs.unshift({
      name: path.basename(root) || root,
      path: root,
      hidden: false,
    });
  }
  const entries: AnyRecord[] = [];
  if (Array.isArray(listing.entries)) {
    for (const entry of listing.entries) {
      if (!isRecord(entry) || typeof entry.path !== 'string') continue;
      if (!isPathWithin(root, entry.path)) continue;
      if (!isPathWithin(root, canonicalizeTarget(entry.path))) continue;
      entries.push(entry);
    }
  }
  return {
    ...listing,
    home: root,
    crumbs,
    entries,
  };
}

function patchDirectoryPickerController(
  raw: AnyRecord,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'list',
    (original) => {
      const originalList = original as (
        path?: unknown,
        signal?: unknown
      ) => Promise<unknown>;
      return function (
        this: unknown,
        requestedPath?: unknown,
        signal?: unknown
      ): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled()) {
          return originalList.call(raw, requestedPath, signal);
        }
        return runAsUser(username, async () => {
          const action = 'directoryPicker/list';
          const root = ensurePersonalDirectory(core, username, action);
          let target = root;
          if (requestedPath !== undefined) {
            if (
              typeof requestedPath !== 'string' ||
              !requestedPath ||
              requestedPath.includes('\0') ||
              !path.isAbsolute(requestedPath)
            ) {
              throw deniedRemoteError(action, 'directory-path-not-allowed');
            }
            const canonicalPath = canonicalizeTarget(requestedPath);
            if (!isPathWithin(root, canonicalPath)) {
              throw deniedRemoteError(action, 'directory-path-not-allowed');
            }
            target = canonicalPath;
          }
          const listing = await originalList.call(raw, target, signal);
          return sanitizeDirectoryListing(listing, root, action);
        });
      };
    },
    disposers
  );

  patchMethod(
    raw,
    'createDirectory',
    (original) => {
      const originalCreate = original as (
        path?: unknown,
        name?: unknown
      ) => Promise<unknown>;
      return function (
        this: unknown,
        requestedPath?: unknown,
        name?: unknown
      ): unknown {
        const username = core.controllerUsername(this);
        if (!username || !core.enabled()) {
          return originalCreate.call(raw, requestedPath, name);
        }
        return runAsUser(username, async () => {
          const action = 'directoryPicker/createDirectory';
          const root = ensurePersonalDirectory(core, username, action);
          if (
            typeof requestedPath !== 'string' ||
            !requestedPath ||
            requestedPath.includes('\0') ||
            !path.isAbsolute(requestedPath)
          ) {
            throw deniedRemoteError(action, 'directory-path-not-allowed');
          }
          if (!isSingleDirectoryName(name)) {
            throw deniedRemoteError(action, 'directory-name-not-allowed');
          }
          const canonicalParent = canonicalizeTarget(requestedPath);
          if (!isPathWithin(root, canonicalParent)) {
            throw deniedRemoteError(action, 'directory-path-not-allowed');
          }
          if (
            !isPathWithin(
              root,
              canonicalizeTarget(path.join(canonicalParent, name))
            )
          ) {
            throw deniedRemoteError(action, 'directory-path-not-allowed');
          }
          const created = await originalCreate.call(
            raw,
            canonicalParent,
            name
          );
          if (
            typeof created !== 'string' ||
            !isPathWithin(root, canonicalizeTarget(created))
          ) {
            throw deniedRemoteError(action, 'directory-path-not-allowed');
          }
          return created;
        });
      };
    },
    disposers
  );
}

function patchRenderIndex(
  raw: WebServerRawLike,
  core: Isolation,
  disposers: Disposer[]
): void {
  patchMethod(
    raw,
    'renderIndex',
    (original) => {
      const render = original as (html: string, peer: unknown) => string;
      return function (html: string, peer: unknown): unknown {
        if (!core.enabled()) return render.call(raw, html, peer);
        const username = currentUsername();
        if (username) {
          const userPeer = core.getUserPeer(username);
          if (userPeer) return render.call(raw, html, userPeer);
        }
        return render.call(raw, html, peer);
      };
    },
    disposers
  );
}

function patchSessionCleanup(
  sessions: SessionManager,
  core: Isolation,
  disposers: Disposer[]
): void {
  for (const name of ['revoke', 'deleteToken', 'clear'] as const) {
    patchMethod(
      sessions as unknown as object,
      name,
      (original) =>
        function (this: unknown, ...args: unknown[]): unknown {
          const result = original.apply(this, args);
          try {
            core.reconcilePeers();
          } catch {
            /* ignore */
          }
          return result;
        },
      disposers
    );
  }
}

function installSessionCreated(
  ctx: Context,
  core: Isolation,
  disposers: Disposer[]
): void {
  const on = (ctx as unknown as { on?: AnyFn }).on;
  if (typeof on !== 'function') return;
  try {
    const dispose = on.call(
      ctx,
      'session/created',
      (session: unknown) => {
        try {
          core.recordCreatedSession(session);
        } catch (error) {
          console.warn(
            `[Inloe] 新会话归属记录失败：${(error as Error).message}`
          );
        }
      },
      { prepend: true, global: true }
    );
    if (typeof dispose === 'function') {
      disposers.push(dispose as Disposer);
    }
  } catch (error) {
    console.warn(
      `[Inloe] session/created 监听注册失败：${(error as Error).message}`
    );
  }
}

// ── 入口 ──────────────────────────────────────────────────────────

export interface IsolationInstallOptions {
  store: SettingsStore;
  sessions: SessionManager;
  ownershipPath?: string;
  personalBaseDir?: string;
  attachmentsDir?: string;
}

function whenService(
  ctx: Context,
  name: string,
  callback: (service: { traceable: unknown; raw: unknown }) => void
): void {
  let applied: unknown;
  const attempt = (target: Context): boolean => {
    let traceable: unknown;
    try {
      const getter = (target as unknown as { get?: (key: string) => unknown })
        .get;
      if (typeof getter !== 'function') return false;
      traceable = getter.call(target, name);
    } catch {
      return false;
    }
    if (traceable === undefined || traceable === null) return false;
    const raw = rawOf(traceable);
    if (!raw || raw === applied) return applied !== undefined;
    applied = raw;
    try {
      callback({ traceable, raw });
    } catch (error) {
      console.warn(
        `[Inloe] 隔离挂载 ${name} 失败：${(error as Error).message}`
      );
    }
    return true;
  };
  if (attempt(ctx)) return;
  const inject = (ctx as unknown as { inject?: AnyFn }).inject;
  if (typeof inject !== 'function') return;
  try {
    inject.call(ctx, [name], (child: Context) => {
      attempt(child);
    });
  } catch {
    /* ignore */
  }
}

/**
 * 安装多用户隔离：
 * - 构建「Inloe 用户 → 资源归属」映射（ownership.json，随登录会话与落盘会话更新）；
 * - 注册 remote-access 策略（普通用户仅见自有工作区/会话，管理员全量）；
 * - 接管连接准入、网关事件转发、会话/工作区创建与首页索引渲染，使每类请求都携带用户身份。
 */
export async function installIsolation(
  ctx: Context,
  options: IsolationInstallOptions
): Promise<Isolation> {
  const ownership = await OwnershipRegistry.open(options.ownershipPath);
  const core = new Isolation({
    store: options.store,
    sessions: options.sessions,
    ownership,
    personalBaseDir: options.personalBaseDir,
    attachmentsDir: options.attachmentsDir,
  });
  const disposers: Disposer[] = [];
  const cleanup = (): void => {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        /* ignore */
      }
    }
    core.disposeAllPeers();
    void ownership.flush();
  };
  const effect = (ctx as unknown as { effect?: AnyFn }).effect;
  if (typeof effect === 'function') {
    try {
      effect.call(
        ctx,
        () => cleanup,
        'inloe: isolation'
      );
    } catch {
      /* ignore */
    }
  }

  whenService(ctx, 'connection', (service) => {
    core.setConnection(service.raw, service.traceable);
    patchAdmit(service.raw as ConnectionRawLike, core, disposers);
  });

  whenService(ctx, 'remoteAccess', (service) => {
    core.setRemoteAccess(service.raw);
    const traceable = service.traceable as
      | { registerPolicy?: (kind: string, policy: unknown) => unknown }
      | undefined;
    if (typeof traceable?.registerPolicy !== 'function') return;
    try {
      const dispose = traceable.registerPolicy(
        INLOE_PRINCIPAL_KIND,
        createInloePolicy(core)
      );
      if (typeof dispose === 'function') {
        disposers.push(dispose as Disposer);
      }
      // 注册策略会触发 invalidate；同时把历史未归属资源交给管理员认领。
      core.reconcilePeers();
    } catch (error) {
      console.warn(
        `[Inloe] 隔离策略注册失败：${(error as Error).message}`
      );
    }
  });

  whenService(ctx, 'typertGateway', (service) => {
    patchGatewayIsolation(service.raw as GatewayRawLike, core, disposers);
  });

  whenService(ctx, 'typert', (service) => {
    core.setTypert(service.raw);
  });

  whenService(ctx, 'sessionController', (service) => {
    patchSessionController(
      service.raw as AnyRecord,
      core,
      disposers
    );
  });

  whenService(ctx, 'workspaceController', (service) => {
    patchWorkspaceController(
      service.raw as AnyRecord,
      core,
      disposers
    );
  });

  whenService(ctx, 'directoryPickerController', (service) => {
    core.setDirectoryPicker(service.raw);
    patchDirectoryPickerController(
      service.raw as AnyRecord,
      core,
      disposers
    );
  });

  whenService(ctx, 'workspaceRegistry', (service) => {
    core.setRegistry(service.raw);
    core.collectLegacyCandidatesSync();
    void core.refreshLegacyAsync();
  });

  whenService(ctx, 'sessionPersistence', (service) => {
    core.setPersistence(service.raw);
    void core.refreshLegacyAsync();
  });

  whenService(ctx, 'sessions', (service) => {
    core.setLiveSessions(service.raw);
  });

  whenService(ctx, 'webServer', (service) => {
    patchRenderIndex(service.raw as WebServerRawLike, core, disposers);
  });

  patchSessionCleanup(options.sessions, core, disposers);
  installSessionCreated(ctx, core, disposers);

  const tokens: InloeGatewayTokens = createTokenService(
    options.sessions,
    ownership,
    {
      loginRequired: () =>
        pageGateEnabled() && options.store.current.login.enabled,
    }
  );
  try {
    const provide = (ctx as unknown as { provide?: AnyFn }).provide;
    if (typeof provide === 'function') {
      const dispose = provide.call(ctx, 'inloeGatewayTokens', tokens);
      if (typeof dispose === 'function') {
        const remove = dispose as Disposer;
        disposers.push(() => {
          try {
            remove();
          } catch {
            /* ignore */
          }
        });
      }
    }
  } catch (error) {
    console.warn(
      `[Inloe] 网关令牌服务注册失败：${(error as Error).message}`
    );
  }
  const isolationService: InloeIsolationService = {
    enabled: () => core.enabled(),
    currentUsername: () => currentUsername(),
    isAdminUser: (username) => core.isAdminUser(username),
    personalRoot: (username) => core.personalRoot(username),
    allowedRoots: (username) => core.allowedRoots(username),
    ownerByCwd: (cwd) => core.ownerByCwd(cwd),
    ownerForPath: (target) => core.ownerByCwd(target),
    isPathAllowedForUser: (username, target) =>
      core.isPathAllowedForUser(username, target),
    knownUsers: () => core.knownUsers(),
  };
  try {
    const provide = (ctx as unknown as { provide?: AnyFn }).provide;
    if (typeof provide === 'function') {
      const dispose = provide.call(ctx, 'inloeIsolation', isolationService);
      if (typeof dispose === 'function') {
        const remove = dispose as Disposer;
        disposers.push(() => {
          try {
            remove();
          } catch {
            /* ignore */
          }
        });
      }
    }
  } catch (error) {
    console.warn(
      `[Inloe] 隔离服务注册失败：${(error as Error).message}`
    );
  }
  return core;
}
