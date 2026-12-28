import React from 'react';

import type {
  InloeSettings,
  MenuSettings,
  SettingsUpdate,
  SidebarSettings,
} from '../../config';
import {
  fetchBranding,
  fetchSettings,
  saveBranding,
  saveSettings,
} from '../api';
import { useInloeSession, useInloeSettings } from '../settings';

export function SettingsPanel() {
  const { settings: context, error: contextError } = useInloeSettings();
  const { session, error: sessionError } = useInloeSession();
  if (!context) {
    return (
      <div className="inloe-settings">
        {contextError || '正在加载 Inloe 配置…'}
      </div>
    );
  }
  if (context.login.enabled && !session) {
    return (
      <div className="inloe-settings">
        {sessionError || '正在加载 Inloe 配置…'}
      </div>
    );
  }
  const admin =
    !context.login.enabled || session?.permissions?.includes('admin') === true;
  return admin ? <AdminSettingsPanel /> : <BrandingSettingsPanel />;
}

function AdminSettingsPanel() {
  const [settings, setSettings] = React.useState<InloeSettings | null>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    fetchSettings()
      .then(setSettings)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      );
  }, []);
  if (!settings) {
    return (
      <div className="inloe-settings">{error || '正在加载 Inloe 配置…'}</div>
    );
  }
  return <SettingsForm initialSettings={settings} />;
}

function BrandingSettingsPanel() {
  const [sidebar, setSidebar] = React.useState<SidebarSettings | null>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    fetchBranding()
      .then(setSidebar)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      );
  }, []);
  if (!sidebar) {
    return (
      <div className="inloe-settings">{error || '正在加载左侧栏配置…'}</div>
    );
  }
  return <BrandingForm initialSidebar={sidebar} />;
}

function SidebarFields({
  sidebar,
  updateSidebar,
  updateMenu,
}: {
  sidebar: SidebarSettings;
  updateSidebar: <Key extends keyof SidebarSettings>(
    key: Key,
    value: SidebarSettings[Key]
  ) => void;
  updateMenu: (id: string, patch: Partial<MenuSettings>) => void;
}) {
  return (
    <section className="inloe-settings-section">
      <h3>左侧栏</h3>
      <p className="inloe-section-description">
        品牌使用 DSH 官方插槽；菜单可配置名称、说明、排序和显隐。
      </p>
      <div className="inloe-form-grid">
        <label className="inloe-field">
          <span>品牌名称</span>
          <input
            value={sidebar.brandName}
            maxLength={40}
            required
            onChange={(event) => updateSidebar('brandName', event.target.value)}
          />
        </label>
        <label className="inloe-field">
          <span>Logo 地址</span>
          <input
            type="text"
            value={sidebar.logoUrl}
            maxLength={2048}
            placeholder="https://… 或 /inloe/brand/icon.png（留空使用 Inloe 标识）"
            onChange={(event) => updateSidebar('logoUrl', event.target.value)}
          />
        </label>
      </div>
      <label className="inloe-check">
        <input
          type="checkbox"
          checked={sidebar.showBrandName}
          onChange={(event) =>
            updateSidebar('showBrandName', event.target.checked)
          }
        />
        <span>显示品牌名称</span>
      </label>
      <label className="inloe-check">
        <input
          type="checkbox"
          checked={sidebar.showWorkspaces}
          onChange={(event) =>
            updateSidebar('showWorkspaces', event.target.checked)
          }
        />
        <span>
          显示工作区与会话列表
          <small>关闭后仅隐藏左侧栏区域，不删除任何数据。</small>
        </span>
      </label>

      {sidebar.menus.map((menu) => (
        <div className="inloe-menu" key={menu.id}>
          <div className="inloe-menu-heading">
            <label className="inloe-check">
              <input
                type="checkbox"
                checked={menu.visible}
                onChange={(event) =>
                  updateMenu(menu.id, { visible: event.target.checked })
                }
              />
              <span>显示「{menu.label}」</span>
            </label>
            <label className="inloe-menu-order">
              排序
              <input
                type="number"
                min={-1000}
                max={1000}
                value={menu.order}
                onChange={(event) =>
                  updateMenu(menu.id, { order: Number(event.target.value) })
                }
              />
            </label>
          </div>
          <div className="inloe-form-grid">
            <label className="inloe-field">
              <span>菜单名称</span>
              <input
                value={menu.label}
                maxLength={30}
                required
                onChange={(event) =>
                  updateMenu(menu.id, { label: event.target.value })
                }
              />
            </label>
            <label className="inloe-field">
              <span>菜单说明</span>
              <input
                value={menu.description}
                maxLength={200}
                onChange={(event) =>
                  updateMenu(menu.id, { description: event.target.value })
                }
              />
            </label>
          </div>
        </div>
      ))}
    </section>
  );
}

