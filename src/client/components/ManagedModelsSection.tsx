import React from 'react';

import { fetchManaged, type ManagedState } from '../api';

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function SettingEntry({
  entry,
}: {
  entry: { ns: string; patch: Record<string, unknown> };
}) {
  if (entry.ns === 'agent-default-model') {
    const provider = textOf(entry.patch.provider);
    const model = textOf(entry.patch.model);
    return (
      <div className="inloe-managed-item">
        <span className="inloe-managed-ns">默认模型</span>
        <div className="inloe-managed-default">
          <strong>{model || '—'}</strong>
          {provider ? <code>{provider}</code> : null}
        </div>
      </div>
    );
  }
  const providers = entry.patch.providers;
  if (entry.ns === 'llm-pi-ai' && providers && typeof providers === 'object') {
    return (
      <div className="inloe-managed-item">
        <span className="inloe-managed-ns">模型服务商</span>
        <div className="inloe-managed-providers">
          {Object.entries(providers as Record<string, unknown>).map(
            ([id, value]) => {
              const profile =
                value && typeof value === 'object'
                  ? (value as Record<string, unknown>)
                  : {};
              const models = Array.isArray(profile.models)
                ? profile.models
                : [];
              return (
                <div className="inloe-managed-provider" key={id}>
                  <div className="inloe-managed-provider-head">
                    <strong>{textOf(profile.displayName) || id}</strong>
                    <code>{id}</code>
                    {textOf(profile.baseURL) ? (
                      <span>{textOf(profile.baseURL)}</span>
                    ) : null}
                  </div>
                  <div className="inloe-managed-models">
                    {models.map((model, index) => {
                      const item =
                        model && typeof model === 'object'
                          ? (model as Record<string, unknown>)
                          : {};
                      const label = textOf(item.id) || textOf(item.name);
                      return label ? (
                        <span
                          className="inloe-managed-model"
                          key={`${label}-${index}`}
                        >
                          {label}
                        </span>
                      ) : null;
                    })}
                  </div>
                </div>
              );
            }
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="inloe-managed-item">
      <span className="inloe-managed-ns">{entry.ns}</span>
      <pre className="inloe-managed-json">
        {JSON.stringify(entry.patch, null, 2)}
      </pre>
    </div>
  );
}

/**
 * 受管模型配置的只读展示。两处使用：
 * 1. 官方设置弹窗内（桌面端受管时替换 settings.section id='models' 的官方模型页）；
 * 2. Inloe 账号菜单「模型设置」打开的 inloe-models 面板。
 */
export function ManagedModelsSection(_props: { close?: () => void }) {
  const [state, setState] = React.useState<ManagedState | null>(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(() => {
    setLoading(true);
    setError('');
    fetchManaged()
      .then((result) => setState(result))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  if (loading && !state) {
    return <p className="inloe-managed-note">正在读取受管配置…</p>;
  }
  if (error && !state) {
    return (
      <div className="inloe-managed">
        <p className="inloe-managed-note inloe-managed-error">
          受管配置读取失败：{error}
        </p>
        <button
          type="button"
          className="inloe-managed-retry"
          onClick={() => void load()}
        >
          重试
        </button>
      </div>
    );
  }
  if (!state?.managed) {
    return (
      <div className="inloe-managed">
        <p className="inloe-managed-note">
          当前未启用服务端统一分发：模型配置由客户端自行定义，可前往官方设置页修改。
          启用后，模型与密钥将由 Inloe 网关统一下发，此处只读展示。
        </p>
      </div>
    );
  }

  const sections = state.sections.filter(
    (section) =>
      section.managed &&
      (section.settings.length > 0 ||
        section.credentials.length > 0 ||
        section.hiddenSections.length > 0)
  );

  return (
    <div className="inloe-managed">
      <div className="inloe-managed-head">
        <h2>模型设置（受管）</h2>
        <span
          className={`inloe-managed-badge ${
            state.applied ? 'applied' : 'pending'
          }`}
        >
          {state.applied ? '已应用' : '未生效'}
        </span>
      </div>
      <p className="inloe-managed-note">
        以下模型配置由 Inloe
        服务端统一分发，客户端不可修改；如需调整，请联系网关管理员。
      </p>
      {sections.length === 0 ? (
        <p className="inloe-managed-note">暂无受管配置项。</p>
      ) : (
        sections.map((section, index) => (
          <div className="inloe-managed-sec" key={`${section.label}-${index}`}>
            <h3>{section.label || '受管配置'}</h3>
            {section.settings.map((entry) => (
              <SettingEntry key={entry.ns} entry={entry} />
            ))}
            {section.credentials.length > 0 ? (
              <div className="inloe-managed-creds">
                {section.credentials.map((entry) => (
                  <div className="inloe-managed-cred" key={entry.ref}>
                    <code>{entry.ref}</code>
                    <span className="inloe-managed-mask">{entry.masked}</span>
                    <span className="inloe-managed-src">服务端下发</span>
                  </div>
                ))}
              </div>
            ) : null}
            {section.hiddenSections.length > 0 ? (
              <p className="inloe-managed-note">
                官方设置页已隐藏以下区块：{section.hiddenSections.join('、')}
              </p>
            ) : null}
          </div>
        ))
      )}
      <p className="inloe-managed-note">
        {state.applied
          ? '配置已写入当前客户端，官方「模型」设置页由本只读面板替代。'
          : '配置尚未写入当前客户端（可能当前环境不支持或应用失败）。'}
      </p>
    </div>
  );
}
