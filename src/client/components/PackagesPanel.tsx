import React from 'react';

import {
  fetchPackages,
  installPackage,
  refreshPackages,
  removePackage,
  togglePackage,
  type PackageActionResult,
  type PackageKind,
  type PackageView,
} from '../api';

function statusDot(pkg: PackageView): string {
  if (!pkg.installed) return 'inloe-ops-dot';
  return pkg.enabled ? 'inloe-ops-dot ok' : 'inloe-ops-dot bad';
}

function statusText(pkg: PackageView): string {
  if (!pkg.installed) return '未安装';
  const version = pkg.version ? ` v${pkg.version}` : '';
  return pkg.enabled ? `已启用${version}` : `已停用${version}`;
}

export function PackagesPanel() {
  const [packages, setPackages] = React.useState<PackageView[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  const [note, setNote] = React.useState('');

  const load = React.useCallback(() => {
    setError('');
    return fetchPackages()
      .then((result) => setPackages(result.packages))
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      );
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const run = async (
    key: string,
    fn: () => Promise<PackageActionResult>
  ): Promise<void> => {
    setBusy(key);
    setError('');
    setNote('');
    try {
      const result = await fn();
      setNote(result.message);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const syncCatalog = async (): Promise<void> => {
    setBusy('refresh');
    setError('');
    setNote('');
    try {
      const result = await refreshPackages();
      setPackages(result.packages);
      setNote('已同步网关扩展目录');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const renderRow = (pkg: PackageView) => {
    const key = `${pkg.kind}:${pkg.name}`;
    const locked = pkg.managed;
    const lockTitle = locked ? '受管扩展由服务端锁定，不可修改' : undefined;
    const disabled = busy !== null;
    return (
      <div className="inloe-ops-row" key={key}>
        <span className="inloe-ops-label inloe-pkg-name" title={pkg.name}>
          {pkg.name}
        </span>
        <span className="inloe-ops-main">
          <span className={statusDot(pkg)} />
          <span>{statusText(pkg)}</span>
          {pkg.managed ? (
            <span className="inloe-pkg-badge managed">受管·锁定</span>
          ) : null}
          {!pkg.inCatalog ? (
            <span className="inloe-pkg-badge">本地</span>
          ) : null}
          {pkg.updateAvailable ? (
            <span className="inloe-pkg-badge update">
              可更新 v{pkg.catalogVersion}
            </span>
          ) : null}
          {pkg.description ? (
            <span className="inloe-pkg-desc">{pkg.description}</span>
          ) : null}
        </span>
        <span className="inloe-ops-actions">
          {!pkg.installed && pkg.inCatalog ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void run(`${key}:install`, () =>
                  installPackage(pkg.kind, pkg.name)
                )
              }
            >
              {busy === `${key}:install` ? '安装中…' : '安装'}
            </button>
          ) : null}
          {pkg.installed && pkg.updateAvailable && pkg.inCatalog ? (
            <button
              type="button"
              disabled={disabled || locked}
              title={lockTitle}
              onClick={() =>
                void run(`${key}:install`, () =>
                  installPackage(pkg.kind, pkg.name)
                )
              }
            >
              {busy === `${key}:install` ? '更新中…' : '更新'}
            </button>
          ) : null}
          {pkg.installed ? (
            <button
              type="button"
              disabled={disabled || locked}
              title={lockTitle}
              onClick={() =>
                void run(`${key}:toggle`, () =>
                  togglePackage(pkg.kind, pkg.name, !pkg.enabled)
                )
              }
            >
              {busy === `${key}:toggle`
                ? '处理中…'
                : pkg.enabled
                  ? '停用'
                  : '启用'}
            </button>
          ) : null}
          {pkg.installed ? (
            <button
              type="button"
              disabled={disabled || locked || !pkg.removable}
              title={
                lockTitle ?? (!pkg.removable ? '该扩展不可卸载' : undefined)
              }
              onClick={() =>
                void run(`${key}:remove`, () =>
                  removePackage(pkg.kind, pkg.name)
                )
              }
            >
              {busy === `${key}:remove` ? '卸载中…' : '卸载'}
            </button>
          ) : null}
        </span>
      </div>
    );
  };

  const renderSection = (kind: PackageKind, title: string) => {
    const items = (packages ?? []).filter((pkg) => pkg.kind === kind);
    return (
      <div key={kind}>
        <h2 className="inloe-panel-sec">
          {title}（{items.length}）
        </h2>
        {items.length === 0 ? (
          <p className="inloe-ops-note">暂无{title}。</p>
        ) : (
          <div className="inloe-ops">{items.map(renderRow)}</div>
        )}
      </div>
    );
  };

  return (
    <div className="inloe-pkg">
      <div className="inloe-panel-heading">
        <div>
          <h1>扩展管理</h1>
          <p>
            统一管理 DSH 插件与技能：从 Inloe
            网关在线安装，受管扩展由服务端自动分发并锁定。
          </p>
        </div>
      </div>
      <div className="inloe-memory-actions inloe-pkg-toolbar">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void syncCatalog()}
        >
          {busy === 'refresh' ? '同步中…' : '同步网关目录'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void load()}
        >
          刷新
        </button>
      </div>
      {!packages ? (
        <p className="inloe-ops-note">{error || '正在加载扩展目录…'}</p>
      ) : (
        <>
          {renderSection('plugin', '插件')}
          {renderSection('skill', '技能')}
        </>
      )}
      {note ? <div className="inloe-ops-note">{note}</div> : null}
      {error ? <div className="inloe-ops-note error">{error}</div> : null}
    </div>
  );
}
