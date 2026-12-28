import React from 'react';

import {
  fetchAppLogs,
  fetchApps,
  runAppAction,
  type InloeAppActionInput,
  type InloeAppSummary,
} from '../api';
import { AgentsPanel } from './AgentsPanel';
import { InloeMark } from './Brand';

const STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  DEPLOYING: '部署中',
  RUNNING: '运行中',
  DEPLOYED: '已部署',
  STOPPED: '已停止',
  FAILED: '失败',
  MISSING: '未部署',
};

const ACTION_NOTICES: Record<InloeAppActionInput['action'], string> = {
  deploy: '部署完成，应用正在运行。',
  rollback: '版本回滚完成。',
  access: '访问权限已更新并同步到运行中的应用。',
  stop: '应用已停止，访问地址暂不可用。',
  restart: '应用已启动。',
  delete: '应用与容器资源已删除。',
};

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function appLiveStatus(app: InloeAppSummary): string {
  return app.liveStatus || app.status;
}

export function AppWorkshopPanel({
  initialView = 'chat',
}: {
  initialView?: 'chat' | 'apps';
}) {
  const [view, setView] = React.useState<'chat' | 'apps'>(initialView);
  const [apps, setApps] = React.useState<InloeAppSummary[]>([]);
  const [appsLoading, setAppsLoading] = React.useState(false);
  const [appsError, setAppsError] = React.useState('');
  const [keyword, setKeyword] = React.useState('');
  const [mineOnly, setMineOnly] = React.useState(false);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const [notice, setNotice] = React.useState('');
  const [actionError, setActionError] = React.useState('');
  const [actionBusy, setActionBusy] = React.useState('');
  const [expanded, setExpanded] = React.useState<{
    id: number;
    kind: 'access' | 'logs';
  } | null>(null);
  const [accessMode, setAccessMode] = React.useState<'PUBLIC' | 'AUTH'>(
    'PUBLIC'
  );
  const [accessRoles, setAccessRoles] = React.useState('');
  const [accessUsers, setAccessUsers] = React.useState('');
  const [logs, setLogs] = React.useState<string[]>([]);
  const [logsLoading, setLogsLoading] = React.useState(false);
  const [prefill, setPrefill] = React.useState<{
    text: string;
    token: number;
  }>();
  const prefillToken = React.useRef(0);

  React.useEffect(() => {
    if (view !== 'apps') return;
    let cancelled = false;
    setAppsLoading(true);
    setAppsError('');
    const timer = window.setTimeout(() => {
      fetchApps(keyword, mineOnly)
        .then((result) => {
          if (cancelled) return;
          setApps(Array.isArray(result.items) ? result.items : []);
        })
        .catch((reason: unknown) => {
          if (!cancelled) setAppsError(errorText(reason));
        })
        .finally(() => {
          if (!cancelled) setAppsLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [view, keyword, mineOnly, refreshTick]);

  const refreshApps = React.useCallback(() => {
    setRefreshTick((value) => value + 1);
  }, []);

  const handleTaskTerminal = React.useCallback(() => {
    setNotice('任务已完成，应用列表已刷新；切到「我的应用」可打开应用或继续修改。');
    refreshApps();
  }, [refreshApps]);

  const switchToChat = (text?: string) => {
    if (text !== undefined) {
      prefillToken.current += 1;
      setPrefill({ text, token: prefillToken.current });
    }
    setActionError('');
    setView('chat');
  };

  const modifyApp = (app: InloeAppSummary) => {
    switchToChat(
      `[当前应用 appId=${app.id}, slug=${app.slug}] 请在现有应用基础上修改：`
    );
  };

  const openApp = (app: InloeAppSummary) => {
    const target = app.openUrl || app.url;
    if (!target) {
      setActionError('应用缺少访问地址，请确认部署状态');
      return;
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const copyAppLink = async (app: InloeAppSummary) => {
    const target = app.openUrl || app.url;
    if (!target) {
      setActionError('应用缺少访问地址，请确认部署状态');
      return;
    }
    setActionError('');
    try {
      await navigator.clipboard.writeText(target);
      setNotice(`应用链接已复制：${target}`);
    } catch {
      setNotice(`应用链接：${target}`);
    }
  };

  const runAction = async (
    app: InloeAppSummary,
    input: Omit<InloeAppActionInput, 'appId'>,
    confirmText?: string
  ): Promise<boolean> => {
    if (confirmText && !window.confirm(confirmText)) return false;
    const key = `${app.id}:${input.action}`;
    setActionBusy(key);
    setActionError('');
    setNotice('');
    try {
      await runAppAction({ appId: app.id, ...input });
      setNotice(ACTION_NOTICES[input.action] ?? '操作完成');
      if (input.action === 'delete') setExpanded(null);
      refreshApps();
      return true;
    } catch (reason) {
      setActionError(errorText(reason));
      return false;
    } finally {
      setActionBusy('');
    }
  };

  const toggleAccess = (app: InloeAppSummary) => {
    setActionError('');
    if (expanded?.id === app.id && expanded.kind === 'access') {
      setExpanded(null);
      return;
    }
    setAccessMode(app.accessMode === 'AUTH' ? 'AUTH' : 'PUBLIC');
    setAccessRoles((app.accessRoles ?? []).join(', '));
    setAccessUsers((app.accessUsers ?? []).join(', '));
    setExpanded({ id: app.id, kind: 'access' });
  };

  const saveAccess = async (app: InloeAppSummary) => {
    const ok = await runAction(app, {
      action: 'access',
      accessMode,
      roles: splitList(accessRoles),
      users: splitList(accessUsers),
    });
    if (ok) setExpanded(null);
  };

  const toggleLogs = async (app: InloeAppSummary) => {
    setActionError('');
    if (expanded?.id === app.id && expanded.kind === 'logs') {
      setExpanded(null);
      return;
    }
    setExpanded({ id: app.id, kind: 'logs' });
    setLogs([]);
    setLogsLoading(true);
    try {
      const result = await fetchAppLogs(app.id, 200);
      setLogs((result.items ?? []).map((item) => item.line));
    } catch (reason) {
      setActionError(errorText(reason));
    } finally {
      setLogsLoading(false);
    }
  };

  const tabs = (
    <>
      <div className="inloe-app-tabs">
        <button
          type="button"
          className={view === 'chat' ? 'active' : ''}
          onClick={() => switchToChat()}
        >
          对话创建
        </button>
        <button
          type="button"
          className={view === 'apps' ? 'active' : ''}
          onClick={() => {
            setActionError('');
            setView('apps');
          }}
        >
          我的应用
        </button>
        {view === 'apps' ? (
          <button
            type="button"
            className="inloe-app-refresh"
            onClick={refreshApps}
            disabled={appsLoading}
          >
            {appsLoading ? '刷新中…' : '刷新应用'}
          </button>
        ) : null}
      </div>
      {notice ? <div className="inloe-agents-notice">{notice}</div> : null}
    </>
  );

  if (view === 'chat') {
    return (
      <AgentsPanel
        onlyProfile="inloe-app-builder"
        initialProfile="inloe-app-builder"
        title="应用工坊"
        subtitle="告诉应用工坊工程师你想做什么应用；部署、开放访问等高风险操作会在这里弹出审批，完成后可在「我的应用」打开或继续修改。"
        prefill={prefill}
        onTaskTerminal={handleTaskTerminal}
        headerExtra={tabs}
      />
    );
  }

  return (
    <section className="inloe-panel">
      <div className="inloe-panel-inner inloe-agents-inner">
        <div className="inloe-panel-heading">
          <InloeMark size={30} />
          <div>
            <h1>我的应用</h1>
            <p>
              查看已部署应用，打开访问、切换权限，或回到应用工坊继续修改生成新版本。
            </p>
          </div>
        </div>
        {tabs}
        <div className="inloe-app-toolbar">
          <input
            className="inloe-app-search"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索应用名称、slug 或说明"
            aria-label="搜索应用"
          />
          <label className="inloe-agents-check">
            <input
              type="checkbox"
              checked={mineOnly}
              onChange={(event) => setMineOnly(event.target.checked)}
            />
            <span>只看我创建的</span>
          </label>
          <button
            type="button"
            className="inloe-app-new"
            onClick={() => switchToChat('')}
          >
            + 新建应用
          </button>
        </div>
        {actionError ? (
          <div className="inloe-agents-error">{actionError}</div>
        ) : null}
        {appsError ? <div className="inloe-agents-error">{appsError}</div> : null}
        {appsLoading && apps.length === 0 ? (
          <p className="inloe-agents-note">正在加载应用…</p>
        ) : null}
        {!appsLoading && !appsError && apps.length === 0 ? (
          <div className="inloe-agents-empty">
            还没有应用。切到「对话创建」，告诉应用工坊工程师你想做什么。
          </div>
        ) : null}
        <div className="inloe-app-list">
          {apps.map((app) => {
            const live = appLiveStatus(app);
            const running = live === 'RUNNING' || live === 'DEPLOYED';
            const canOpen = app.deployedVersion != null && live === 'RUNNING';
            const busy = actionBusy.startsWith(`${app.id}:`);
            const accessBusy = actionBusy === `${app.id}:access`;
            const currentVersion = app.currentVersion ?? 0;
            return (
              <article className="inloe-app-card" key={app.id}>
                <div className="inloe-app-head">
                  <div>
                    <h3>{app.name}</h3>
                    <span className="inloe-agents-mono">
                      {app.slug} · #{app.id}
                    </span>
                  </div>
                  <div className="inloe-app-badges">
                    <span
                      className={`inloe-agents-state ${running ? 'ok' : live === 'STOPPED' ? 'muted' : 'active'}`}
                    >
                      {STATUS_LABELS[live] ?? live}
                    </span>
                    <span className="inloe-agents-badge">
                      {app.accessMode === 'PUBLIC' ? '免登录公开' : '授权登录'}
                    </span>
                  </div>
                </div>
                <p className="inloe-agents-desc">
                  {app.description || '暂无应用说明'}
                </p>
                <div className="inloe-app-meta">
                  <span>当前版本 v{currentVersion}</span>
                  <span>
                    已部署{' '}
                    {app.deployedVersion != null
                      ? `v${app.deployedVersion}`
                      : '—'}
                  </span>
                  {app.accessMode === 'AUTH' ? (
                    <span>
                      角色：
                      {app.accessRoles?.length
                        ? app.accessRoles.join('、')
                        : '所有登录用户'}
                      ；用户：
                      {app.accessUsers?.length
                        ? `${app.accessUsers.length} 人名单`
                        : '不限'}
                    </span>
                  ) : null}
                </div>
                {app.lastError ? (
                  <div className="inloe-agents-error">{app.lastError}</div>
                ) : null}
                <div className="inloe-app-actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={!canOpen || busy}
                    onClick={() => openApp(app)}
                    title={app.openUrl || app.url}
                  >
                    打开应用
                  </button>
                  {app.deployedVersion != null && live === 'RUNNING' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void copyAppLink(app)}
                    >
                      复制链接
                    </button>
                  ) : null}
                  <button type="button" disabled={busy} onClick={() => modifyApp(app)}>
                    继续修改
                  </button>
                  {app.canManage && currentVersion > 0 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          app,
                          { action: 'deploy', version: currentVersion },
                          `确认部署「${app.name}」当前版本 v${currentVersion}？`
                        )
                      }
                    >
                      部署当前版本
                    </button>
                  ) : null}
                  {app.canManage ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => toggleAccess(app)}
                    >
                      访问权限
                    </button>
                  ) : null}
                  {app.canManage && app.deployedVersion != null && live === 'RUNNING' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          app,
                          { action: 'stop' },
                          `确认停止「${app.name}」？停止后访问暂不可用。`
                        )
                      }
                    >
                      停止
                    </button>
                  ) : null}
                  {app.canManage && app.deployedVersion != null && live === 'STOPPED' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction(app, { action: 'restart' })}
                    >
                      启动
                    </button>
                  ) : null}
                  {app.deployedVersion != null ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleLogs(app)}
                    >
                      日志
                    </button>
                  ) : null}
                  {app.canManage ? (
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          app,
                          { action: 'delete' },
                          `确认删除「${app.name}」？应用容器与所有版本记录都会被移除，操作不可恢复。`
                        )
                      }
                    >
                      删除
                    </button>
                  ) : null}
                  {!app.canManage ? (
                    <span className="inloe-agents-note">
                      只有创建人或管理员可以管理
                    </span>
                  ) : null}
                </div>
                {expanded?.id === app.id && expanded.kind === 'access' ? (
                  <div className="inloe-app-form">
                    <label>
                      访问方式
                      <select
                        value={accessMode}
                        onChange={(event) =>
                          setAccessMode(
                            event.target.value === 'AUTH' ? 'AUTH' : 'PUBLIC'
                          )
                        }
                      >
                        <option value="PUBLIC">免登录公开访问</option>
                        <option value="AUTH">授权登录访问</option>
                      </select>
                    </label>
                    {accessMode === 'AUTH' ? (
                      <>
                        <label>
                          允许角色（逗号分隔，留空表示不限角色）
                          <input
                            value={accessRoles}
                            onChange={(event) =>
                              setAccessRoles(event.target.value)
                            }
                            placeholder="例如 ADMIN, SUBMITTER"
                          />
                        </label>
                        <label>
                          允许用户 ID（逗号分隔，留空表示不限用户）
                          <input
                            value={accessUsers}
                            onChange={(event) =>
                              setAccessUsers(event.target.value)
                            }
                            placeholder="例如 usr_xxx"
                          />
                        </label>
                        <small>
                          授权访问会校验平台登录会话；角色与用户同时填写时需同时满足，留空则不限。
                        </small>
                      </>
                    ) : (
                      <small>
                        任何人拿到链接都可以访问，不校验登录；网关按 IP 限流，并默认禁止访问平台内部接口。
                      </small>
                    )}
                    <div className="inloe-app-actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() => void saveAccess(app)}
                      >
                        {accessBusy ? '保存中…' : '保存权限'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpanded(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : null}
                {expanded?.id === app.id && expanded.kind === 'logs' ? (
                  <div className="inloe-app-logs">
                    <pre>
                      {logsLoading
                        ? '正在加载日志…'
                        : logs.length
                          ? logs.join('\n')
                          : '暂无应用日志'}
                    </pre>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
