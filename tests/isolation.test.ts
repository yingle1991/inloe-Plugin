import assert from 'node:assert/strict';
import {
  mkdirSync,
  promises as fs,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { Context } from '@deepseek-ai/cordis';

import { SessionManager, type SessionIdentity } from '../src/auth';
import {
  canonicalizeTarget,
  createInloePolicy,
  createTokenService,
  deniedRemoteError,
  installIsolation,
  isPathWithin,
  isRecord,
  isRemoteJsonValue,
  Isolation,
  parseRemoteEventResult,
  parseRemoteEventResultPayload,
  personalWorkspaceDir,
  principalUsername,
  rawOf,
  safeUserDirName,
} from '../src/isolation';
import { OwnershipRegistry } from '../src/ownership';
import type { SettingsStore } from '../src/store';
import { currentUsername, runAsUser } from '../src/user-context';

// ── 通用夹具 ──────────────────────────────────────────────────────

function fakeStore(enabled = true): SettingsStore {
  return {
    current: { login: { enabled } },
  } as unknown as SettingsStore;
}

function issue(sessions: SessionManager, identity: SessionIdentity) {
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
  } as unknown as ServerResponse;
  const { token, session } = sessions.issueToken(res, identity, 3600);
  return { token, session, cookie: `inloe-session=${token}` };
}

interface FakeWorkspace {
  id: string;
  path: string;
  title: string;
  sessionIds: string[];
  createdAt: string;
  updatedAt: string;
}

function createRegistry(initial: FakeWorkspace[] = []) {
  const workspaces: FakeWorkspace[] = initial.map((workspace) => ({
    ...workspace,
    sessionIds: [...workspace.sessionIds],
  }));
  const calls: Array<{ path: string; title?: string }> = [];
  const failPaths = new Set<string>();
  let nextId = 1;
  return {
    workspaces,
    calls,
    failPaths,
    archivedSessionIds: [] as string[],
    list: () => workspaces,
    get: (id: string) => workspaces.find((workspace) => workspace.id === id),
    create: async (target: string, title?: string) => {
      calls.push({ path: target, title });
      if (failPaths.has(canonicalizeTarget(target))) {
        throw new Error('workspace path rejected');
      }
      const existing = workspaces.find(
        (workspace) =>
          canonicalizeTarget(workspace.path) === canonicalizeTarget(target)
      );
      if (existing) return existing;
      const workspace: FakeWorkspace = {
        id: `ws-${nextId++}`,
        path: target,
        title: title ?? path.basename(target),
        sessionIds: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      workspaces.push(workspace);
      return workspace;
    },
  };
}

type FakeRegistry = ReturnType<typeof createRegistry>;

async function createCore(options: {
  registry?: FakeRegistry;
  enabled?: boolean;
  dir?: string;
} = {}) {
  const dir =
    options.dir ??
    (await fs.mkdtemp(path.join(tmpdir(), 'inloe-isolation-')));
  const ownDir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-own-'));
  const baseDir = path.join(dir, 'personal');
  const attachmentsDir = path.join(dir, 'attachments');
  await fs.mkdir(baseDir, { recursive: true });
  await fs.mkdir(attachmentsDir, { recursive: true });
  const ownership = await OwnershipRegistry.open(
    path.join(ownDir, 'ownership.json')
  );
  const sessions = new SessionManager();
  const store = fakeStore(options.enabled ?? true);
  const core = new Isolation({
    store,
    sessions,
    ownership,
    personalBaseDir: baseDir,
    attachmentsDir,
  });
  const registry = options.registry ?? createRegistry();
  core.setRegistry(registry);
  const cleanup = async () => {
    await core.flush();
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(ownDir, { recursive: true, force: true });
  };
  return {
    dir,
    baseDir,
    attachmentsDir,
    ownership,
    sessions,
    store,
    core,
    registry,
    cleanup,
  };
}

// ── 工具与协议 ────────────────────────────────────────────────────

test('path helpers bound roots and sanitize directory names', () => {
  assert.equal(isPathWithin('/a/b', '/a/b'), true);
  assert.equal(isPathWithin('/a/b', '/a/b/c'), true);
  assert.equal(isPathWithin('/a/b', '/a/bc'), false);
  assert.equal(isPathWithin('/a/b', '/a'), false);
  assert.equal(isPathWithin('/a/b', '/a/c'), false);

  const sanitized = safeUserDirName('../../张三\\etc');
  assert.match(sanitized, /^[A-Za-z0-9._-]+$/);
  assert.equal(sanitized.startsWith('.'), false);
  assert.notEqual(safeUserDirName('alice'), safeUserDirName('bob'));
  assert.equal(safeUserDirName('').startsWith('user-'), true);
  assert.equal(
    personalWorkspaceDir('alice', '/base'),
    path.join('/base', safeUserDirName('alice'))
  );
});

test('rawOf unwraps cordis traceables', () => {
  const raw = { hello: true };
  const traceable = { [Symbol.for('cordis.original')]: raw } as object;
  assert.equal(rawOf(traceable), raw);
  assert.equal(rawOf(raw), raw);
  assert.equal(rawOf(undefined), undefined);
});

test('remote json validation mirrors the gateway rules', () => {
  assert.equal(isRemoteJsonValue(null), true);
  assert.equal(isRemoteJsonValue('text'), true);
  assert.equal(isRemoteJsonValue(true), true);
  assert.equal(isRemoteJsonValue(1.5), true);
  assert.equal(isRemoteJsonValue([1, { nested: ['ok'] }]), true);
  assert.equal(isRemoteJsonValue({ plain: 1 }), true);

  assert.equal(isRemoteJsonValue(-0), false);
  assert.equal(isRemoteJsonValue(Number.NaN), false);
  assert.equal(isRemoteJsonValue(Number.POSITIVE_INFINITY), false);
  assert.equal(isRemoteJsonValue(undefined), false);
  assert.equal(isRemoteJsonValue(() => undefined), false);
  assert.equal(isRemoteJsonValue(new Date()), false);
  assert.equal(isRemoteJsonValue(new Map()), false);
  // eslint-disable-next-line no-sparse-arrays
  assert.equal(isRemoteJsonValue([, 1]), false);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.equal(isRemoteJsonValue(cyclic), false);
  const withSymbolKey = { [Symbol('x')]: 1 };
  assert.equal(isRemoteJsonValue(withSymbolKey), false);
  assert.equal(isRemoteJsonValue({ nested: undefined }), false);
});

test('remote event result payloads validate like the gateway', () => {
  const next = {
    clientId: 'c1',
    eventId: 'e1',
    outcome: { kind: 'next' },
  };
  assert.deepEqual(parseRemoteEventResultPayload({ args: next }), next);

  const result = {
    clientId: 'c1',
    eventId: 'e1',
    outcome: { kind: 'result', value: { ok: true } },
  };
  assert.deepEqual(
    parseRemoteEventResultPayload({ args: result }),
    result
  );
  assert.deepEqual(
    parseRemoteEventResultPayload({
      args: {
        clientId: 'c1',
        eventId: 'e1',
        outcome: { kind: 'rejected', error: { name: 'RemoteError', message: 'boom', code: 'x/y', details: { a: 1 } } },
      },
    }),
    {
      clientId: 'c1',
      eventId: 'e1',
      outcome: {
        kind: 'rejected',
        error: { name: 'RemoteError', message: 'boom', code: 'x/y', details: { a: 1 } },
      },
    }
  );
  assert.deepEqual(
    parseRemoteEventResult({
      clientId: 'c1',
      eventId: 'e1',
      outcome: { kind: 'rejected', error: { name: 'E', message: 'm' } },
    }).outcome,
    { kind: 'rejected', error: { name: 'E', message: 'm' } }
  );

  for (const bad of [null, {}, [], { args: [], extra: 1 }, { other: 1 }]) {
    assert.throws(
      () => parseRemoteEventResultPayload(bad),
      /typert gateway: Remote event result requires exactly one plain-object args field/
    );
  }
  assert.throws(
    () => parseRemoteEventResultPayload({ args: 5 }),
    /api gateway: invalid Remote event result/
  );
  assert.throws(
    () => parseRemoteEventResultPayload({ args: [] }),
    /api gateway: invalid Remote event result/
  );
  assert.throws(
    () => parseRemoteEventResultPayload({ args: { clientId: 'c1' } }),
    /api gateway: invalid Remote event result/
  );
  assert.throws(
    () =>
      parseRemoteEventResultPayload({
        args: { clientId: '', eventId: 'e1', outcome: { kind: 'next' } },
      }),
    /api gateway: invalid Remote event result/
  );
  assert.throws(
    () =>
      parseRemoteEventResultPayload({
        args: {
          clientId: 'c1',
          eventId: 'e1',
          outcome: { kind: 'rejected', error: { name: '', message: 'm' } },
        },
      }),
    /api gateway: invalid Remote event rejection/
  );
  assert.throws(
    () =>
      parseRemoteEventResultPayload({
        args: {
          clientId: 'c1',
          eventId: 'e1',
          outcome: { kind: 'result', value: -0 },
        },
      }),
    /api gateway: invalid Remote event result/
  );
});

test('denied errors and principal helpers keep the wire contract', () => {
  const error = deniedRemoteError('session/create', 'workspace-not-allowed') as Error & {
    isDSHRemoteError?: boolean;
    code?: string;
    details?: unknown;
  };
  assert.equal(error.name, 'RemoteError');
  assert.equal(error.isDSHRemoteError, true);
  assert.equal(error.code, 'remote-access/denied');
  assert.deepEqual(error.details, {
    action: 'session/create',
    reason: 'workspace-not-allowed',
  });
  assert.equal(
    error.message,
    'remote access: session/create: access denied (workspace-not-allowed)'
  );

  assert.equal(
    principalUsername({ kind: 'inloe', username: 'alice' }),
    'alice'
  );
  assert.equal(principalUsername({ kind: 'inloe', username: '' }), undefined);
  assert.equal(principalUsername({ kind: 'owner' }), undefined);
  assert.equal(principalUsername(undefined), undefined);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord({}), true);
});

// ── 访问策略 ──────────────────────────────────────────────────────

function decide(
  policy: ReturnType<typeof createInloePolicy>,
  principal: unknown,
  action: string,
  resource: { kind: string; id?: string },
  args?: Record<string, unknown>
) {
  const request =
    args === undefined ? { action, resource } : { action, resource, args };
  let refusal: { kind: 'deny'; reason: string } | undefined;
  for (const binding of policy.bindings(principal)) {
    if (
      binding.resource.kind !== resource.kind ||
      binding.resource.id !== resource.id
    ) {
      continue;
    }
    if (!binding.role.actions.includes(action)) continue;
    if (!binding.condition) return { kind: 'allow' as const, reason: '' };
    const decision = binding.condition(request);
    if (decision.kind === 'allow') return { kind: 'allow' as const, reason: '' };
    refusal ??= decision;
  }
  return refusal ?? { kind: 'deny' as const, reason: 'no-allow' };
}