function useSidebarForm(initialSidebar: SidebarSettings) {
  const [sidebar, setSidebar] = React.useState(() =>
    structuredClone(initialSidebar)
  );
  const updateSidebar = <Key extends keyof SidebarSettings>(
    key: Key,
    value: SidebarSettings[Key]
  ) => {
    setSidebar((current) => ({ ...current, [key]: value }));
  };
  const updateMenu = (id: string, patch: Partial<MenuSettings>) => {
    setSidebar((current) => ({
      ...current,
      menus: current.menus.map((menu) =>
        menu.id === id ? { ...menu, ...patch } : menu
      ),
    }));
  };
  return { sidebar, updateSidebar, updateMenu };
}

function BrandingForm({
  initialSidebar,
}: {
  initialSidebar: SidebarSettings;
}) {
  const { sidebar, updateSidebar, updateMenu } = useSidebarForm(initialSidebar);
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      await saveBranding(sidebar);
      setMessage('配置已保存，正在刷新界面…');
      window.setTimeout(() => window.location.reload(), 600);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="inloe-settings" onSubmit={submit}>
      <header className="inloe-settings-header">
        <h2>Inloe</h2>
        <p>
          管理左侧栏品牌与导航配置；登录控制、上下文记忆、网关与扩展管理需网关管理员权限。
        </p>
      </header>

      <SidebarFields
        sidebar={sidebar}
        updateSidebar={updateSidebar}
        updateMenu={updateMenu}
      />

      <div className="inloe-save-row">
        <button className="inloe-save" type="submit" disabled={saving}>
          {saving ? '正在保存…' : '保存配置'}
        </button>
        {error ? <span className="inloe-message error">{error}</span> : null}
        {message ? <span className="inloe-message">{message}</span> : null}
      </div>
    </form>
  );
}

