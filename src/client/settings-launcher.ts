/**
 * 原生系统设置弹窗的打开函数桥。
 * 官方「账号菜单(⋯ 更多)」行已被 Inloe 账号行取代，其「设置」项所用的 openSettings
 * 由 settings.launcher 插槽下发；Inloe 注册捕获组件取回它，供账号菜单
 * 「系统设置」项调用（web/桌面一致）。
 */
let openSettingsFn: (() => void) | null = null;
const listeners = new Set<() => void>();

export function captureOpenSettings(fn: (() => void) | null): void {
  const next = fn ?? null;
  if (openSettingsFn === next) return;
  openSettingsFn = next;
  for (const listener of listeners) listener();
}

export function getOpenSettings(): (() => void) | null {
  return openSettingsFn;
}

export function subscribeOpenSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