test('policy isolates normal users and keeps admins within their own resources', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-policy-'));
  const baseDir = path.join(dir, 'personal');
  const alicePersonal = personalWorkspaceDir('alice', baseDir);
  const adminPersonal = personalWorkspaceDir('admin', baseDir);
  const registry = createRegistry([
    { id: 'ws-admin', path: path.join(dir, 'projects', 'admin'), title: 'admin', sessionIds: ['s-admin'], createdAt: '', updatedAt: '' },
    { id: 'ws-alice', path: path.join(dir, 'projects', 'alice'), title: 'alice', sessionIds: ['s-alice'], createdAt: '', updatedAt: '' },
    { id: 'ws-legacy', path: path.join(dir, 'projects', 'legacy'), title: 'legacy', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  const harness = await createCore({ registry, dir });
  t.after(harness.cleanup);

  const { core, ownership, sessions } = harness;
  ownership.recordWorkspace('ws-admin', 'admin');
  ownership.recordWorkspace('ws-alice', 'alice');
  ownership.recordSession('s-admin', 'admin');
  ownership.recordSession('s-alice', 'alice');
  ownership.recordSession('s-bob', 'bob');
  issue(sessions, { username: 'admin', permissions: ['admin'] });
  issue(sessions, { username: 'alice' });
  core.setTypert({ local: { list: () => [{ namespace: 'extra', method: 'ping' }] } });

  const unavailablePolicy = createInloePolicy(core);
  assert.deepEqual(
    decide(
      unavailablePolicy,
      { kind: 'inloe', username: 'alice' },
      'directoryPicker/list',
      { kind: 'global' },
      {}
    ),
    { kind: 'deny', reason: 'directory-picker-unavailable' }
  );
  core.setDirectoryPicker({
    list() {},
    createDirectory() {},
  });
  const policy = createInloePolicy(core);
  const alice = { kind: 'inloe', username: 'alice' };
  const admin = { kind: 'inloe', username: 'admin' };
  const global = { kind: 'global' };
  const wsAlice = { kind: 'workspace', id: 'ws-alice' };
  const wsAdmin = { kind: 'workspace', id: 'ws-admin' };
  const wsUnknown = { kind: 'workspace', id: 'ws-legacy' };
  const sAlice = { kind: 'session', id: 's-alice' };
  const sAdmin = { kind: 'session', id: 's-admin' };
  const sBob = { kind: 'session', id: 's-bob' };

  // 未知/非隔离身份不获得任何绑定
  assert.deepEqual(policy.bindings({ kind: 'owner' }), []);
  assert.deepEqual(policy.bindings({ kind: 'inloe' }), []);
  assert.deepEqual(policy.bindings({ kind: 'inloe', username: 'nobody' }).length, 4);

  // 普通用户：全局只读会话目录，会话/工作区仅限自有
  assert.equal(decide(policy, alice, 'session/list', global).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/search', global).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/create', global).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/state', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/state', sAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'session/list', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/search', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/list', sAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'session/prompt', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/prompt', sBob).kind, 'deny');
  assert.equal(decide(policy, alice, 'workspaceFiles/read', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'workspaceFiles/read', sAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'workspace/follow', wsAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'workspace/follow', wsAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'workspace/rename', wsAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'workspace/rename', wsAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'workspace/archiveSession', sAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'workspace/archiveSession', sAdmin).kind, 'deny');
  assert.equal(decide(policy, alice, 'session/create', wsAlice).kind, 'allow');
  assert.equal(decide(policy, alice, 'session/create', wsAdmin).kind, 'deny');

  // 普通用户不获得宿主级能力
  for (const action of [
    'session/initializeDefaultModel',
    'session/canOpenWorkspacePath',
    'session/openWorkspacePath',
    'session/workspacePathApplications',
    'sessionReferenceResolver/candidates',
    'settings/update',
    'settings/describe',
    'pluginManager/listPlugins',
    'directoryPicker/pick',
    'terminal/create',
    'job/list',
    'workspace/create',
    'credential/describe',
    'extra/ping',
  ]) {
    assert.equal(decide(policy, alice, action, global).kind, 'deny', action);
  }
  assert.equal(decide(policy, alice, 'session/initializeDefaultModel', sAlice).kind, 'deny');

  // 事件只放行 api-session 五类
  for (const name of ['added', 'removed', 'status', 'activity', 'error']) {
    assert.equal(decide(policy, alice, `event:api-session/${name}`, sAlice).kind, 'allow', name);
    assert.equal(decide(policy, alice, `event:api-session/${name}`, sAdmin).kind, 'deny', name);
  }
  assert.equal(decide(policy, alice, 'event:llm/models-updated', global).kind, 'deny');
  assert.equal(decide(policy, alice, 'event:approval/request', sAlice).kind, 'deny');
  assert.equal(decide(policy, alice, 'event:goal/activation-changed', sAlice).kind, 'deny');

  // workspace/create 路径校验
  assert.deepEqual(decide(policy, alice, 'workspace/create', global), { kind: 'deny', reason: 'workspace-path-required' });
  assert.deepEqual(
    decide(policy, alice, 'workspace/create', global, { request: { path: 'relative/path' } }),
    { kind: 'deny', reason: 'workspace-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'admin') } }),
    { kind: 'deny', reason: 'workspace-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'legacy') } }),
    { kind: 'deny', reason: 'workspace-path-not-allowed' }
  );
  assert.equal(
    decide(policy, alice, 'workspace/create', global, { request: { path: path.join(alicePersonal, 'nested') } }).kind,
    'allow'
  );
  assert.equal(
    decide(policy, alice, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'alice') } }).kind,
    'allow'
  );
  // 管理员同样只能创建/复用自有工作区或个人根内目录
  assert.deepEqual(
    decide(policy, admin, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'legacy') } }),
    { kind: 'deny', reason: 'workspace-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, admin, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'alice') } }),
    { kind: 'deny', reason: 'workspace-path-not-allowed' }
  );
  assert.equal(
    decide(policy, admin, 'workspace/create', global, { request: { path: path.join(dir, 'projects', 'admin') } }).kind,
    'allow'
  );
  assert.equal(
    decide(policy, admin, 'workspace/create', global, { request: { path: path.join(adminPersonal, 'nested') } }).kind,
    'allow'
  );

  // directoryPicker：普通用户仅限个人目录，管理员保持全局
  assert.equal(decide(policy, alice, 'directoryPicker/list', global, {}).kind, 'allow');
  assert.equal(decide(policy, alice, 'directoryPicker/list', global, { path: alicePersonal }).kind, 'allow');
  assert.equal(decide(policy, alice, 'directoryPicker/list', global, { path: path.join(alicePersonal, 'nested') }).kind, 'allow');
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/list', global, { path: path.join(dir, 'projects', 'admin') }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/list', global, { path: baseDir }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/list', global, { path: 'relative/path' }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/list', global, { path: path.join(alicePersonal, '..', safeUserDirName('bob')) }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  assert.equal(
    decide(policy, alice, 'directoryPicker/createDirectory', global, { path: alicePersonal, name: 'projects' }).kind,
    'allow'
  );
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/createDirectory', global, { path: path.join(dir, 'projects', 'admin'), name: 'x' }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  for (const name of ['', ' ', '.', '..', 'a/b', 'a\\b']) {
    assert.deepEqual(
      decide(policy, alice, 'directoryPicker/createDirectory', global, { path: alicePersonal, name }),
      { kind: 'deny', reason: 'directory-name-not-allowed' },
      name
    );
  }
  assert.deepEqual(
    decide(policy, alice, 'directoryPicker/list', global),
    { kind: 'deny', reason: 'directory-path-required' }
  );
  assert.deepEqual(
    decide(policy, admin, 'directoryPicker/list', global, { path: '/etc' }),
    { kind: 'deny', reason: 'directory-path-not-allowed' }
  );
  assert.equal(decide(policy, admin, 'directoryPicker/list', global, {}).kind, 'allow');
  assert.equal(decide(policy, admin, 'directoryPicker/list', global, { path: adminPersonal }).kind, 'allow');
  assert.equal(decide(policy, admin, 'directoryPicker/pick', global).kind, 'allow');

  // subagents：父子会话都必须归当前用户（子会话未登记时放行）
  assert.deepEqual(decide(policy, alice, 'subagents/prompt', global), { kind: 'deny', reason: 'subagent-session-required' });
  assert.equal(
    decide(policy, alice, 'subagents/prompt', global, { request: { parentSessionId: 's-alice', childSessionId: 's-new-child' } }).kind,
    'allow'
  );
  assert.deepEqual(
    decide(policy, alice, 'subagents/prompt', global, { request: { parentSessionId: 's-admin', childSessionId: 's-new-child' } }),
    { kind: 'deny', reason: 'session-not-allowed' }
  );
  assert.deepEqual(
    decide(policy, alice, 'subagents/prompt', global, { request: { parentSessionId: 's-alice', childSessionId: 's-admin' } }),
    { kind: 'deny', reason: 'session-not-allowed' }
  );
  assert.equal(
    decide(policy, alice, 'subagents/interruptByParent', global, { parentSessionId: 's-alice', childSessionId: 's-new-child' }).kind,
    'allow'
  );

  // 管理员：保留系统级动作，但工作区/会话资源仍按归属隔离
  const adminActions = policy
    .bindings(admin)
    .find((binding) => binding.resource.kind === 'global')
    ?.role.actions;
  assert.ok(adminActions);
  for (const action of [
    'session/initializeDefaultModel',
    'session/openWorkspacePath',
    'settings/update',
    'pluginManager/installBundle',
    'extra/ping',
    'event:llm/models-updated',
    'workspace/delete',
  ]) {
    assert.equal(adminActions.includes(action), true, action);
  }
  assert.equal(decide(policy, admin, 'extra/ping', global).kind, 'allow');
  assert.equal(decide(policy, admin, 'workspace/delete', wsAdmin).kind, 'allow');
  assert.equal(decide(policy, admin, 'workspace/delete', wsAlice).kind, 'deny');
  assert.equal(decide(policy, admin, 'workspace/follow', wsAdmin).kind, 'allow');
  assert.equal(decide(policy, admin, 'workspace/follow', wsAlice).kind, 'deny');
  assert.equal(decide(policy, admin, 'session/state', sAdmin).kind, 'allow');
  assert.equal(decide(policy, admin, 'session/state', sBob).kind, 'deny');
  assert.equal(decide(policy, admin, 'session/state', sAlice).kind, 'deny');
  assert.equal(decide(policy, admin, 'session/list', sAlice).kind, 'deny');
  assert.equal(decide(policy, admin, 'event:llm/models-updated', global).kind, 'allow');
  assert.equal(decide(policy, admin, 'event:api-session/added', sAdmin).kind, 'allow');
  assert.equal(decide(policy, admin, 'event:api-session/added', sBob).kind, 'deny');

  // 重新设置 typert 会刷新动态动作缓存
  core.setTypert({ local: { list: () => [{ namespace: 'extra', method: 'fresh' }] } });
  const refreshed = createInloePolicy(core)
    .bindings(admin)
    .find((binding) => binding.resource.kind === 'global')?.role.actions;
  assert.equal(refreshed?.includes('extra/fresh'), true);
  assert.equal(refreshed?.includes('extra/ping'), false);
});

