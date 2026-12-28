import { Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives';
import React from 'react';

import { logout } from '../api';
import { useInloeSession, useInloeSettings } from '../settings';
import { getOpenSettings, subscribeOpenSettings } from '../settings-launcher';

function AccountGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="8"
        r="3.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M5.5 19c.65-3.15 3.05-5 6.5-5s5.85 1.85 6.5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AccountAction({
  wide = true,
  onOpenPanel,
}: {
  wide?: boolean;
  onOpenPanel: (panelId: string) => void;
}) {
  const { settings } = useInloeSettings();
  const { session } = useInloeSession();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const enabled = Boolean(settings?.login.enabled && session?.username);

  // 账号行可见时隐藏原生「账号菜单(⋯ 更多)」行（样式见 styles.ts），账号行独占侧栏底部。
  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('inloe-account-live', enabled);
    return () => root.classList.remove('inloe-account-live');
  }, [enabled]);
  const openNativeSettings = React.useSyncExternalStore(
    subscribeOpenSettings,
    getOpenSettings,
    getOpenSettings
  );

  if (!settings || !settings.login.enabled || !session?.username) return null;

  const display = session.name || session.username;
  const detail = [session.role, session.dept]
    .filter(Boolean)
    .map((value) => String(value))
    .join(' · ');
  const isAdmin =
    !settings.login.enabled || session.permissions.includes('admin');

  const close = () => setOpen(false);

  const signOut = async () => {
    close();
    setPending(true);
    try {
      await logout();
      window.location.reload();
    } catch {
      setPending(false);
    }
  };

  const openPanel = (panelId: string) => {
    close();
    onOpenPanel(panelId);
  };

  const menus = settings.sidebar.menus.filter((menu) => menu.visible);

  const accountTitle = `当前 Inloe 登录账号：${session.username}${
    detail ? `（${detail}）` : ''
  }`;
  const toggle = () => setOpen((value) => !value);

  return (
    <Menu
      open={open}
      onClose={close}
      portal
      autoFocus
      side="top"
      align="start"
      minWidthFromAnchor
      className="inloe-account-anchor"
      listClassName="inloe-account-menu"
      anchor={
        wide ? (
          <div className="inloe-account">
            <button
              type="button"
              className="inloe-account-main"
              title={accountTitle}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={toggle}
            >
              <span className="inloe-account-user">
                <AccountGlyph size={16} />
                <span className="inloe-account-name">{display}</span>
              </span>
            </button>
            <span className="inloe-account-actions">
              <button
                type="button"
                className="inloe-account-icon"
                title="Inloe 设置"
                onClick={(event) => {
                  event.stopPropagation();
                  openPanel('inloe-settings');
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                className="inloe-account-icon"
                title={pending ? '正在退出…' : '退出登录'}
                disabled={pending}
                onClick={(event) => {
                  event.stopPropagation();
                  void signOut();
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    d="M10 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m5-4 4-3-4-3m4 3H9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </span>
          </div>
        ) : (
          <button
            type="button"
            className="inloe-account inloe-account-rail"
            title={accountTitle}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
          >
            <AccountGlyph size={18} />
          </button>
        )
      }
    >
      <div className="inloe-account-menu-head">
        <strong>{display}</strong>
        <span>
          {session.username}
          {detail ? ` · ${detail}` : ''}
        </span>
      </div>
      {menus.map((menu) => (
        <MenuItemButton
          key={menu.id}
          icon={
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <rect
                x="3.5"
                y="3.5"
                width="17"
                height="17"
                rx="2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              />
            </svg>
          }
          onSelect={() => openPanel(menu.id)}
        >
          {menu.label}
        </MenuItemButton>
      ))}
      <MenuItemButton
        icon={
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <ellipse
              cx="12"
              cy="5.5"
              rx="7.5"
              ry="3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <path
              d="M4.5 5.5v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6M4.5 11.5v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            />
          </svg>
        }
        onSelect={() => openPanel('inloe-models')}
      >
        模型设置
      </MenuItemButton>
      {isAdmin ? (
        <MenuItemButton
          icon={
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 3 4 7v10l8 4 8-4V7l-8-4Zm0 0v18M4 7l8 4 8-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          }
          onSelect={() => openPanel('inloe-packages')}
        >
          扩展管理
        </MenuItemButton>
      ) : null}
      {openNativeSettings ? (
        <MenuItemButton
          icon={
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M4 6h9M18 6h2M4 12h2M11 12h9M4 18h9M18 18h2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <circle
                cx="15.5"
                cy="6"
                r="2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              />
              <circle
                cx="8.5"
                cy="12"
                r="2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              />
              <circle
                cx="15.5"
                cy="18"
                r="2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              />
            </svg>
          }
          onSelect={() => {
            close();
            openNativeSettings();
          }}
        >
          系统设置
        </MenuItemButton>
      ) : null}
      <MenuItemButton
        icon={
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <circle
              cx="12"
              cy="12"
              r="3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        }
        onSelect={() => openPanel('inloe-settings')}
      >
        Inloe 设置
      </MenuItemButton>
      <MenuItemButton
        danger
        separatorBefore
        disabled={pending}
        icon={
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M10 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m5-4 4-3-4-3m4 3H9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        }
        onSelect={() => void signOut()}
      >
        {pending ? '正在退出…' : '退出登录'}
      </MenuItemButton>
    </Menu>
  );
}