function SettingsForm({ initialSettings }: { initialSettings: InloeSettings }) {
  const [form, setForm] = React.useState(() =>
    structuredClone(initialSettings)
  );
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');

  const updateLogin = <Key extends keyof InloeSettings['login']>(
    key: Key,
    value: InloeSettings['login'][Key]
  ) => {
    setForm((current) => ({
      ...current,
      login: { ...current.login, [key]: value },
    }));
  };

  const updateSidebar = <Key extends keyof SidebarSettings>(
    key: Key,
    value: SidebarSettings[Key]
  ) => {
    setForm((current) => ({
      ...current,
      sidebar: { ...current.sidebar, [key]: value },
    }));
  };

  const updateMenu = (id: string, patch: Partial<MenuSettings>) => {
    updateSidebar(
      'menus',
      form.sidebar.menus.map((menu) =>
        menu.id === id ? { ...menu, ...patch } : menu
      )
    );
  };

  const updateMemory = <Key extends keyof InloeSettings['memory']>(
    key: Key,
    value: InloeSettings['memory'][Key]
  ) => {
    setForm((current) => ({
      ...current,
      memory: { ...current.memory, [key]: value },
    }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    const payload: SettingsUpdate = {
      login: {
        enabled: form.login.enabled,
        authUrl: form.login.authUrl,
        gatewayUrl: form.login.gatewayUrl,
        sessionHours: form.login.sessionHours,
        title: form.login.title,
        subtitle: form.login.subtitle,
      },
      sidebar: form.sidebar,
      memory: form.memory,
    };
    setSaving(true);
    try {
      await saveSettings(payload);
      setMessage('配置已保存，正在刷新界面…');
      window.setTimeout(() => window.location.reload(), 600);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="inloe-settings" onSubmit={submit}>
      <header className="inloe-settings-header">
        <h2>Inloe</h2>
        <p>管理 DSH 登录访问、品牌与左侧栏导航。</p>
      </header>

      <section className="inloe-settings-section">
        <h3>登录控制</h3>
        <p className="inloe-section-description">
          启用后，账号与权限由 Inloe 认证服务统一验证，DSH
          页面、API 与 RPC 都需要登录会话；关闭后恢复为 DSH
          原生启动令牌认证，不会开放匿名访问。
        </p>
        <label className="inloe-check">
          <input
            type="checkbox"
            checked={form.login.enabled}
            onChange={(event) => updateLogin('enabled', event.target.checked)}
          />
          <span>
            启用 Inloe 登录控制
            <small>账号、角色与权限在 Inloe 认证服务管理，此处仅配置接入地址。</small>
          </span>
        </label>
        <div className="inloe-form-grid">
          <label className="inloe-field full">
            <span>认证服务地址</span>
            <input
              type="url"
              value={form.login.authUrl}
              maxLength={2048}
              required
              placeholder="http://127.0.0.1:18081"
              onChange={(event) =>
                updateLogin('authUrl', event.target.value)
              }
            />
          </label>
          <label className="inloe-field full">
            <span>网关地址</span>
            <input
              type="url"
              value={form.login.gatewayUrl}
              maxLength={2048}
              required
              placeholder="http://127.0.0.1:8710"
              onChange={(event) =>
                updateLogin('gatewayUrl', event.target.value)
              }
            />
          </label>
          <label className="inloe-field">
            <span>会话有效期（小时）</span>
            <input
              type="number"
              min={1}
              max={168}
              required
              value={form.login.sessionHours}
              onChange={(event) =>
                updateLogin('sessionHours', Number(event.target.value))
              }
            />
          </label>
          <label className="inloe-field">
            <span>登录页标题</span>
            <input
              value={form.login.title}
              maxLength={60}
              required
              onChange={(event) => updateLogin('title', event.target.value)}
            />
          </label>
          <label className="inloe-field">
            <span>登录页副标题</span>
            <input
              value={form.login.subtitle}
              maxLength={120}
              required
              onChange={(event) => updateLogin('subtitle', event.target.value)}
            />
          </label>
        </div>
      </section>

      <SidebarFields
        sidebar={form.sidebar}
        updateSidebar={updateSidebar}
        updateMenu={updateMenu}
      />

      <section className="inloe-settings-section">
        <h3>上下文记忆</h3>
        <p className="inloe-section-description">
          记忆按账号保存在网关，对话开始前注入给模型。开启自动汇总后，系统会根据每轮对话提炼用户的长期偏好与稳定事实，写入该账号的「自动汇总」记忆条目（可在左侧栏记忆面板查看，网关管理端同样可见）。
        </p>
        <label className="inloe-check">
          <input
            type="checkbox"
            checked={form.memory.autoSummarize}
            onChange={(event) =>
              updateMemory('autoSummarize', event.target.checked)
            }
          />
          <span>
            自动汇总对话记忆
            <small>
              需登录控制启用且用户记忆开关打开；对话内容会再发给当前会话所用模型做提炼，请确认合规。
            </small>
          </span>
        </label>
      </section>

      <div className="inloe-save-row">
        <button className="inloe-save" type="submit" disabled={saving}>
          {saving ? '正在保存…' : '保存配置'}
        </button>
        {error ? <span className="inloe-message error">{error}</span> : null}
        {message ? <span className="inloe-message">{message}</span> : null}
      </div>
    </form>
  );
}