// ── 路径与精确路由 ────────────────────────────────────────────────

test('filesystem paths and exact routes are scoped to the owner', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-paths-'));
  const baseDir = path.join(dir, 'personal');
  const attachmentsDir = path.join(dir, 'attachments');
  const aliceRoot = personalWorkspaceDir('alice', baseDir);
  const bobRoot = personalWorkspaceDir('bob', baseDir);
  const adminRoot = personalWorkspaceDir('admin', baseDir);
  const wsAlicePath = path.join(dir, 'projects', 'alice-ws');
  const wsBobPath = path.join(dir, 'projects', 'bob-ws');
  mkdirSync(aliceRoot, { recursive: true });
  mkdirSync(bobRoot, { recursive: true });
  mkdirSync(adminRoot, { recursive: true });
  mkdirSync(wsAlicePath, { recursive: true });
  mkdirSync(wsBobPath, { recursive: true });
  mkdirSync(attachmentsDir, { recursive: true });
  const aliceFile = path.join(aliceRoot, 'note.txt');
  const wsFile = path.join(wsAlicePath, 'readme.md');
  const bobFile = path.join(bobRoot, 'private.txt');
  const adminFile = path.join(adminRoot, 'admin.txt');
  const outsideFile = path.join(dir, 'secret.txt');
  const attachmentFile = path.join(attachmentsDir, 'upload.bin');
  writeFileSync(aliceFile, 'hello');
  writeFileSync(wsFile, 'ws');
  writeFileSync(bobFile, 'bob');
  writeFileSync(adminFile, 'admin');
  writeFileSync(outsideFile, 'secret');
  writeFileSync(attachmentFile, 'bin');
  const escapeLink = path.join(aliceRoot, 'escape.txt');
  symlinkSync(outsideFile, escapeLink);

  const registry = createRegistry([
    { id: 'ws-alice', path: wsAlicePath, title: 'alice', sessionIds: [], createdAt: '', updatedAt: '' },
    { id: 'ws-bob', path: wsBobPath, title: 'bob', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  const harness = await createCore({ registry, dir });
  t.after(harness.cleanup);
  const { core, ownership } = harness;
  issue(harness.sessions, { username: 'admin', permissions: ['admin'] });
  ownership.recordWorkspace('ws-alice', 'alice');
  ownership.recordWorkspace('ws-bob', 'bob');
  ownership.recordSession('s-alice', 'alice');
  ownership.recordSession('s-bob', 'bob');
  ownership.recordSession('s-admin', 'admin');

  assert.equal(core.isPathAllowedForUser('alice', aliceFile), true);
  assert.equal(core.isPathAllowedForUser('alice', path.join(aliceRoot, 'not-created', 'deep.txt')), true);
  assert.equal(core.isPathAllowedForUser('alice', wsFile), true);
  assert.equal(core.isPathAllowedForUser('alice', bobFile), false);
  assert.equal(core.isPathAllowedForUser('alice', outsideFile), false);
  assert.equal(core.isPathAllowedForUser('alice', attachmentFile), false);
  assert.equal(core.isPathAllowedForUser('alice', escapeLink), false);
  assert.equal(
    core.isPathAllowedForUser('alice', path.join(aliceRoot, '..', safeUserDirName('bob'), 'private.txt')),
    false
  );
  assert.equal(core.isPathAllowedForUser('alice', 'relative/file.txt'), false);
  assert.equal(core.isPathAllowedForUser('alice', `${aliceFile}\0`), false);
  assert.equal(core.isPathAllowedForUser('alice', ''), false);
  assert.equal(core.isPathAllowedForUser('admin', adminFile), true);
  assert.equal(core.isPathAllowedForUser('admin', outsideFile), false);
  assert.equal(core.isPathAllowedForUser('admin', bobFile), false);

  const allowed = (
    user: string,
    method: string,
    pathname: string,
    query: Record<string, string> = {}
  ) => core.isRouteAllowed(user, method, pathname, new URLSearchParams(query));

  // /api/file：必须真实存在且 realpath 落在自有根内（含附件目录）
  assert.equal(allowed('alice', 'GET', '/api/file', { path: aliceFile }), true);
  assert.equal(allowed('alice', 'HEAD', '/api/file', { path: wsFile }), true);
  assert.equal(allowed('alice', 'GET', '/api/file', { path: attachmentFile }), true);
  assert.equal(allowed('alice', 'GET', '/api/file', { path: escapeLink }), false);
  assert.equal(allowed('alice', 'GET', '/api/file', { path: outsideFile }), false);
  assert.equal(allowed('alice', 'GET', '/api/file', { path: bobFile }), false);
  assert.equal(allowed('alice', 'GET', '/api/file', { path: path.join(aliceRoot, 'missing.txt') }), false);
  assert.equal(allowed('alice', 'GET', '/api/file', {}), false);
  assert.equal(allowed('alice', 'POST', '/api/file', { path: aliceFile }), false);
  assert.equal(allowed('admin', 'GET', '/api/file', { path: adminFile }), true);
  assert.equal(allowed('admin', 'GET', '/api/file', { path: outsideFile }), false);
  assert.equal(allowed('admin', 'GET', '/api/file', { path: bobFile }), false);

  // 按 sessionId 归属的精确路由
  assert.equal(allowed('alice', 'GET', '/api/session.export', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'HEAD', '/api/session.markdown', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'GET', '/api/changes.summary', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'GET', '/api/changes.diff', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'GET', '/api/changes.open', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'POST', '/api/changes.open', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'GET', '/api/present.open', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'POST', '/api/present.open', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'POST', '/api/session/uploadFileBinary', { sessionId: 's-alice' }), true);

  for (const [method, pathname] of [
    ['GET', '/api/session.export'],
    ['HEAD', '/api/session.markdown'],
    ['GET', '/api/changes.summary'],
    ['GET', '/api/changes.diff'],
    ['GET', '/api/changes.open'],
    ['POST', '/api/changes.open'],
    ['GET', '/api/present.open'],
    ['POST', '/api/present.open'],
    ['POST', '/api/session/uploadFileBinary'],
  ] as const) {
    assert.equal(allowed('alice', method, pathname, { sessionId: 's-bob' }), false, pathname);
    assert.equal(allowed('alice', method, pathname, {}), false, pathname);
  }
  assert.equal(allowed('alice', 'GET', '/api/changes.summary', { sessionId: 's-alice' }), true);
  assert.equal(allowed('alice', 'POST', '/api/session.export', { sessionId: 's-alice' }), false);
  assert.equal(allowed('alice', 'GET', '/api/session/uploadFileBinary', { sessionId: 's-alice' }), false);
  assert.equal(allowed('alice', 'GET', '/api/liveshare.ownerCredential', { sessionId: 's-alice' }), false);
  assert.equal(allowed('admin', 'GET', '/api/session.export', { sessionId: 's-admin' }), true);
  assert.equal(allowed('admin', 'GET', '/api/session.export', { sessionId: 's-bob' }), false);
  assert.equal(allowed('admin', 'GET', '/api/changes.summary', { sessionId: 'missing' }), false);
  assert.equal(allowed('admin', 'GET', '/api/session.export', {}), false);

  // 精确 fetch 路由查表
  core.setConnection({
    fetchRoutes: new Map([
      ['/api/file', { methods: new Set(['GET', 'HEAD']) }],
    ]),
  });
  assert.ok(core.findFetchRoute('/api/file', 'GET'));
  assert.equal(core.findFetchRoute('/api/file', 'POST'), undefined);
  assert.equal(core.findFetchRoute('/api/other', 'GET'), undefined);

  // allowedRoots 包含自有工作区与个人目录（及可选附件目录）
  const roots = core.allowedRoots('alice');
  assert.equal(roots.includes(canonicalizeTarget(wsAlicePath)), true);
  assert.equal(roots.includes(canonicalizeTarget(aliceRoot)), true);
  assert.equal(core.allowedRoots('alice', true).includes(canonicalizeTarget(attachmentsDir)), true);

  // 个人目录本身被替换为外部软链时不视为允许根
  const malloryRoot = personalWorkspaceDir('mallory', baseDir);
  symlinkSync(attachmentsDir, malloryRoot);
  assert.equal(
    core.personalRoot('mallory'),
    path.join(canonicalizeTarget(baseDir), safeUserDirName('mallory'))
  );
  assert.equal(core.isPathAllowedForUser('mallory', path.join(attachmentsDir, 'x')), false);
  assert.equal(core.isPathAllowedForUser('mallory', path.join(malloryRoot, 'x')), false);
});

// ── 归属记录、历史认领与令牌 ───────────────────────────────────────

test('session ownership follows parent, ALS user and working directory', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-own-track-'));
  const baseDir = path.join(dir, 'personal');
  const aliceRoot = personalWorkspaceDir('alice', baseDir);
  const wsAlicePath = path.join(dir, 'projects', 'alice');
  mkdirSync(aliceRoot, { recursive: true });
  mkdirSync(wsAlicePath, { recursive: true });
  const registry = createRegistry([
    { id: 'ws-alice', path: wsAlicePath, title: 'alice', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  const harness = await createCore({ registry, dir });
  t.after(harness.cleanup);
  const { core, ownership, sessions } = harness;
  ownership.recordWorkspace('ws-alice', 'alice');
  ownership.recordSession('s-alice', 'alice');
  issue(sessions, { username: 'alice' });
  core.setLiveSessions({
    get: (id: string) =>
      id === 'live-cwd'
        ? { id, header: { cwd: path.join(wsAlicePath, 'sub') } }
        : undefined,
    list: () => [],
  });

  // 父会话归属优先于 cwd
  core.recordCreatedSession({
    id: 'child-1',
    header: { parentSession: 's-alice', cwd: path.join(baseDir, safeUserDirName('bob')) },
  });
  assert.equal(ownership.ownerOfSession('child-1'), 'alice');

  // ALS 用户
  runAsUser('alice', () => {
    core.recordCreatedSession({ id: 'als-1', header: {} });
  });
  assert.equal(ownership.ownerOfSession('als-1'), 'alice');

  // 仅凭 cwd 归属（个人目录）
  core.recordCreatedSession({
    id: 'cwd-1',
    header: { cwd: path.join(aliceRoot, 'nested') },
  });
  assert.equal(ownership.ownerOfSession('cwd-1'), 'alice');

  // 无任何线索不记录
  core.recordCreatedSession({ id: 'orphan' });
  assert.equal(ownership.ownerOfSession('orphan'), undefined);

  // 已登记的归属不会被覆盖
  core.recordCreatedSession({ id: 's-alice', header: { parentSession: 'child-1' } });
  assert.equal(ownership.ownerOfSession('s-alice'), 'alice');

  // 未登记的活动会话通过 cwd 判定
  assert.equal(core.ownerByCwd(path.join(wsAlicePath, 'sub', 'deep')), 'alice');
  assert.equal(core.ownerByCwd(path.join(dir, 'elsewhere')), undefined);
  assert.equal(core.userOwnsAgent('alice', 'live-cwd'), true);
  assert.equal(core.userOwnsAgent('bob', 'live-cwd'), false);
  assert.equal(core.userOwnsAgent('alice', 's-alice'), true);
  assert.equal(core.userOwnsAgent('bob', 's-alice'), false);
  assert.equal(core.userOwnsAgent('alice', 'unknown-agent'), false);

  // 关闭隔离后不再记录新会话
  harness.store.current.login.enabled = false;
  core.recordCreatedSession({ id: 'disabled-1', header: { parentSession: 's-alice' } });
  assert.equal(ownership.ownerOfSession('disabled-1'), undefined);
});

test('legacy resources are claimed once by the first admin', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-legacy-'));
  const registry = createRegistry([
    { id: 'ws-legacy', path: path.join(dir, 'legacy'), title: 'legacy', sessionIds: ['s-old', 's-owned'], createdAt: '', updatedAt: '' },
    { id: 'ws-owned', path: path.join(dir, 'owned'), title: 'owned', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  registry.archivedSessionIds = ['s-arch'];
  const harness = await createCore({ registry, dir });
  t.after(harness.cleanup);
  const { core, ownership, sessions } = harness;
  ownership.recordSession('s-owned', 'alice');
  ownership.recordWorkspace('ws-owned', 'alice');
  core.setPersistence({
    list: async () => [{ header: { id: 's-persisted' } }, { id: 's-persisted-2' }],
    stat: async () => undefined,
  });
  issue(sessions, { username: 'admin', permissions: ['admin'] });

  core.noteAdmin('admin');
  await core.refreshLegacyAsync();
  await core.flush();

  assert.equal(ownership.ownerOfWorkspace('ws-legacy'), 'admin');
  assert.equal(ownership.ownerOfWorkspace('ws-owned'), 'alice');
  assert.equal(ownership.ownerOfSession('s-old'), 'admin');
  assert.equal(ownership.ownerOfSession('s-arch'), 'admin');
  assert.equal(ownership.ownerOfSession('s-persisted'), 'admin');
  assert.equal(ownership.ownerOfSession('s-persisted-2'), 'admin');
  assert.equal(ownership.ownerOfSession('s-owned'), 'alice');

  // 第二位管理员不会抢走已认领资源
  issue(sessions, { username: 'admin2', permissions: ['admin'] });
  core.noteAdmin('admin2');
  await core.refreshLegacyAsync();
  assert.equal(ownership.ownerOfWorkspace('ws-legacy'), 'admin');
  assert.equal(ownership.ownerOfSession('s-old'), 'admin');

  // 管理员策略包含全部工作区与会话
  const actions = core.allEndpointActions();
  assert.ok(actions.includes('event:api-session/added'));
  assert.ok(actions.includes('session/initializeDefaultModel'));
  const policy = createInloePolicy(core);
  const adminBindings = policy.bindings({ kind: 'inloe', username: 'admin' });
  assert.ok(adminBindings.some((binding) => binding.resource.kind === 'workspace' && binding.resource.id === 'ws-legacy'));
  assert.ok(adminBindings.some((binding) => binding.resource.kind === 'session' && binding.resource.id === 's-persisted'));
});

test('gateway tokens resolve per session owner and fail closed', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-tokens-'));
  const harness = await createCore({ dir });
  t.after(harness.cleanup);
  const { core, ownership, sessions } = harness;
  const alice = issue(sessions, { username: 'alice', gatewayToken: 'gw-alice' });
  const bob = issue(sessions, { username: 'bob', gatewayToken: 'gw-bob' });
  const admin = issue(sessions, {
    username: 'admin',
    permissions: ['admin'],
    gatewayToken: 'gw-admin',
  });
  ownership.recordSession('s-alice', 'alice');
  ownership.recordSession('s-bob', 'bob');
  ownership.recordSession('s-admin', 'admin');
  ownership.recordSession('s-idle', 'idle');

  const tokens = createTokenService(sessions, ownership);
  assert.equal(tokens.tokenForSession('s-alice'), 'gw-alice');
  assert.equal(tokens.tokenForSession('s-bob'), 'gw-bob');
  assert.equal(tokens.tokenForSession('s-admin'), 'gw-admin');
  assert.equal(tokens.tokenForSession('s-idle'), undefined);
  assert.equal(tokens.tokenForSession('s-unknown'), undefined);
  assert.equal(tokens.tokenForSession(''), undefined);
  assert.equal(tokens.managementToken(), 'gw-admin');
  assert.equal(tokens.anyActiveToken(), 'gw-admin');
  assert.equal(core.managementToken(), 'gw-admin');
  assert.equal(core.tokenForSession('s-bob'), 'gw-bob');

  // HTTP 路由类插件按请求的 Inloe 会话取令牌：每个登录用户各拿各的，未登录/未知 cookie 返回 undefined
  const reqOf = (cookie: string) => ({ headers: { cookie } });
  assert.equal(tokens.tokenForRequest(reqOf(alice.cookie))?.token, 'gw-alice');
  assert.equal(tokens.tokenForRequest(reqOf(bob.cookie))?.token, 'gw-bob');
  assert.equal(tokens.tokenForRequest(reqOf(bob.cookie))?.identity.username, 'bob');
  assert.equal(tokens.tokenForRequest(reqOf(admin.cookie))?.identity.username, 'admin');
  assert.equal(tokens.tokenForRequest(reqOf('inloe-session=nope')), undefined);
  assert.equal(tokens.tokenForRequest({}), undefined);
  assert.equal(tokens.tokenForRequest(undefined), undefined);
  // 未注入登录门回调（桌面/旧环境）不强制按请求鉴权；共享 Web 开启登录门时强制
  assert.equal(tokens.requiresRequestAuth(), false);
  assert.equal(
    createTokenService(sessions, ownership, { loginRequired: () => true }).requiresRequestAuth(),
    true
  );
  assert.equal(
    createTokenService(sessions, ownership, {
      loginRequired: () => {
        throw new Error('boom');
      },
    }).requiresRequestAuth(),
    false
  );

  // 登出后会话令牌消失；管理令牌回落到其他登录者
  sessions.deleteToken(admin.token);
  assert.equal(tokens.tokenForSession('s-admin'), undefined);
  assert.equal(tokens.tokenForRequest(reqOf(admin.cookie)), undefined);
  assert.equal(tokens.managementToken(), 'gw-alice');
  sessions.deleteToken(alice.token);
  sessions.deleteToken(bob.token);
  assert.equal(tokens.anyActiveToken(), undefined);
  assert.equal(tokens.managementToken(), undefined);
  assert.equal(tokens.tokenForRequest(reqOf(alice.cookie)), undefined);
});

// ── 安装补丁的集成测试 ────────────────────────────────────────────

type Receiver = {
  ctx: {
    invocation: { peer: { principal: { kind: string; username: string } } };
  };
};

function receiverFor(username: string): Receiver {
  return {
    ctx: {
      invocation: { peer: { principal: { kind: 'inloe', username } } },
    },
  };
}

function directoryListingFor(target: string) {
  const crumbs: Array<{ name: string; path: string; hidden: boolean }> = [];
  let current = target;
  for (;;) {
    const parent = path.dirname(current);
    crumbs.unshift({
      name: parent === current ? current : path.basename(current),
      path: current,
      hidden: false,
    });
    if (parent === current) break;
    current = parent;
  }
  const entries: Array<{ name: string; path: string; hidden: boolean }> = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    let enterable = entry.isDirectory();
    if (!enterable && entry.isSymbolicLink()) {
      try {
        enterable = statSync(path.join(target, entry.name)).isDirectory();
      } catch {
        enterable = false;
      }
    }
    if (!enterable) continue;
    entries.push({
      name: entry.name,
      path: path.join(target, entry.name),
      hidden: entry.name.startsWith('.'),
    });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return {
    path: target,
    home: '/host-home',
    crumbs,
    entries,
    truncated: false,
  };
}

function createInstallHarnessParts() {
  const listeners: Array<{
    event: string;
    fn: (...args: unknown[]) => void;
    options: unknown;
  }> = [];
  const effects: Array<() => void> = [];
  const services: Record<string, unknown> = {};
  const ctx = {
    get(name: string) {
      return services[name];
    },
    on(event: string, fn: (...args: unknown[]) => void, options?: unknown) {
      const entry = { event, fn, options };
      listeners.push(entry);
      return () => {
        const index = listeners.indexOf(entry);
        if (index >= 0) listeners.splice(index, 1);
        return index >= 0;
      };
    },
    inject() {
      /* services are registered before install */
    },
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose as () => void);
    },
    provide(name: string, value: unknown) {
      services[name] = value;
      return () => {
        delete services[name];
      };
    },
  } as unknown as Context;
  const emit = (event: string, ...args: unknown[]) => {
    for (const entry of [...listeners]) {
      if (entry.event === event) entry.fn(...args);
    }
  };
  return { ctx, services, listeners, effects, emit };
}

async function createInstallHarness(options: {
  enabled?: boolean;
  registry?: FakeRegistry;
  dir?: string;
  ownership?: { sessions?: Record<string, string>; workspaces?: Record<string, string> };
} = {}) {
  const dir =
    options.dir ?? (await fs.mkdtemp(path.join(tmpdir(), 'inloe-install-')));
  const baseDir = path.join(dir, 'personal');
  const attachmentsDir = path.join(dir, 'attachments');
  mkdirSync(baseDir, { recursive: true });
  mkdirSync(attachmentsDir, { recursive: true });
  const ownershipPath = path.join(dir, 'ownership.json');
  if (options.ownership) {
    writeFileSync(
      ownershipPath,
      JSON.stringify({
        version: 1,
        sessions: options.ownership.sessions ?? {},
        workspaces: options.ownership.workspaces ?? {},
      })
    );
  }
  const registry = options.registry ?? createRegistry();
  const sessions = new SessionManager();
  const store = fakeStore(options.enabled ?? true);

  const browserPeer = { id: 'browser', principal: { kind: 'owner' } };
  const createdPeers: Array<Record<string, unknown>> = [];
  const disposedPeers: Array<Record<string, unknown>> = [];
  const originalAdmit = function (_req: unknown) {
    return { peer: browserPeer };
  };
  const connection = {
    disposed: false,
    browserPeer,
    fetchRoutes: new Map<string, { methods: Set<string> }>([
      ['/api/file', { methods: new Set(['GET', 'HEAD']) }],
      ['/api/session.export', { methods: new Set(['GET', 'HEAD']) }],
      ['/api/session.markdown', { methods: new Set(['GET', 'HEAD']) }],
      ['/api/changes.summary', { methods: new Set(['GET']) }],
      ['/api/changes.diff', { methods: new Set(['GET']) }],
      ['/api/changes.open', { methods: new Set(['GET', 'POST']) }],
      ['/api/present.open', { methods: new Set(['GET', 'POST']) }],
      ['/api/session/uploadFileBinary', { methods: new Set(['POST']) }],
    ]),
    admit: originalAdmit,
    createPeer(peerOptions: { principal: unknown; interactions?: string }) {
      const controller = new AbortController();
      const peer: Record<string, unknown> = {
        id: `peer-${createdPeers.length + 1}`,
        principal: peerOptions.principal,
        interactions: peerOptions.interactions,
        signal: controller.signal,
        disposed: false,
        abort: () => controller.abort(),
        dispose: () => {
          peer.disposed = true;
          disposedPeers.push(peer);
          return Promise.resolve();
        },
      };
      createdPeers.push(peer);
      return peer;
    },
  };

  const policyRegistrations: Array<{ kind: string; policy: unknown }> = [];
  const invalidations: unknown[] = [];
  const remoteAccess = {
    registerPolicy(kind: string, policy: unknown) {
      policyRegistrations.push({ kind, policy });
      return () => undefined;
    },
    invalidate(principal?: unknown) {
      invalidations.push(principal);
    },
  };

  const remoteEventClients = new Map<string, Record<string, unknown>>();
  const pendingRemoteEvents = new Map<string, Record<string, unknown>>();
  const deliveries: Array<{ pending: unknown; client: unknown }> = [];
  const receivedResults: Array<{ client: unknown; result: unknown }> = [];
  const originalCalls: Array<{ endpoint: string; user: string | undefined }> = [];
  const gateway: Record<string, unknown> = {
    remoteEventClients,
    pendingRemoteEvents,
    deliveries,
    receivedResults,
    originalCalls,
    receiveRemoteEventResult(client: unknown, result: unknown) {
      receivedResults.push({ client, result });
    },
    deliverRemoteEvent(pending: unknown, client: unknown) {
      deliveries.push({ pending, client });
    },
    async dispatchRpc(endpoint: string, payload: unknown, _signal: unknown, peer: unknown) {
      originalCalls.push({ endpoint, user: currentUsername() });
      return { ok: true, value: { endpoint, payload, peer } };
    },
    openWireStream(endpoint: string) {
      return Promise.resolve({
        async *[Symbol.asyncIterator]() {
          try {
            yield { step: 1, endpoint, user: currentUsername() };
            yield { step: 2, endpoint, user: currentUsername() };
          } finally {
            originalCalls.push({
              endpoint: '__openWireStream_return__',
              user: currentUsername(),
            });
          }
        },
      });
    },
    openRemoteEvents() {
      return (async function* () {
        try {
          yield { type: 'ready', clientId: 'c1' };
          yield { type: 'frame', user: currentUsername() };
          yield { type: 'frame', user: currentUsername() };
        } finally {
          originalCalls.push({
            endpoint: '__openRemoteEvents_finally__',
            user: currentUsername(),
          });
        }
      })();
    },
    startRemoteEvent(source: { id: string; agentId?: string }) {
      pendingRemoteEvents.set(source.id, {
        id: source.id,
        frame: { type: 'waterfall', event: 'approval/request', agentId: source.agentId },
        deliveries: new Set<unknown>(),
      });
      return Promise.resolve({ ok: true });
    },
  };

  const sessionCreateCalls: unknown[] = [];
  let sessionCreateImpl: (input: Record<string, unknown>) => Promise<unknown> =
    async (input) => ({
      sessionId:
        typeof input.sessionId === 'string' && input.sessionId
          ? input.sessionId
          : `created-${sessionCreateCalls.length}`,
    });
  const sessionController = {
    async create(request: Record<string, unknown>) {
      sessionCreateCalls.push(request);
      return sessionCreateImpl(request);
    },
    async fork(request: Record<string, unknown>) {
      sessionCreateCalls.push({ fork: request });
      return { sessionId: 'forked-1' };
    },
  };
  const workspaceCreateCalls: unknown[] = [];
  const workspaceInitializeCalls: number[] = [];
  const workspaceController = {
    async create(request: { path: string }) {
      workspaceCreateCalls.push(request);
      const existing = registry.workspaces.find(
        (workspace) =>
          canonicalizeTarget(workspace.path) === canonicalizeTarget(request.path)
      );
      const workspace =
        existing ?? (await registry.create(request.path, path.basename(request.path)));
      return {
        workspace: {
          workspaceId: workspace.id,
          path: workspace.path,
          title: workspace.title,
          sessionIds: [...workspace.sessionIds],
          createdAt: workspace.createdAt,
          updatedAt: workspace.updatedAt,
        },
        created: existing === undefined,
      };
    },
    async initializeDefault() {
      workspaceInitializeCalls.push(1);
      const workspace = await registry.create(
        path.join(dir, 'default-workspace'),
        '默认工作区'
      );
      return {
        workspace: {
          workspaceId: workspace.id,
          path: workspace.path,
          title: workspace.title,
          sessionIds: [...workspace.sessionIds],
          createdAt: workspace.createdAt,
          updatedAt: workspace.updatedAt,
        },
      };
    },
  };
  const directoryPickerCalls: Array<{ method: 'list' | 'createDirectory'; path?: string; name?: string }> = [];
  const directoryPickerController = {
    async list(target?: string, _signal?: AbortSignal) {
      directoryPickerCalls.push({ method: 'list', path: target });
      if (typeof target !== 'string') {
        throw new Error('list requires a concrete path');
      }
      return directoryListingFor(target);
    },
    async createDirectory(target: string, name: string) {
      directoryPickerCalls.push({ method: 'createDirectory', path: target, name });
      const created = path.join(target, name);
      mkdirSync(created);
      return created;
    },
  };
  const renderCalls: Array<{ html: string; peer: unknown }> = [];
  const webServer = {
    renderIndex(html: string, peer: unknown) {
      renderCalls.push({ html, peer });
      return html;
    },
  };

  const parts = createInstallHarnessParts();
  parts.services.connection = connection;
  parts.services.remoteAccess = remoteAccess;
  parts.services.typertGateway = gateway;
  parts.services.sessionController = sessionController;
  parts.services.workspaceController = workspaceController;
  parts.services.directoryPickerController = directoryPickerController;
  parts.services.workspaceRegistry = registry;
  parts.services.webServer = webServer;

  const core = await installIsolation(parts.ctx, {
    store,
    sessions,
    ownershipPath,
    personalBaseDir: baseDir,
    attachmentsDir,
  });

  const cleanup = async () => {
    for (const dispose of parts.effects.splice(0).reverse()) {
      dispose();
    }
    await core.flush();
    await fs.rm(dir, { recursive: true, force: true });
  };

  return {
    dir,
    baseDir,
    attachmentsDir,
    registry,
    sessions,
    store,
    core,
    connection,
    remoteAccess,
    policyRegistrations,
    invalidations,
    gateway,
    remoteEventClients,
    pendingRemoteEvents,
    deliveries,
    receivedResults,
    originalCalls,
    sessionController,
    sessionCreateCalls,
    setSessionCreateImpl: (impl: (input: Record<string, unknown>) => Promise<unknown>) => {
      sessionCreateImpl = impl;
    },
    workspaceController,
    workspaceCreateCalls,
    workspaceInitializeCalls,
    directoryPickerController,
    directoryPickerCalls,
    webServer,
    renderCalls,
    browserPeer,
    createdPeers,
    disposedPeers,
    originalAdmit,
    parts,
    cleanup,
  };
}

test('installIsolation wires the policy, token service and restores on cleanup', async (t) => {
  const harness = await createInstallHarness();
  t.after(harness.cleanup);
  const { parts, core } = harness;

  assert.equal(harness.policyRegistrations.length, 1);
  assert.equal(harness.policyRegistrations[0]?.kind, 'inloe');
  assert.equal(parts.listeners.filter((entry) => entry.event === 'session/created').length, 1);
  const listener = parts.listeners.find((entry) => entry.event === 'session/created');
  assert.deepEqual(listener?.options, { prepend: true, global: true });
  assert.ok(parts.services.inloeGatewayTokens);
  assert.ok(parts.services.inloeIsolation);

  const deepEqual = (a: unknown, b: unknown) => assert.equal(a, b);
  deepEqual(
    (parts.services.inloeGatewayTokens as { tokenForSession(id: string): unknown }).tokenForSession('none'),
    undefined
  );
  const isoService = parts.services.inloeIsolation as {
    enabled(): boolean;
    isAdminUser(username: string): boolean;
    personalRoot(username: string): string;
    allowedRoots(username: string): string[];
    ownerByCwd(cwd: unknown): string | undefined;
    isPathAllowedForUser(username: string, target: unknown): boolean;
    knownUsers(): string[];
  };
  deepEqual(isoService.enabled(), core.enabled());
  deepEqual(isoService.isAdminUser('alice'), core.isAdminUser('alice'));
  deepEqual(isoService.personalRoot('alice'), core.personalRoot('alice'));
  assert.deepEqual(isoService.allowedRoots('alice'), core.allowedRoots('alice'));
  deepEqual(isoService.ownerByCwd('/tmp/nowhere'), core.ownerByCwd('/tmp/nowhere'));
  deepEqual(isoService.ownerByCwd('/tmp/nowhere'), isoService.ownerByCwd('/tmp/nowhere'));
  assert.deepEqual(isoService.knownUsers(), core.knownUsers());

  for (const dispose of parts.effects.splice(0).reverse()) dispose();
  // 方法已还原
  assert.equal(harness.connection.admit, harness.originalAdmit);
  assert.equal('create' in harness.sessionController, true);
  assert.equal(harness.sessionController.create, Object.getPrototypeOf(harness.sessionController) ? harness.sessionController.create : undefined);
  assert.equal(core.managementToken(), undefined);
  assert.equal(parts.services.inloeGatewayTokens, undefined);
  assert.equal(parts.services.inloeIsolation, undefined);
});

test('connection admission routes each Inloe user to their own peer', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-admit-'));
  const baseDir = path.join(dir, 'personal');
  const attachmentsDir = path.join(dir, 'attachments');
  const aliceRoot = personalWorkspaceDir('alice', baseDir);
  mkdirSync(aliceRoot, { recursive: true });
  mkdirSync(attachmentsDir, { recursive: true });
  const aliceFile = path.join(aliceRoot, 'inside.txt');
  const outsideFile = path.join(dir, 'outside.txt');
  writeFileSync(aliceFile, 'ok');
  writeFileSync(outsideFile, 'no');
  const harness = await createInstallHarness({
    dir,
    ownership: { sessions: { 's-alice': 'alice', 's-admin': 'admin' } },
  });
  t.after(harness.cleanup);
  const { connection, sessions } = harness;
  const alice = issue(sessions, { username: 'alice' });
  const admin = issue(sessions, { username: 'admin', permissions: ['admin'] });

  const admit = (request: Record<string, unknown>) =>
    (connection.admit as (req: unknown) => Record<string, unknown>).call(
      connection,
      request
    );
  const apiReq = (cookie: string | undefined, method: string, url: string) => ({
    method,
    url,
    headers: cookie ? { cookie } : {},
  });

  // 普通用户：RPC 流拿到独立 Peer
  const aliceAdmission = admit(apiReq(alice.cookie, 'POST', '/api/remote.mux'));
  assert.equal(aliceAdmission.rejection, undefined);
  const alicePeer = aliceAdmission.peer as { principal: unknown; id: string };
  assert.deepEqual(alicePeer.principal, { kind: 'inloe', username: 'alice' });
  assert.notEqual(alicePeer, harness.browserPeer);
  assert.equal(admit(apiReq(alice.cookie, 'GET', '/api/inloe/context')).peer, alicePeer);

  // 管理员同样拿到隔离 Peer，只访问自有资源
  const adminAdmission = admit(apiReq(admin.cookie, 'POST', '/api/remote.mux'));
  assert.equal(adminAdmission.rejection, undefined);
  const adminPeer = adminAdmission.peer as { principal: unknown; id: string };
  assert.deepEqual(adminPeer.principal, { kind: 'inloe', username: 'admin' });
  assert.notEqual(adminPeer, harness.browserPeer);

  // 无会话/被销毁的连接一律拒绝
  assert.equal(admit(apiReq(undefined, 'GET', '/api/inloe/context')).rejection, 401);
  connection.disposed = true;
  assert.equal(admit(apiReq(alice.cookie, 'GET', '/api/inloe/context')).rejection, 401);
  connection.disposed = false;

  // 精确 fetch 路由：自有文件放行到 owner Peer，越权直接 403
  assert.equal(
    admit(
      apiReq(alice.cookie, 'GET', `/api/file?path=${encodeURIComponent(aliceFile)}`)
    ).peer,
    harness.browserPeer
  );
  assert.equal(
    admit(
      apiReq(alice.cookie, 'GET', `/api/file?path=${encodeURIComponent(outsideFile)}`)
    ).rejection,
    403
  );
  assert.equal(
    admit(apiReq(alice.cookie, 'GET', '/api/session.export?sessionId=s-alice')).peer,
    harness.browserPeer
  );
  assert.equal(
    admit(apiReq(alice.cookie, 'GET', '/api/session.export?sessionId=s-admin')).rejection,
    403
  );
  assert.equal(
    admit(apiReq(admin.cookie, 'GET', '/api/session.export?sessionId=s-admin')).peer,
    harness.browserPeer
  );
  assert.equal(
    admit(apiReq(admin.cookie, 'GET', '/api/session.export?sessionId=s-alice')).rejection,
    403
  );
  assert.equal(
    admit(apiReq(admin.cookie, 'GET', '/api/session.export?sessionId=s-anything')).rejection,
    403
  );

  // 非 /api 路径保持原样
  const pageReq = apiReq(alice.cookie, 'GET', '/');
  assert.equal(admit(pageReq).peer, harness.browserPeer);
  assert.equal(
    admit(apiReq(alice.cookie, 'GET', '/api')).peer,
    alicePeer
  );

  // 会话登出会 dispose 用户 Peer
  sessions.deleteToken(alice.token);
  assert.equal(harness.disposedPeers.includes(alicePeer), true);
});

test('admission stays transparent when login or isolation is disabled', async (t) => {
  const harness = await createInstallHarness({ enabled: false });
  t.after(harness.cleanup);
  const alice = issue(harness.sessions, { username: 'alice' });
  const result = (harness.connection.admit as (req: unknown) => unknown).call(
    harness.connection,
    { method: 'GET', url: '/api/remote.mux', headers: { cookie: alice.cookie } }
  );
  assert.deepEqual(result, { peer: harness.browserPeer });
  assert.equal(harness.createdPeers.length, 0);
});

test('session and workspace controllers record ownership and refuse cross-user access', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-ctl-'));
  const baseDir = path.join(dir, 'personal');
  const alicePersonal = personalWorkspaceDir('alice', baseDir);
  mkdirSync(baseDir, { recursive: true });
  const registry = createRegistry([
    { id: 'ws-admin', path: path.join(dir, 'projects', 'admin'), title: 'admin', sessionIds: ['s-admin'], createdAt: '', updatedAt: '' },
    { id: 'ws-alice', path: path.join(dir, 'projects', 'alice'), title: 'alice', sessionIds: ['s-alice'], createdAt: '', updatedAt: '' },
    { id: 'ws-legacy', path: path.join(dir, 'projects', 'legacy'), title: 'legacy', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  const harness = await createInstallHarness({
    dir,
    registry,
    ownership: {
      sessions: { 's-admin': 'admin', 's-alice': 'alice', 's-bob': 'bob' },
      workspaces: { 'ws-admin': 'admin', 'ws-alice': 'alice' },
    },
  });
  t.after(harness.cleanup);
  issue(harness.sessions, { username: 'admin', permissions: ['admin'] });
  const { core, sessionController, workspaceController, ownership } = { ...harness, ownership: harness.core.ownership };
  const alice: Receiver = receiverFor('alice');

  const createAsAlice = (request: Record<string, unknown>) =>
    sessionController.create.call(alice, request) as Promise<Record<string, unknown>>;

  // 不能向别人的工作区、会话或路径创建会话
  await assert.rejects(
    createAsAlice({ workspaceId: 'ws-admin' }),
    (error: Error & { code?: string; details?: unknown }) =>
      error.code === 'remote-access/denied' &&
      isRecord(error.details) &&
      error.details.reason === 'workspace-not-allowed'
  );
  await assert.rejects(
    createAsAlice({ cwd: path.join(dir, 'projects', 'admin') }),
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-path-not-allowed'
  );
  await assert.rejects(
    createAsAlice({ workspaceId: 'ws-alice', sessionId: 's-bob' }),
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'session-not-allowed'
  );
  assert.equal(harness.sessionCreateCalls.length, 0);

  // 自有工作区
  const created = await createAsAlice({ workspaceId: 'ws-alice' });
  assert.equal(created.sessionId, 'created-1');
  assert.equal(ownership.ownerOfSession('created-1'), 'alice');
  const firstCall = harness.sessionCreateCalls[0];
  assert.equal(isRecord(firstCall) && firstCall.workspaceId, 'ws-alice');

  // 自有 cwd 或工作区内 cwd
  const createdByCwd = await createAsAlice({ cwd: path.join(alicePersonal, 'sub') });
  assert.equal(ownership.ownerOfSession(String(createdByCwd.sessionId)), 'alice');
  const createdByWs = await createAsAlice({ cwd: path.join(dir, 'projects', 'alice') });
  assert.equal(ownership.ownerOfSession(String(createdByWs.sessionId)), 'alice');

  // 未指定工作区：自动创建个人工作区
  const before = harness.sessionCreateCalls.length;
  const createdAuto = await createAsAlice({});
  const autoCall = harness.sessionCreateCalls[before];
  assert.equal(isRecord(autoCall), true);
  const autoInput = autoCall as Record<string, unknown>;
  assert.equal(typeof autoInput.workspaceId, 'string');
  const personalWorkspace = registry.get(String(autoInput.workspaceId));
  assert.ok(personalWorkspace);
  assert.equal(canonicalizeTarget(personalWorkspace.path), canonicalizeTarget(alicePersonal));
  assert.equal(ownership.ownerOfWorkspace(personalWorkspace.id), 'alice');
  assert.equal(ownership.ownerOfSession(String(createdAuto.sessionId)), 'alice');
  assert.equal(registry.calls.some((call) => canonicalizeTarget(call.path) === canonicalizeTarget(alicePersonal)), true);

  // 显式新 sessionId：成功保留归属
  const createdNamed = await createAsAlice({ workspaceId: 'ws-alice', sessionId: 's-fresh' });
  assert.equal(createdNamed.sessionId, 's-fresh');
  assert.equal(ownership.ownerOfSession('s-fresh'), 'alice');

  // 显式新 sessionId 但底层失败：回滚预登记
  harness.setSessionCreateImpl(async () => {
    throw new Error('disk full');
  });
  await assert.rejects(createAsAlice({ workspaceId: 'ws-alice', sessionId: 's-rollback' }), /disk full/);
  assert.equal(ownership.ownerOfSession('s-rollback'), undefined);

  // 底层返回了不同的 id：移除预登记并记录实际 id
  harness.setSessionCreateImpl(async () => ({ sessionId: 's-actual' }));
  const swapped = await createAsAlice({ workspaceId: 'ws-alice', sessionId: 's-pre' });
  assert.equal(swapped.sessionId, 's-actual');
  assert.equal(ownership.ownerOfSession('s-pre'), undefined);
  assert.equal(ownership.ownerOfSession('s-actual'), 'alice');

  // 非管理员不能复用已落盘但未登记归属的历史 sessionId
  core.setPersistence({
    stat: async (id: string) => (id === 's-legacy' ? { id } : undefined),
  });
  harness.setSessionCreateImpl(async (input) => ({ sessionId: input.sessionId }));
  await assert.rejects(
    createAsAlice({ workspaceId: 'ws-alice', sessionId: 's-legacy' }),
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'session-not-allowed'
  );

  // 管理员：可使用未登记工作区/会话并自动认领，但仍不能访问他人资源
  const admin = receiverFor('admin');
  await assert.rejects(
    sessionController.create.call(admin, { workspaceId: 'ws-alice' }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-not-allowed'
  );
  await assert.rejects(
    sessionController.create.call(admin, { cwd: path.join(dir, 'projects', 'alice') }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-path-not-allowed'
  );
  const adminCreated = (await sessionController.create.call(admin, {
    workspaceId: 'ws-legacy',
    sessionId: 's-unowned',
  })) as Record<string, unknown>;
  assert.equal(adminCreated.sessionId, 's-unowned');
  assert.equal(ownership.ownerOfWorkspace('ws-legacy'), 'admin');
  assert.equal(ownership.ownerOfSession('s-unowned'), 'admin');

  // 分叉：不能分叉别人的会话
  await assert.rejects(
    sessionController.fork.call(alice, { sessionId: 's-admin' }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'session-not-allowed'
  );
  const forked = (await sessionController.fork.call(alice, {
    sessionId: 's-alice',
  })) as Record<string, unknown>;
  assert.equal(forked.sessionId, 'forked-1');
  assert.equal(ownership.ownerOfSession('forked-1'), 'alice');

  // 工作区创建：越权路径拒绝，个人目录内允许
  await assert.rejects(
    workspaceController.create.call(alice, {
      path: path.join(dir, 'projects', 'admin'),
    }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-not-allowed'
  );
  await assert.rejects(
    workspaceController.create.call(alice, {
      path: path.join(dir, 'projects', 'other'),
    }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-path-not-allowed'
  );
  const createdWs = (await workspaceController.create.call(alice, {
    path: path.join(alicePersonal, 'my-project'),
  })) as { workspace: { workspaceId: string }; created: boolean };
  assert.equal(createdWs.created, true);
  assert.equal(ownership.ownerOfWorkspace(createdWs.workspace.workspaceId), 'alice');

  // 管理员可采纳未登记的历史工作区，但不能抢占他人工作区
  await assert.rejects(
    workspaceController.create.call(admin, {
      path: path.join(dir, 'projects', 'alice'),
    }) as Promise<unknown>,
    (error: Error & { details?: unknown }) =>
      isRecord(error.details) && error.details.reason === 'workspace-not-allowed'
  );
  const adopted = (await workspaceController.create.call(admin, {
    path: path.join(dir, 'projects', 'legacy'),
  })) as { workspace: { workspaceId: string } };
  assert.equal(ownership.ownerOfWorkspace(adopted.workspace.workspaceId), 'admin');

  // 初始工作区：普通用户与管理员都拿到各自的工作区视图
  const initialized = (await workspaceController.initializeDefault.call(
    alice
  )) as { workspace: Record<string, unknown> };
  assert.equal(typeof initialized.workspace.workspaceId, 'string');
  assert.equal(
    ownership.ownerOfWorkspace(String(initialized.workspace.workspaceId)),
    'alice'
  );
  assert.deepEqual(initialized.workspace.sessionIds, ['s-alice']);

  const adminInit = (await workspaceController.initializeDefault.call(admin)) as {
    workspace: { workspaceId: string; sessionIds: string[] };
  };
  assert.equal(ownership.ownerOfWorkspace(adminInit.workspace.workspaceId), 'admin');
  assert.ok(adminInit.workspace.sessionIds.includes('s-admin'));
  assert.equal(
    adminInit.workspace.sessionIds.every((id) => ownership.ownerOfSession(id) === 'admin'),
    true
  );
  assert.equal(adminInit.workspace.sessionIds.includes('s-alice'), false);
  assert.equal(core.isAdminUser('admin'), true);
});

test('directory picker browsing and creation are confined to personal root', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-picker-'));
  const baseDir = path.join(dir, 'personal');
  const alicePersonal = personalWorkspaceDir('alice', baseDir);
  const bobPersonal = personalWorkspaceDir('bob', baseDir);
  const outsideDir = path.join(dir, 'outside');
  mkdirSync(outsideDir, { recursive: true });
  mkdirSync(bobPersonal, { recursive: true });
  mkdirSync(path.join(alicePersonal, 'inside'), { recursive: true });
  mkdirSync(path.join(outsideDir, 'secret-sub'), { recursive: true });
  mkdirSync(path.join(alicePersonal, 'apparent-inside'), { recursive: true });
  symlinkSync(outsideDir, path.join(alicePersonal, 'escape'));
  symlinkSync(path.join(alicePersonal, 'apparent-inside'), path.join(alicePersonal, 'safe-link'));

  const harness = await createInstallHarness({ dir });
  t.after(harness.cleanup);
  issue(harness.sessions, { username: 'admin', permissions: ['admin'] });
  const alice = receiverFor('alice');
  const admin = receiverFor('admin');
  const picker = harness.directoryPickerController;
  const signal = new AbortController().signal;
  const denied = (reason: string) => (error: Error & { code?: string; details?: unknown }) =>
    error.code === 'remote-access/denied' &&
    isRecord(error.details) &&
    error.details.reason === reason;
  const canonicalRoot = canonicalizeTarget(alicePersonal);

  // 默认从个人目录起；面包屑不暴露宿主/上级目录；过滤指向外部的软链
  const initial = (await picker.list.call(alice, undefined, signal)) as {
    path: string;
    home: string;
    crumbs: Array<{ path: string; hidden: boolean }>;
    entries: Array<{ name: string; path: string }>;
  };
  assert.equal(initial.path, canonicalRoot);
  assert.equal(initial.home, canonicalRoot);
  assert.deepEqual(initial.crumbs.map((crumb) => crumb.path), [canonicalRoot]);
  assert.equal(initial.crumbs.every((crumb) => crumb.hidden === false), true);
  assert.deepEqual(
    initial.entries.map((entry) => entry.name),
    ['apparent-inside', 'inside', 'safe-link']
  );
  assert.equal(harness.directoryPickerCalls[0]?.path, canonicalRoot);

  // 个人目录内可继续浏览；越界、软链逃逸与相对路径被拒绝
  const nestedTarget = canonicalizeTarget(path.join(alicePersonal, 'inside'));
  const nested = (await picker.list.call(alice, path.join(alicePersonal, 'inside'), signal)) as {
    path: string;
    home: string;
    crumbs: Array<{ path: string }>;
  };
  assert.equal(nested.path, nestedTarget);
  assert.equal(nested.home, canonicalRoot);
  assert.deepEqual(nested.crumbs.map((crumb) => crumb.path), [canonicalRoot, nestedTarget]);

  const callsBeforeRejected = harness.directoryPickerCalls.length;
  for (const bad of [
    baseDir,
    outsideDir,
    bobPersonal,
    path.join(alicePersonal, 'escape'),
    path.join(alicePersonal, '..', safeUserDirName('bob')),
    'relative/path',
    '',
  ]) {
    await assert.rejects(picker.list.call(alice, bad, signal), denied('directory-path-not-allowed'), bad);
  }
  assert.equal(harness.directoryPickerCalls.length, callsBeforeRejected);

  // createDirectory：个人根内合法，非法名称/越界/软链逃逸被拒
  const created = (await picker.createDirectory.call(
    alice,
    path.join(alicePersonal, 'inside'),
    'projects'
  )) as string;
  assert.equal(created, path.join(nestedTarget, 'projects'));
  assert.equal(statSync(created).isDirectory(), true);

  const callsBeforeBadCreate = harness.directoryPickerCalls.length;
  for (const name of ['', ' ', '.', '..', 'a/b', 'a\\b']) {
    await assert.rejects(
      picker.createDirectory.call(alice, alicePersonal, name),
      denied('directory-name-not-allowed'),
      name
    );
  }
  for (const badPath of [
    outsideDir,
    bobPersonal,
    path.join(alicePersonal, 'escape'),
    path.join(alicePersonal, '..', safeUserDirName('bob')),
    'relative/path',
  ]) {
    await assert.rejects(
      picker.createDirectory.call(alice, badPath, 'x'),
      denied('directory-path-not-allowed'),
      badPath
    );
  }
  assert.equal(harness.directoryPickerCalls.length, callsBeforeBadCreate);

  // 管理员同样只能浏览/创建个人根内目录
  const adminRoot = canonicalizeTarget(personalWorkspaceDir('admin', baseDir));
  const adminList = (await picker.list.call(admin, undefined, signal)) as {
    path: string;
    home: string;
  };
  assert.equal(adminList.path, adminRoot);
  assert.equal(adminList.home, adminRoot);
  await assert.rejects(
    picker.list.call(admin, outsideDir, signal),
    denied('directory-path-not-allowed')
  );
  await assert.rejects(
    picker.createDirectory.call(admin, outsideDir, 'admin-made'),
    denied('directory-path-not-allowed')
  );
  const adminCreated = (await picker.createDirectory.call(admin, adminRoot, 'admin-made')) as string;
  assert.equal(adminCreated, path.join(adminRoot, 'admin-made'));
  assert.equal(statSync(adminCreated).isDirectory(), true);
});

test('initializeDefault returns only the owner sessions in the workspace view', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-init-'));
  const baseDir = path.join(dir, 'personal');
  const alicePersonal = personalWorkspaceDir('alice', baseDir);
  mkdirSync(baseDir, { recursive: true });
  const registry = createRegistry([
    { id: 'ws-alice', path: alicePersonal, title: 'alice', sessionIds: ['s-a1', 's-admin1', 's-b1'], createdAt: 'c', updatedAt: 'u' },
  ]);
  const harness = await createInstallHarness({
    dir,
    registry,
    ownership: {
      sessions: { 's-a1': 'alice', 's-admin1': 'admin', 's-b1': 'bob' },
      workspaces: { 'ws-alice': 'alice' },
    },
  });
  t.after(harness.cleanup);
  const alice = receiverFor('alice');
  const result = (await harness.workspaceController.initializeDefault.call(
    alice
  )) as { workspace: Record<string, unknown> };
  assert.deepEqual(result.workspace, {
    workspaceId: 'ws-alice',
    path: alicePersonal,
    title: 'alice',
    sessionIds: ['s-a1'],
    createdAt: 'c',
    updatedAt: 'u',
  });
  assert.equal(harness.workspaceInitializeCalls.length, 0);
});

test('personal workspace creation retries on path conflict', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-conflict-'));
  const baseDir = path.join(dir, 'personal');
  const alicePersonal = personalWorkspaceDir('alice', baseDir);
  mkdirSync(baseDir, { recursive: true });
  const registry = createRegistry([
    { id: 'ws-foreign', path: alicePersonal, title: 'foreign', sessionIds: [], createdAt: '', updatedAt: '' },
  ]);
  const harness = await createInstallHarness({
    dir,
    registry,
    ownership: { workspaces: { 'ws-foreign': 'bob' } },
  });
  t.after(harness.cleanup);
  const workspace = await harness.core.ensurePersonalWorkspace('alice');
  assert.notEqual(workspace.id, 'ws-foreign');
  assert.equal(harness.core.ownership.ownerOfWorkspace(workspace.id), 'alice');
  assert.equal(
    canonicalizeTarget(workspace.path) === canonicalizeTarget(alicePersonal),
    false
  );
});

test('gateway patches carry the Inloe principal across streams and events', async (t) => {
  const harness = await createInstallHarness({
    ownership: {
      sessions: { 's-alice': 'alice', 's-admin': 'admin', 's-unowned': 'alice' },
      workspaces: {},
    },
  });
  t.after(harness.cleanup);
  const { core, gateway, sessions, remoteEventClients, pendingRemoteEvents, deliveries, receivedResults, originalCalls } = harness;
  const alice = issue(sessions, { username: 'alice' });
  const admin = issue(sessions, { username: 'admin', permissions: ['admin'] });
  void alice;
  void admin;
  const alicePeer = core.getUserPeer('alice') as Record<string, unknown>;
  const bobPeer = {
    id: 'peer-bob',
    principal: { kind: 'inloe', username: 'bob' },
    interactions: 'answer',
    signal: new AbortController().signal,
  };
  const silentPeer = {
    id: 'peer-silent',
    principal: { kind: 'inloe', username: 'alice' },
    interactions: 'none',
    signal: new AbortController().signal,
  };
  const abortedController = new AbortController();
  abortedController.abort();
  const disposedPeer = {
    id: 'peer-dead',
    principal: { kind: 'inloe', username: 'alice' },
    interactions: 'answer',
    signal: abortedController.signal,
  };
  const ownerPeer = { id: 'peer-owner', principal: { kind: 'owner' } };
  const signal = new AbortController().signal;

  // dispatchRpc 在用户上下文中执行
  const rpcResult = await (gateway.dispatchRpc as (...args: unknown[]) => Promise<unknown>).call(
    gateway,
    'session/list',
    {},
    signal,
    alicePeer
  );
  assert.deepEqual(rpcResult, {
    ok: true,
    value: { endpoint: 'session/list', payload: {}, peer: alicePeer },
  });
  assert.equal(originalCalls[0]?.user, 'alice');
  assert.equal(originalCalls[0]?.endpoint, 'session/list');

  // owner Peer 不进入隔离上下文
  await (gateway.dispatchRpc as (...args: unknown[]) => Promise<unknown>).call(
    gateway,
    'session/list',
    {},
    signal,
    ownerPeer
  );
  assert.equal(originalCalls[1]?.user, undefined);

  // $events/result：归属、协议与错误信封
  const aliceClient = {
    peer: alicePeer,
    deliveries: new Map<string, unknown>(),
    signal: new AbortController().signal,
  };
  remoteEventClients.set('c1', aliceClient);
  const dispatchResult = (payload: unknown, peer: unknown) =>
    (gateway.dispatchRpc as (...args: unknown[]) => Promise<unknown>).call(
      gateway,
      '$events/result',
      payload,
      signal,
      peer
    );

  const ok = await dispatchResult(
    {
      args: {
        clientId: 'c1',
        eventId: 'e1',
        outcome: { kind: 'result', value: { approval: 'yes' } },
      },
    },
    alicePeer
  );
  assert.deepEqual(ok, { ok: true, value: undefined });
  assert.equal(receivedResults.length, 1);
  assert.equal(receivedResults[0]?.client, aliceClient);

  assert.deepEqual(
    await dispatchResult(
      { args: { clientId: 'c1', eventId: 'e1', outcome: { kind: 'next' } } },
      bobPeer
    ),
    {
      ok: false,
      error: {
        code: 'gateway/interactions-forbidden',
        message: 'typert gateway: $events/result: Remote event result belongs to another Peer',
        details: { endpoint: '$events/result' },
      },
    }
  );
  assert.deepEqual(
    await dispatchResult(
      { args: { clientId: 'c1', eventId: 'e1', outcome: { kind: 'next' } } },
      silentPeer
    ),
    {
      ok: false,
      error: {
        code: 'gateway/interactions-forbidden',
        message: 'typert gateway: $events/result: forwarded Remote events require interactions=answer',
        details: { endpoint: '$events/result' },
      },
    }
  );
  assert.deepEqual(
    await dispatchResult(
      { args: { clientId: 'c1', eventId: 'e1', outcome: { kind: 'next' } } },
      disposedPeer
    ),
    {
      ok: false,
      error: {
        code: 'gateway/peer-disposed',
        message: 'typert gateway: $events/result: the calling Peer has been disposed',
        details: { endpoint: '$events/result' },
      },
    }
  );
  assert.deepEqual(
    await dispatchResult(
      { args: { clientId: 'missing', eventId: 'e1', outcome: { kind: 'next' } } },
      alicePeer
    ),
    {
      ok: false,
      error: {
        code: 'gateway/internal',
        message: 'typert gateway: Remote event result identifies no active event stream',
        details: {},
      },
    }
  );
  assert.deepEqual(await dispatchResult({}, alicePeer), {
    ok: false,
    error: {
      code: 'gateway/internal',
      message:
        'typert gateway: Remote event result requires exactly one plain-object args field',
      details: {},
    },
  });
  assert.deepEqual(await dispatchResult({ args: {} }, alicePeer), {
    ok: false,
    error: {
      code: 'gateway/internal',
      message: 'api gateway: invalid Remote event result',
      details: {},
    },
  });

  // deliverRemoteEvent：waterfall 事件仅投给拥有该 agent 的用户
  deliveries.length = 0;
  const alicePending = {
    id: 'evt-a',
    frame: { type: 'waterfall', event: 'approval/request', agentId: 's-alice' },
    deliveries: new Set<unknown>(),
  };
  const adminPending = {
    id: 'evt-admin',
    frame: { type: 'waterfall', event: 'approval/request', agentId: 's-admin' },
    deliveries: new Set<unknown>(),
  };
  (gateway.deliverRemoteEvent as (pending: unknown, client: unknown) => void).call(
    gateway,
    alicePending,
    aliceClient
  );
  (gateway.deliverRemoteEvent as (pending: unknown, client: unknown) => void).call(
    gateway,
    adminPending,
    aliceClient
  );
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0]?.pending, alicePending);
  assert.equal(deliveries[0]?.client, aliceClient);

  // openRemoteEvents：ready 后补投自有挂起事件；迭代期间保持用户上下文
  deliveries.length = 0;
  remoteEventClients.clear();
  remoteEventClients.set('c1', aliceClient);
  pendingRemoteEvents.clear();
  const alicePending2 = {
    id: 'evt-p',
    frame: { type: 'waterfall', event: 'approval/request', agentId: 's-alice' },
    deliveries: new Set<unknown>(),
  };
  const adminPending2 = {
    id: 'evt-p-admin',
    frame: { type: 'waterfall', event: 'approval/request', agentId: 's-admin' },
    deliveries: new Set<unknown>(),
  };
  pendingRemoteEvents.set('evt-p', alicePending2);
  pendingRemoteEvents.set('evt-p-admin', adminPending2);
  const stream = (gateway.openRemoteEvents as (...args: unknown[]) => AsyncIterable<unknown>).call(
    gateway,
    {},
    signal,
    alicePeer
  );
  const frames: unknown[] = [];
  for await (const frame of stream) {
    frames.push(frame);
  }
  assert.deepEqual(frames, [
    { type: 'ready', clientId: 'c1' },
    { type: 'frame', user: 'alice' },
    { type: 'frame', user: 'alice' },
  ]);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0]?.pending, alicePending2);
  assert.equal(
    originalCalls.some(
      (call) => call.endpoint === '__openRemoteEvents_finally__' && call.user === 'alice'
    ),
    true
  );

  // 提前中断：源迭代器的 finally 仍在用户上下文中执行
  const partial = (gateway.openRemoteEvents as (...args: unknown[]) => AsyncIterable<unknown>).call(
    gateway,
    {},
    signal,
    alicePeer
  );
  const iterator = partial[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.deepEqual(first.value, { type: 'ready', clientId: 'c1' });
  await iterator.return?.();
  const finallyCount = originalCalls.filter(
    (call) => call.endpoint === '__openRemoteEvents_finally__'
  ).length;
  assert.equal(finallyCount, 2);
  assert.equal(
    originalCalls[originalCalls.length - 1]?.user,
    'alice'
  );

  // startRemoteEvent：新挂起事件立即补投给在线的自有用户
  deliveries.length = 0;
  remoteEventClients.clear();
  remoteEventClients.set('c-alice', aliceClient);
  await (gateway.startRemoteEvent as (source: unknown) => Promise<unknown>).call(
    gateway,
    { id: 'evt-new', agentId: 's-alice' }
  );
  assert.equal(deliveries.length, 1);
  assert.equal((deliveries[0]?.pending as { id?: string })?.id, 'evt-new');
  deliveries.length = 0;
  await (gateway.startRemoteEvent as (source: unknown) => Promise<unknown>).call(
    gateway,
    { id: 'evt-new-admin', agentId: 's-admin' }
  );
  assert.equal(deliveries.length, 0);

  // openWireStream：包装后的迭代器每一步仍在用户上下文中
  const wire = await (gateway.openWireStream as (...args: unknown[]) => Promise<AsyncIterable<unknown>>).call(
    gateway,
    'session/follow',
    {},
    undefined,
    alicePeer,
    signal,
    new AbortController()
  );
  const wireIterator = wire[Symbol.asyncIterator]();
  const wireFirst = await wireIterator.next();
  assert.deepEqual(wireFirst.value, { step: 1, endpoint: 'session/follow', user: 'alice' });
  await wireIterator.return?.();
  assert.equal(
    originalCalls.some(
      (call) => call.endpoint === '__openWireStream_return__' && call.user === 'alice'
    ),
    true
  );
});

test('renderIndex renders with the requesting user peer and created sessions are recorded', async (t) => {
  const harness = await createInstallHarness();
  t.after(harness.cleanup);
  const { webServer, renderCalls, browserPeer, core, parts, emit } = {
    ...harness,
    emit: harness.parts.emit,
  };
  issue(harness.sessions, { username: 'alice' });

  runAsUser('alice', () => {
    webServer.renderIndex('<html/>', browserPeer);
  });
  assert.equal(
    principalUsername((renderCalls[0]?.peer as { principal?: unknown })?.principal),
    'alice'
  );
  runAsUser('bob', () => {
    webServer.renderIndex('<html/>', browserPeer);
  });
  assert.equal(
    principalUsername((renderCalls[1]?.peer as { principal?: unknown })?.principal),
    'bob'
  );
  assert.notEqual(renderCalls[0]?.peer, renderCalls[1]?.peer);
  webServer.renderIndex('<html/>', browserPeer);
  assert.equal(renderCalls[2]?.peer, browserPeer);

  // session/created 监听记录子会话与 cwd 归属
  emit('session/created', {
    id: 's-parent',
    header: { cwd: path.join(harness.baseDir, safeUserDirName('alice'), 'x') },
  });
  assert.equal(core.ownership.ownerOfSession('s-parent'), 'alice');
  emit('session/created', {
    id: 's-child',
    header: { parentSession: 's-parent', cwd: '/tmp' },
  });
  assert.equal(core.ownership.ownerOfSession('s-child'), 'alice');
  assert.ok(parts.listeners.length >= 1);

  // 关闭隔离后首页渲染保持传入的 Peer
  harness.store.current.login.enabled = false;
  runAsUser('alice', () => {
    webServer.renderIndex('<html/>', browserPeer);
  });
  assert.equal(renderCalls[3]?.peer, browserPeer);
});
