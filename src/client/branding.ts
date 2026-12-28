import { iconUrl } from '../brand-icon';

/**
 * 让浏览器标签页图标跟随左上角 logo。原生 index.html 自带的 icon 声明要整组摘掉，
 * 只留一个，否则 Chrome 仍按先出现的原生图标渲染。
 */
export function syncFavicon(logoUrl: string | undefined): void {
  const href = iconUrl(logoUrl);
  for (const node of document.querySelectorAll(
    'link[rel~="icon"], link[rel="apple-touch-icon"]'
  )) {
    node.remove();
  }
  const link = document.createElement('link');
  link.rel = 'icon';
  link.href = href;
  document.head.appendChild(link);
}
