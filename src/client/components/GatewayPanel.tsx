import React from 'react';

import {
  fetchGatewayOpsStatus,
  updateSkill,
  type GatewayOpsStatus,
} from '../api';

function dotClass(ok: boolean | null): string {
  if (ok === null) return 'inloe-ops-dot';
  return ok ? 'inloe-ops-dot ok' : 'inloe-ops-dot bad';
}

export function GatewayOpsPanel() {
  const [status, setStatus] = React.useState<GatewayOpsStatus | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  const [note, setNote] = React.useState('');

  const load = React.useCallback(() => {
    setError('');
    fetchGatewayOpsStatus()
      .then(setStatus)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      );
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const run = async (action: 'enable' | 'disable' | 'sync') => {
    setBusy(action);
    setError('');
    setNote('');
    try {
      const result = await updateSkill(action);
      setStatus((current) =>
        current ? { ...current, skill: result.skill } : current
      );
      setNote(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return (
      <div className="inloe-ops">{error || '正在加载网关与工具状态…'}</div>
    );
  }

  const { plugin, skill, health, sessionFile } = status;
  const pluginState = plugin.installed
    ? `已安装 v${plugin.version ?? '?'}`
    : '未安装';
  const sessionText = !sessionFile.exists
    ? '无落盘会话'
    : `${sessionFile.name ?? sessionFile.username ?? '已登录'}（${
        sessionFile.expired ? '已过期' : '有效'
      }${sessionFile.expiresAt ? '，至 ' + new Date(sessionFile.expiresAt * 1000).toLocaleString() : ''}）`;

  return (
    <div className="inloe-ops">
      <div className="inloe-ops-row">
        <span className="inloe-ops-label">dsh-zc-gateway</span>
        <span className="inloe-ops-main">
          <span className={dotClass(plugin.installed ? true : null)} />
          <span>{pluginState}</span>
          {plugin.config?.url ? (
            <span className="inloe-ops-mono">{plugin.config.url}</span>
          ) : null}
        </span>
      </div>

      <div className="inloe-ops-row">
        <span className="inloe-ops-label">网关连通性</span>
        <span className="inloe-ops-main">
          <span className={dotClass(health.ok)} />
          <span>{health.ok ? '正常' : '不可达'}</span>
          <span className="inloe-ops-mono">
            {health.latencyMs !== undefined ? `${health.latencyMs}ms` : ''}
            {health.status ? ` · HTTP ${health.status}` : ''}
          </span>
          {health.error ? (
            <span className="inloe-message error">{health.error}</span>
          ) : null}
        </span>
      </div>

      <div className="inloe-ops-row">
        <span className="inloe-ops-label">网关会话</span>
        <span className="inloe-ops-main">
          <span
            className={dotClass(
              sessionFile.exists && !sessionFile.expired ? true : null
            )}
          />
          <span>{sessionText}</span>
        </span>
      </div>

      <div className="inloe-ops-row">
        <span className="inloe-ops-label">招采技能</span>
        <span className="inloe-ops-main">
          <span className={dotClass(skill.enabled ? true : false)} />
          <span>
            {skill.enabled ? '已启用' : '已停用'}
            {skill.linked ? '（符号链接安装）' : ''}
            {skill.broken ? '（链接目标缺失）' : ''}
          </span>
        </span>
        <span className="inloe-ops-actions">
          {skill.enabled ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run('disable')}
            >
              {busy === 'disable' ? '处理中…' : '停用'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run('enable')}
            >
              {busy === 'enable' ? '处理中…' : '启用'}
            </button>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => run('sync')}
          >
            {busy === 'sync' ? '同步中…' : '重新同步'}
          </button>
          <button type="button" disabled={busy !== null} onClick={load}>
            刷新
          </button>
        </span>
      </div>

      {note ? <div className="inloe-ops-note">{note}</div> : null}
      {error ? <div className="inloe-ops-note error">{error}</div> : null}
    </div>
  );
}
