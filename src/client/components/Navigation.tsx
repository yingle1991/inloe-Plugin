import React from 'react';

import type { MenuSettings } from '../../config';
import { useInloeSession, useInloeSettings } from '../settings';
import { InloeMark } from './Brand';
import { CapabilitiesPanel } from './CapabilitiesPanel';
import { GatewayOpsPanel } from './GatewayPanel';
import { MemoryPanel } from './MemoryPanel';

export function NavigationIcon({ size = 18 }: { size?: number }) {
  return <InloeMark size={size} />;
}

export function NavigationPanel({
  menu,
  onOpenSettings,
}: {
  menu: MenuSettings;
  onOpenSettings?: () => void;
}) {
  const { settings } = useInloeSettings();
  const { session } = useInloeSession();
  const showGatewayOps =
    settings !== null &&
    (!settings.login.enabled ||
      session?.permissions?.includes('admin') === true);
  return (
    <section className="inloe-panel">
      <div className="inloe-panel-inner">
        <div className="inloe-panel-heading">
          <NavigationIcon size={30} />
          <div>
            <h1>{menu.label}</h1>
            <p>{menu.description}</p>
          </div>
        </div>
        {settings && onOpenSettings ? (
          <div className="inloe-panel-actions">
            <button type="button" onClick={onOpenSettings}>
              打开 Inloe 设置
            </button>
            <small>
              {showGatewayOps
                ? '登录控制开关、网关地址与左侧栏配置都在设置面板里。'
                : '左侧栏品牌与导航配置在设置面板里。'}
            </small>
          </div>
        ) : null}
        {settings ? (
          <div className="inloe-summary-grid">
            <article>
              <span>登录控制</span>
              <strong>{settings.login.enabled ? '已启用' : '未启用'}</strong>
              <small>
                {settings.login.enabled
                  ? '账号与权限由 Inloe 认证服务统一验证'
                  : '当前使用 DSH 原生启动令牌认证'}
              </small>
            </article>
            <article>
              <span>当前账号</span>
              <strong>{session?.name || session?.username || '—'}</strong>
              <small>
                {settings.login.enabled
                  ? session?.role
                    ? `角色：${session.role}`
                    : '由 Inloe 认证服务统一管理'
                  : '未启用 Inloe 登录控制'}
              </small>
            </article>
            <article>
              <span>左侧栏品牌</span>
              <strong>{settings.sidebar.brandName}</strong>
              <small>
                {settings.sidebar.showWorkspaces ? '显示工作区' : '隐藏工作区'}
              </small>
            </article>
          </div>
        ) : (
          <p>正在加载…</p>
        )}
        {settings?.login.enabled ? (
          <>
            <h2 className="inloe-panel-sec">上下文记忆</h2>
            <MemoryPanel />
          </>
        ) : null}
        <h2 className="inloe-panel-sec">数字员工能力</h2>
        <CapabilitiesPanel />
        {showGatewayOps ? (
          <>
            <h2 className="inloe-panel-sec">网关与工具</h2>
            <GatewayOpsPanel />
          </>
        ) : null}
        <div className="inloe-native-note">
          Inloe 不关闭 DSH 原生认证。启用后，页面、API 与 RPC 同时要求 Inloe
          会话和 DSH 原生会话。
        </div>
      </div>
    </section>
  );
}
