import type { Context as ClientContext } from '@deepseek-ai/cordis';
import React from 'react';

import { fetchLoginMeta, fetchManaged, setOnUnauthorized } from './api';
import { AccountAction } from './components/AccountAction';
import { AgentsPanel } from './components/AgentsPanel';
import { AppWorkshopPanel } from './components/AppWorkshopPanel';
import { BrandMark, BrandName, EmptySlot, HeroBrandMark } from './components/Brand';
import { ManagedModelsSection } from './components/ManagedModelsSection';
import { NavigationIcon, NavigationPanel } from './components/Navigation';
import { PackagesPanel } from './components/PackagesPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { showDoor } from './door';
import { installHeroBrand } from './hero-brand';
import { installManagedModelPolicy, refreshModelPolicy } from './managed-models';
import { loadSession, loadSettings } from './settings';
import { captureOpenSettings } from './settings-launcher';
import { installCapShell } from './sidebar-cap';
import { ensureStyles } from './styles';

export const inject = ['slots', 'layout'];

/** 捕获原生系统设置弹窗的打开函数；官方「账号菜单(⋯ 更多)」行由 Inloe 账号行取代，此处不渲染可见内容。 */
function SettingsLauncherBridge(props: { openSettings?: () => void }) {
  const fn = props.openSettings;
  React.useEffect(() => {
    captureOpenSettings(fn ?? null);
    return () => captureOpenSettings(null);
  }, [fn]);
  return null;
}

export function apply(ctx: ClientContext): void {
  ensureStyles();
  installCapShell();
  installHeroBrand();
  installManagedModelPolicy(ctx);

  const customShell = window.location.protocol === 'dsh-app:';

  // 门的有无由后端结论决定：官方桌面版这类"profile=desktop 但协议不是 dsh-app:"的
  // 环境，后端不接管页面，前端若再按协议判断就会完全没有登录入口。
  // 接管官方「账号菜单」只在开门时做——关闭登录控制必须把原生登录/退出/设置还回去。
  void fetchLoginMeta()
    .then((meta) => {
      if (meta.login.enabled) {
        if (customShell) document.documentElement.classList.add('inloe-desktop');
        // 官方「账号菜单(⋯ 更多)」是 settings.launcher（single 槽）的默认优胜者，其「设置」项经
        // openSettings 打开原生系统设置弹窗。web/桌面一律以捕获桥取代它：去掉独立的「更多」行，
        // 取回 openSettings 让 Inloe 账号行菜单里的「系统设置」可用；不注册时原生菜单原样保留。
        ctx.slots.inject('settings.launcher', () =>
          ctx.slots.register(
            {
              name: 'settings.launcher',
              id: 'inloe-settings-launcher',
              priority: -100,
            },
            SettingsLauncherBridge
          )
        );
      }
      if (!meta.login.enabled || meta.pageGate) return;
      setOnUnauthorized(() => {
        showDoor();
      });
      loadSession().catch(() => {
        showDoor();
      });
    })
    .catch(() => undefined);

  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register(
      { name: 'sidebar.brand.mark', priority: -100 },
      (props: { size?: number }) =>
        React.createElement(BrandMark, { size: props?.size ?? 24 })
    )
  );
  ctx.slots.inject('sidebar.brand.name', () =>
    ctx.slots.register({ name: 'sidebar.brand.name', priority: -100 }, () =>
      React.createElement(BrandName)
    )
  );
  // 首页 Hero 品牌标识：替换原生鲸鱼 logo 为 Inloe 品牌图标
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register(
      { name: 'conversation.hero.brand.mark', priority: -100 },
      (props: { size?: number }) =>
        React.createElement(HeroBrandMark, { size: props?.size ?? 34 })
    )
  );
  ctx.slots.inject('sidebar.footer.action', () =>
    ctx.slots.register(
      {
        name: 'sidebar.footer.action',
        id: 'inloe-account',
        order: -100,
      },
      (props: { wide?: boolean }) =>
        React.createElement(AccountAction, {
          wide: props?.wide,
          onOpenPanel: (panelId) => ctx.layout.selectPanel(panelId),
        })
    )
  );

  Promise.all([loadSettings(), loadSession()])
    .then(([settings, session]) => {
      // 拉取控制台受管模型策略并周期刷新，模型选择器按白名单收敛。
      void refreshModelPolicy();
      setInterval(() => void refreshModelPolicy(), 30 * 1000);
      if (!settings.sidebar.showWorkspaces) {
        ctx.slots.inject('sidebar.workspaces', () =>
          ctx.slots.register(
            { name: 'sidebar.workspaces', priority: -100 },
            EmptySlot
          )
        );
      }
      for (const menu of settings.sidebar.menus) {
        if (!menu.visible) continue;
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: menu.id,
              order: menu.order,
              label: menu.label,
            },
            (props: { size?: number; active?: boolean }) =>
              React.createElement(NavigationIcon, {
                size: props?.size ?? 18,
              })
          )
        );
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: menu.id }, () =>
            menu.id === 'inloe-agents'
              ? React.createElement(AgentsPanel)
              : menu.id === 'inloe-app-workshop'
                ? React.createElement(AppWorkshopPanel, { initialView: 'chat' })
                : menu.id === 'inloe-apps'
                  ? React.createElement(AppWorkshopPanel, { initialView: 'apps' })
                  : React.createElement(NavigationPanel, {
                      menu,
                      onOpenSettings: () => ctx.layout.selectPanel('inloe-settings'),
                    })
          )
        );
      }
      // 账号菜单「模型设置」入口对应的面板（受管只读 / 未受管提示）
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'inloe-models' }, () =>
          React.createElement(
            'section',
            { className: 'inloe-panel' },
            React.createElement(
              'div',
              { className: 'inloe-panel-inner' },
              React.createElement(ManagedModelsSection)
            )
          )
        )
      );
      if (customShell) {
        // 受管时用只读面板替换官方「模型」设置页（同 id 注册即有意的展示替换）
        void fetchManaged()
          .then((managed) => {
            if (!managed.managed) return;
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: 'models',
                  order: 10,
                  label: '模型',
                },
                () => React.createElement(ManagedModelsSection)
              )
            );
          })
          .catch(() => undefined);
      }
      ctx.slots.inject('settings.plugins.tab', () =>
        ctx.slots.register(
          {
            name: 'settings.plugins.tab',
            id: 'inloe',
            order: 10,
            label: 'Inloe',
          },
          () => React.createElement(SettingsPanel)
        )
      );
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'inloe-settings' }, () =>
          React.createElement(
            'section',
            { className: 'inloe-panel' },
            React.createElement(
              'div',
              { className: 'inloe-panel-inner' },
              React.createElement(SettingsPanel)
            )
          )
        )
      );
      if (!settings.login.enabled || session?.permissions?.includes('admin')) {
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'inloe-packages' }, () =>
            React.createElement(
              'section',
              { className: 'inloe-panel' },
              React.createElement(
                'div',
                { className: 'inloe-panel-inner' },
                React.createElement(PackagesPanel)
              )
            )
          )
        );
      }
    })
    .catch((error: unknown) => {
      console.error('[Inloe] 左侧栏配置加载失败', error);
    });
}
